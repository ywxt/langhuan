//! Value conversion between JavaScript, host data, and JSON.
//!
//! [`JsData`] is the realm-independent materialization used to copy the
//! compute input and result between the feed realm and the disposable
//! compute realm; unlike JSON it preserves `undefined` and raw bytes. The
//! rquickjs trait implementations turn host data into live JavaScript
//! values, and [`js_to_json`] renders results back the way `JSON.stringify`
//! would.

use bytes::Bytes;
use rquickjs::{Array, Ctx, IntoJs, Object, TypedArray, Value as JsValue};
use serde_json::Value;

use crate::error::{Error, Result};

use super::MAX_BRIDGE_BYTES;

// ---------------------------------------------------------------------------
// JsData: realm-independent materialization
// ---------------------------------------------------------------------------

/// A deep-copied, realm-independent JavaScript value.
///
/// Used where a value must cross between the feed realm and the disposable
/// compute realm (compute input and results). Unlike JSON it preserves
/// `undefined` and raw bytes; functions and symbols are rejected because
/// they cannot be copied.
#[derive(Debug, Clone, PartialEq)]
pub enum JsData {
    Undefined,
    Null,
    Bool(bool),
    Int(i32),
    Num(f64),
    Str(String),
    Bytes(Bytes),
    Arr(Vec<JsData>),
    Obj(Vec<(String, JsData)>),
}

impl JsData {
    /// Materialize JSON-shaped host data (operation input, cursor, auth).
    pub fn from_json(value: &Value) -> Self {
        match value {
            Value::Null => Self::Null,
            Value::Bool(flag) => Self::Bool(*flag),
            Value::Number(number) => {
                if let Some(int) = number.as_i64() {
                    i32::try_from(int)
                        .map(Self::Int)
                        .unwrap_or_else(|_| Self::Num(int as f64))
                } else if let Some(uint) = number.as_u64() {
                    Self::Num(uint as f64)
                } else {
                    Self::Num(number.as_f64().unwrap_or(f64::NAN))
                }
            }
            Value::String(text) => Self::Str(text.clone()),
            Value::Array(items) => Self::Arr(items.iter().map(Self::from_json).collect()),
            Value::Object(entries) => Self::Obj(
                entries
                    .iter()
                    .map(|(key, value)| (key.clone(), Self::from_json(value)))
                    .collect(),
            ),
        }
    }

    /// Build a string value.
    pub fn str(text: impl Into<String>) -> Self {
        Self::Str(text.into())
    }

