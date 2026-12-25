//! Field readers over live JavaScript objects.
//!
//! [`Fields`] reads an object field by field and reports every failure as a
//! conversion error whose message slot names the offending field. Boundary
//! functions extract that detail with [`Fields::conversion_detail`] and prefix their
//! own context label — a host error for script results, a thrown exception
//! for host API arguments — so the same reader works under any caller.

use rquickjs::{Error as JsError, Object, Result as JsResult, TypedArray, Value as JsValue};
use serde_json::Value;

use super::convert::{Decoder, TypedArrayBytes};
use crate::error::Error;

/// The detail message of a conversion error, for boundaries that prefix a
/// context label instead of formatting the generic conversion framing.
/// Field readers over a live object, so extraction errors name the offending
/// field. The detail travels in the conversion error's message slot; the
/// boundary functions prefix the context label.
pub struct Fields<'js> {
    object: Object<'js>,
    /// The Rust type being read, named if an error escapes a boundary raw.
    type_name: &'static str,
}

impl<'js> Fields<'js> {
    pub fn conversion_detail(error: JsError) -> String {
        match error {
            JsError::FromJs {
                message: Some(detail),
                ..
            } => detail,
            other => other.to_string(),
        }
    }

    /// Read `value` as an object for conversion into `type_name`.
    pub fn new(value: JsValue<'js>, type_name: &'static str) -> JsResult<Self> {
        let js_type = value.type_name();
        if value.is_array() {
            return Err(JsError::new_from_js_message(
                js_type,
                type_name,
                "expected an object",
            ));
        }
        let object = value.into_object().ok_or_else(|| {
            JsError::new_from_js_message(js_type, type_name, "expected an object")
        })?;
        Ok(Self { object, type_name })
    }

    /// A conversion failure with an arbitrary detail.
    pub fn invalid(&self, detail: impl Into<String>) -> JsError {
        JsError::new_from_js_message("object", self.type_name, detail.into())
    }

    /// Fetch a field's live value.
    pub fn value(&self, field: &str) -> JsResult<JsValue<'js>> {
        self.object
            .get::<_, JsValue>(field)
            .map_err(|error| self.invalid(format!("reading `{field}` failed: {error}")))
    }

    /// A required field that is absent.
    pub fn missing(&self, field: &str) -> JsError {
        self.invalid(format!("missing field `{field}`"))
    }

    /// A field with the wrong shape.
    pub fn error(&self, field: &str, problem: &str) -> JsError {
        self.invalid(format!("`{field}` {problem}"))
    }

    /// A host-side conversion failure for a field.
    pub fn conversion_error(&self, field: &str, error: Error) -> JsError {
        self.invalid(format!("`{field}`: {error}"))
    }

    /// Missing and undefined are absent. An explicit null is data for JSON.
    pub fn required<T: FromField<'js>>(&self, field: &str) -> JsResult<T> {
        let value = self.value(field)?;
        if value.is_undefined() {
            return Err(self.missing(field));
        }
        T::read(value, self, field)
    }

    pub fn optional<T: FromField<'js>>(&self, field: &str) -> JsResult<Option<T>> {
        let value = self.value(field)?;
        if value.is_null() || value.is_undefined() {
            return Ok(None);
        }
        T::read(value, self, field).map(Some)
    }
}

/// Field-level policy is stricter than generic QuickJS conversion. In
/// particular a Vec<u8> accepts only an attached Uint8Array, never a JS Array.
pub trait FromField<'js>: Sized {
    fn read(value: JsValue<'js>, fields: &Fields<'js>, field: &str) -> JsResult<Self>;
}

impl<'js> FromField<'js> for String {
    fn read(value: JsValue<'js>, fields: &Fields<'js>, field: &str) -> JsResult<Self> {
        value
            .get()
            .map_err(|_| fields.error(field, "must be a string"))
    }
}

impl<'js> FromField<'js> for Object<'js> {
    fn read(value: JsValue<'js>, fields: &Fields<'js>, field: &str) -> JsResult<Self> {
        value
            .into_object()
            .ok_or_else(|| fields.error(field, "must be an object"))
    }
}

impl<'js> FromField<'js> for Vec<u8> {
    fn read(value: JsValue<'js>, fields: &Fields<'js>, field: &str) -> JsResult<Self> {
        let typed = TypedArray::<u8>::from_value(value)
            .map_err(|_| fields.error(field, "must be a Uint8Array"))?;
        typed
            .copy_bytes(super::MAX_BRIDGE_BYTES)
            .map_err(|msg| fields.error(field, msg))
    }
}

impl<'js> FromField<'js> for Value {
    fn read(value: JsValue<'js>, fields: &Fields<'js>, field: &str) -> JsResult<Self> {
        Decoder::json(&value).map_err(|error| fields.conversion_error(field, error))
    }
}