    /// Build an object from `(key, value)` pairs — the shape of every
    /// operation input the host constructs itself.
    pub fn obj(entries: impl IntoIterator<Item = (&'static str, JsData)>) -> Self {
        Self::Obj(
            entries
                .into_iter()
                .map(|(key, value)| (key.to_owned(), value))
                .collect(),
        )
    }

    /// Render back to JSON for diagnostics and debug-operation results.
    ///
    /// `undefined` and byte arrays cannot be represented by JSON and are
    /// therefore rendered as `null`. Feed cursors are expected to remain
    /// JSON-shaped, so a byte cursor is not part of the public contract.
    pub fn into_json(self) -> Value {
        match self {
            Self::Undefined | Self::Null => Value::Null,
            Self::Bool(flag) => Value::Bool(flag),
            Self::Int(int) => Value::Number(serde_json::Number::from(i64::from(int))),
            Self::Num(number) => json_number(number),
            Self::Str(text) => Value::String(text),
            Self::Bytes(_) => Value::Null,
            Self::Arr(items) => Value::Array(items.into_iter().map(Self::into_json).collect()),
            Self::Obj(entries) => Value::Object(
                entries
                    .into_iter()
                    .map(|(key, value)| (key, Self::into_json(value)))
                    .collect(),
            ),
        }
    }

    /// Approximate materialized size, used to keep bridge payloads bounded.
    pub fn measure(&self) -> usize {
        match self {
            Self::Undefined | Self::Null | Self::Bool(_) => 8,
            Self::Int(_) | Self::Num(_) => 16,
            Self::Str(text) => text.len(),
            Self::Bytes(bytes) => bytes.len(),
            Self::Arr(items) => items.len() + items.iter().map(Self::measure).sum::<usize>(),
            Self::Obj(entries) => entries
                .iter()
                .map(|(key, value)| key.len() + 8 + value.measure())
                .sum(),
        }
    }
}

/// Build a live JavaScript value from [`JsData`].
impl<'js> IntoJs<'js> for &JsData {
    fn into_js(self, ctx: &Ctx<'js>) -> rquickjs::Result<JsValue<'js>> {
        Ok(match self {
            JsData::Undefined => JsValue::new_undefined(ctx.clone()),
            JsData::Null => JsValue::new_null(ctx.clone()),
            JsData::Bool(flag) => JsValue::new_bool(ctx.clone(), *flag),
            JsData::Int(int) => JsValue::new_int(ctx.clone(), *int),
            JsData::Num(number) => JsValue::new_float(ctx.clone(), *number),
            JsData::Str(text) => rquickjs::String::from_str(ctx.clone(), text)?.into_value(),
            JsData::Bytes(bytes) => bytes_to_u8array(ctx, bytes)?,
            JsData::Arr(items) => {
                let array = Array::new(ctx.clone())?;
                for (index, item) in items.iter().enumerate() {
                    array.set(index, item)?;
                }
                array.into_value()
            }
            JsData::Obj(entries) => {
                let object = Object::new(ctx.clone())?;
                for (key, value) in entries {
                    object.set(key.as_str(), value)?;
                }
                object.into_value()
            }
        })
    }
}

/// Owned counterpart to the borrow above: freshly materialized values
/// (`JsData::from_json`) go straight into `Object::set` and work through
/// rquickjs's native `Option` conversion.
impl<'js> IntoJs<'js> for JsData {
    fn into_js(self, ctx: &Ctx<'js>) -> rquickjs::Result<JsValue<'js>> {
        (&self).into_js(ctx)
    }
}

/// An owned conversion may leave the realm. JSON and inter-realm data use
/// the same traversal but differ on missing values, bytes and toJSON.
trait Tree: Sized {
    const JSON: bool;
    fn scalar(value: JsData) -> Self;
    fn array(items: Vec<Self>) -> Self;
    fn object(entries: Vec<(String, Self)>) -> Self;
}

impl Tree for JsData {
    const JSON: bool = false;
    fn scalar(value: JsData) -> Self {
        value
    }
    fn array(items: Vec<Self>) -> Self {
        Self::Arr(items)
    }
    fn object(entries: Vec<(String, Self)>) -> Self {
        Self::Obj(entries)
    }
}

impl Tree for Value {
    const JSON: bool = true;
    fn scalar(value: JsData) -> Self {
        value.into_json()
    }
    fn array(items: Vec<Self>) -> Self {
        Self::Array(items)
    }
    fn object(entries: Vec<(String, Self)>) -> Self {
        Self::Object(entries.into_iter().collect())
    }
}

#[derive(Default)]
struct Decoder<'js> {
    parents: Vec<JsValue<'js>>,
    size: usize,
    nodes: usize,
}

const MAX_DEPTH: usize = 64;
const MAX_NODES: usize = 256 * 1024;

/// Read length once through the fallible object API. QuickJS can represent
/// an array length as a float outside the i32 range assumed by Array::len.
pub(super) fn bounded_len(array: &Array<'_>, limit: usize) -> Option<usize> {
    let n = array.as_object().get::<_, f64>("length").ok()?;
    (n >= 0.0 && n <= limit as f64 && n.fract() == 0.0).then_some(n as usize)
}

impl<'js> Decoder<'js> {
    fn charge(&mut self, bytes: usize) -> Result<()> {
        if bytes > MAX_BRIDGE_BYTES - self.size {
            return Err(Error::javascript("JavaScript value exceeds the size limit"));
        }
        self.size += bytes;
        Ok(())
    }

    fn read<T: Tree>(&mut self, value: &JsValue<'js>) -> Result<Option<T>> {
        self.nodes += 1;
        if self.nodes > MAX_NODES {
            return Err(Error::javascript("JavaScript value exceeds the node limit"));
        }
        let scalar = if value.is_undefined() {
            if T::JSON {
                return Ok(None);
            }
            JsData::Undefined
        } else if value.is_null() {
            JsData::Null
        } else if let Some(v) = value.as_bool() {
            JsData::Bool(v)
        } else if let Some(v) = value.as_int() {
            JsData::Int(v)
        } else if let Some(v) = value.as_float() {
            JsData::Num(v)
        } else if let Some(v) = value.as_string() {
            JsData::Str(
                v.to_string()
                    .map_err(|_| Error::javascript("a string value could not be read"))?,
            )
        } else if value.is_big_int() {
            return Err(Error::javascript(
                "BigInt values are not supported; convert them with String() first",
            ));
        } else if value.is_function() || value.is_symbol() {
            if T::JSON && !self.parents.is_empty() {
                return Ok(None);
            }
            return Err(Error::javascript(match (T::JSON, value.is_function()) {
                (true, true) => {
                    "functions cannot be returned to the host; return plain data instead"
                }
                (true, false) => "symbols cannot be returned to the host",
                (false, true) => "functions cannot be copied across realms",
                (false, false) => "symbols cannot be copied across realms",
            }));
        } else if let Some(object) = value.as_object() {
            if let Some(bytes) = object.as_typed_array::<u8>() {
                if T::JSON {
                    return Err(Error::javascript(
                        "Uint8Array values cannot be returned to the host; decode them with TextDecoder or encode them with Bytes.toBase64/Bytes.toHex first",
                    ));
                }
                JsData::Bytes(
                    copy_bytes(bytes, MAX_BRIDGE_BYTES - self.size)
                        .map_err(Error::javascript)?
                        .into(),
                )
            } else {
                if self.parents.len() >= MAX_DEPTH {
                    return Err(Error::javascript(
                        "JavaScript value exceeds the depth limit",
                    ));
                }
                if self.parents.contains(value) {
                    return Err(Error::javascript("cyclic JavaScript value"));
                }
                self.parents.push(value.clone());
                let result = self.container::<T>(object);
                self.parents.pop();
                return result;
            }
        } else {
            return Err(Error::javascript("unsupported JavaScript value"));
        };
        self.charge(scalar.measure())?;
        Ok(Some(T::scalar(scalar)))
    }

    fn container<T: Tree>(&mut self, object: &Object<'js>) -> Result<Option<T>> {
        if let Some(array) = object.as_array() {
            let len = bounded_len(array, MAX_NODES - self.nodes)
                .ok_or_else(|| Error::javascript("JavaScript array exceeds the node limit"))?;
            self.charge(len)?;
            let mut items = Vec::with_capacity(len.min(1024));
            for index in 0..len {
                let item = array
                    .get::<JsValue>(index)
                    .map_err(|e| Error::javascript(format!("array iteration failed: {e}")))?;
                items.push(self.read(&item)?.unwrap_or_else(|| T::scalar(JsData::Null)));
            }
            return Ok(Some(T::array(items)));
        }
        if T::JSON {
            let method: JsValue = object.get("toJSON").map_err(js_call_error)?;
            if let Some(function) = method.as_function() {
                let converted = function
                    .call((rquickjs::function::This(object.clone()),))
                    .map_err(js_call_error)?;
                return self.read(&converted);
            }
        }
        let mut entries = Vec::new();
        for entry in object.props::<String, JsValue>() {
            let (key, prop) =
                entry.map_err(|e| Error::javascript(format!("object iteration failed: {e}")))?;
            if prop.is_function() {
                continue;
            }
            if let Some(converted) = self.read(&prop)? {
                self.charge(key.len() + 8)?;
                entries.push((key, converted));
            }
        }
        Ok(Some(T::object(entries)))
    }
}

pub fn js_to_jsdata(value: &JsValue<'_>) -> Result<JsData> {
    Decoder::default()
        .read(value)?
        .ok_or_else(|| Error::javascript("unsupported JavaScript value"))
}

pub fn js_to_json(value: &JsValue<'_>) -> Result<Option<Value>> {
    Decoder::default().read(value)
}

// JavaScript Number has one public numeric type. QuickJS may internally tag
// JSON.parse(1) as a float, while a literal 1 is an int. Match JSON.stringify
// semantics for safe integers so typed models do not depend on that tag.
fn json_number(number: f64) -> Value {
    if number.is_finite() && number.fract() == 0.0 && number.abs() <= 9_007_199_254_740_991.0 {
        Value::Number(serde_json::Number::from(number as i64))
    } else {
        serde_json::Number::from_f64(number).map_or(Value::Null, Value::Number)
    }
}

fn js_call_error(error: rquickjs::Error) -> Error {
    Error::javascript(format!("calling toJSON failed: {error}"))
}

// ---------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------

/// Create a `Uint8Array` value from raw bytes.
pub fn bytes_to_u8array<'js>(ctx: &Ctx<'js>, bytes: &[u8]) -> rquickjs::Result<JsValue<'js>> {
    Ok(TypedArray::<u8>::new_copy(ctx.clone(), bytes)?.into_value())
}

/// The only borrowed buffer access in the bridge. No JS calls or callbacks
/// may occur before the copy completes.
pub(super) fn copy_bytes(
    data: &TypedArray<'_, u8>,
    limit: usize,
) -> std::result::Result<Vec<u8>, &'static str> {
    // SAFETY: the slice is used only for length checking and immediate copying.
    let bytes = unsafe { data.as_bytes() }.ok_or("must not be a detached buffer")?;
    if bytes.len() > limit {
        return Err("byte array exceeds the size limit");
    }
    Ok(bytes.to_vec())
}

pub fn bounded_bytes<'js>(
    ctx: &Ctx<'js>,
    data: &TypedArray<'js, u8>,
    limit: usize,
) -> rquickjs::Result<Vec<u8>> {
    copy_bytes(data, limit).map_err(|msg| rquickjs::Exception::throw_message(ctx, msg))
}

pub fn typed_bytes<'js>(ctx: &Ctx<'js>, data: &TypedArray<'js, u8>) -> rquickjs::Result<Vec<u8>> {
    bounded_bytes(ctx, data, usize::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_data_json_round_trip_preserves_shapes() {
        let json = serde_json::json!({
            "name": "番茄",
            "count": 3,
            "ratio": 0.5,
            "flag": true,
            "empty": null,
            "list": [1, "two", null],
        });
        let data = JsData::from_json(&json);
        assert_eq!(data.into_json(), json);
    }

    #[test]
    fn js_data_measure_counts_payloads() {
        let data = JsData::Obj(vec![(
            "payload".to_owned(),
            JsData::Bytes(Bytes::from_static(&[7; 100])),
        )]);
        assert!(data.measure() >= 100);
    }

    #[test]
    fn both_targets_reject_cycles_deep_trees_and_sparse_arrays() {
        let runtime = rquickjs::Runtime::new().unwrap();
        let context = rquickjs::Context::full(&runtime).unwrap();
        context.with(|ctx| {
            for (source, expected) in [
                ("(()=>{const a={};a.self=a;return a})()", "cyclic"),
                (
                    "(()=>{let a=1;for(let i=0;i<70;i++)a=[a];return a})()",
                    "depth limit",
                ),
                ("new Array(4294967295)", "node limit"),
                ("Array(17).fill(new Uint8Array(1048576))", "size limit"),
            ] {
                let value: JsValue = ctx.eval(source).unwrap();
                assert!(
                    js_to_jsdata(&value)
                        .unwrap_err()
                        .to_string()
                        .contains(expected)
                );
                assert!(js_to_json(&value).is_err());
            }
        });
    }

    #[test]
    fn json_omits_non_data_properties_and_allows_shared_children() {
        let runtime = rquickjs::Runtime::new().unwrap();
        let context = rquickjs::Context::full(&runtime).unwrap();
        context.with(|ctx| {
            let value:JsValue=ctx.eval("(()=>{const x={v:1,f(){}};return [x,x,undefined,()=>{},NaN,{toJSON(){return 7}}]})()").unwrap();
            assert_eq!(js_to_json(&value).unwrap().unwrap(),serde_json::json!([{"v":1},{"v":1},null,null,null,7]));
            let cyclic:JsValue=ctx.eval("({toJSON(){return this;}})").unwrap();
            assert!(js_to_json(&cyclic).unwrap_err().to_string().contains("cyclic"));
        });
    }
}
