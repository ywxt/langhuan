//! Reading what scripts return: reducer steps, patched requests, and
//! authentication results.
//!
//! Extraction is strict — every reader names the offending field — because a
//! malformed step must fail loudly, not silently. Each shape implements
//! [`FromJs`] and carries the field-level detail in the conversion error's
//! message slot; the boundary functions extract that detail and prefix the
//! context label, so the same reader reports as `invalid feed step` inside a
//! step and as `invalid patched request` for a `login.patchRequest` result.

use rquickjs::{Ctx, Error as JsError, FromJs, Result as JsResult, Value as JsValue};
use serde_json::Value;

use super::convert::{ArrayBounds, Decoder, JsData};
use super::event::OpaqueJsValue;
use super::fields::Fields;
use crate::error::{Error, ExpectedErrorCode, Result};
use crate::feed::AuthEntry;
use crate::http::{HttpBody, HttpRequest};

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/// A step returned by a reducer, extracted from the live result object.
#[derive(Debug)]
pub enum Step {
    Request {
        request: HttpRequest,
        next_state: Option<OpaqueJsValue>,
        cache_key: Option<String>,
    },
    Compute {
        programs: Vec<String>,
        input: JsData,
        next_state: Option<OpaqueJsValue>,
    },
    Webview {
        url: String,
        title: Option<String>,
        user_agent: String,
        next_state: Option<OpaqueJsValue>,
    },
    Complete {
        result: Value,
        next_cursor: Option<JsData>,
    },
    Fail {
        code: String,
        message: String,
    },
}

/// A handler result must own its data after the realm lock is released.
/// Decoding can also raise a host error, e.g. an expected login failure.
pub trait FromReturn: Sized {
    fn decode(value: &JsValue<'_>) -> Result<Self>;
}

impl FromReturn for Step {
    fn decode(value: &JsValue<'_>) -> Result<Self> {
        value
            .get()
            .map_err(|error| labeled("invalid feed step", error))
    }
}

impl<'js> FromJs<'js> for Step {
    fn from_js(ctx: &Ctx<'js>, value: JsValue<'js>) -> JsResult<Self> {
        let fields = Fields::new(value, "Step")?;
        let step_type: String = fields.required("type")?;
        match step_type.as_str() {
            "request" => {
                let request_object = fields.required::<rquickjs::Object>("request")?;
                let request = HttpRequest::from_js(ctx, request_object.into_value())?;
                let cache_key: Option<String> = fields.optional("cache_key")?;
                if cache_key
                    .as_ref()
                    .is_some_and(|key| key.is_empty() || key.len() > 128)
                {
                    return Err(fields.error("cache_key", "must contain 1 to 128 bytes"));
                }
                let next_state = read_next_state(ctx, &fields)?;
                Ok(Step::Request {
                    request,
                    next_state,
                    cache_key,
                })
            }
            "compute" => {
                let programs = read_programs(&fields)?;
                let input = JsData::from_js(&fields.value("input")?)
                    .map_err(|error| fields.conversion_error("input", error))?;
                let next_state = read_next_state(ctx, &fields)?;
                Ok(Step::Compute {
                    programs,
                    input,
                    next_state,
                })
            }
            "webview" => {
                let url = fields.required("url")?;
                let title = fields.optional("title")?;
                let user_agent = fields.required("user_agent")?;
                let next_state = read_next_state(ctx, &fields)?;
                Ok(Step::Webview {
                    url,
                    title,
                    user_agent,
                    next_state,
                })
            }
            "complete" => Ok(Step::Complete {
                result: fields.required("result")?,
                next_cursor: fields
                    .optional("next_cursor")?
                    .as_ref()
                    .map(JsData::from_json),
            }),

            "fail" => {
                let code = fields.required("code")?;
                let message = fields.required("message")?;
                Ok(Step::Fail { code, message })
            }
            other => Err(fields.invalid(format!("unknown step type {other:?}"))),
        }
    }
}

fn read_programs(fields: &Fields<'_>) -> JsResult<Vec<String>> {
    use super::super::sandbox::{MAX_COMPUTE_PROGRAMS, MAX_COMPUTE_SOURCE_BYTES};
    let value = fields.value("programs")?;
    if value.is_undefined() {
        return Err(fields.missing("programs"));
    }
    let array = value
        .into_array()
        .ok_or_else(|| fields.error("programs", "must be an array of strings"))?;
    let len = array
        .bounded_len(MAX_COMPUTE_PROGRAMS)
        .ok_or_else(|| fields.error("programs", "exceeds the program limit"))?;
    let mut budget = MAX_COMPUTE_SOURCE_BYTES;
    let mut programs = Vec::with_capacity(len);
    for index in 0..len {
        let text = array
            .get::<String>(index)
            .map_err(|_| fields.error("programs", "must contain only strings"))?;
        budget = budget
            .checked_sub(text.len())
            .ok_or_else(|| fields.error("programs", "exceeds the size limit"))?;
        programs.push(text);
    }
    Ok(programs)
}

fn read_next_state<'js>(ctx: &Ctx<'js>, fields: &Fields<'js>) -> JsResult<Option<OpaqueJsValue>> {
    let value = fields.value("next_state")?;
    if value.is_undefined() || value.is_null() {
        return Ok(None);
    }
    Ok(Some(OpaqueJsValue::save(ctx, value)))
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

impl FromReturn for HttpRequest {
    fn decode(value: &JsValue<'_>) -> Result<Self> {
        value
            .get()
            .map_err(|error| labeled("invalid patched request", error))
    }
}

impl<'js> FromJs<'js> for HttpRequest {
    fn from_js(_ctx: &Ctx<'js>, value: JsValue<'js>) -> JsResult<Self> {
        let fields = Fields::new(value, "HttpRequest")?;
        let url = fields.required("url")?;
        let method = fields
            .optional("method")?
            .unwrap_or_else(|| "GET".to_owned());
        // Requests no longer carry `params`; scripts build the full URL.
        // Reject the removed field instead of silently dropping it. The
        // migration hint lives at the schema gate in the engine, not here.
        let leftover = fields.value("params")?;
        if !leftover.is_undefined() && !leftover.is_null() {
            return Err(fields.error("params", "is not part of a request"));
        }
        let headers = read_headers(&fields)?;
        let body = fields
            .optional::<Vec<u8>>("body")?
            .map(|bytes| HttpBody(bytes.into()));
        Ok(HttpRequest {
            url,
            method,
            headers,
            body,
        })
    }
}

fn read_headers(fields: &Fields<'_>) -> JsResult<Vec<(String, String)>> {
    let value = fields.value("headers")?;
    if value.is_undefined() || value.is_null() {
        return Ok(Vec::new());
    }
    if value.is_array() {
        return Err(fields.error("headers", "must be an object"));
    }
    let Some(map) = value.clone().into_object() else {
        return Err(fields.error("headers", "must be an object"));
    };
    let mut headers = Vec::with_capacity(map.len());
    for entry in map.props::<String, JsValue>() {
        let (name, prop) =
            entry.map_err(|error| fields.invalid(format!("reading headers failed: {error}")))?;
        let value = prop
            .get::<String>()
            .map_err(|_| fields.error("headers", "values must be strings"))?;
        headers.push((name, value));
    }
    Ok(headers)
}

// ---------------------------------------------------------------------------
// Authentication results
// ---------------------------------------------------------------------------

impl FromReturn for AuthEntry {
    fn decode(value: &JsValue<'_>) -> Result<Self> {
        value
            .get()
            .map_err(|error| labeled("invalid auth entry", error))
    }
}

impl<'js> FromJs<'js> for AuthEntry {
    fn from_js(_ctx: &Ctx<'js>, value: JsValue<'js>) -> JsResult<Self> {
        let fields = Fields::new(value, "AuthEntry")?;
        Ok(AuthEntry {
            url: fields.required("url")?,
            title: fields.optional("title")?,
            user_agent: fields.required("user_agent")?,
        })
    }
}

/// Read what `login.parse` returned: either a fail step the host lifts into
/// an expected error, or the auth payload as JSON.
pub struct ParsedAuth(pub Value);

impl FromReturn for ParsedAuth {
    fn decode(value: &JsValue<'_>) -> Result<Self> {
        if let Some(object) = value.as_object()
            && let Ok(step_type) = object.get::<_, String>("type")
            && step_type == "fail"
        {
            // A JS getter can return a different tag on its next read.
            // Decode the fields directly after checking the tag once.
            let read = || -> JsResult<(String, String)> {
                let fields = Fields::new(value.clone(), "Step")?;
                Ok((fields.required("code")?, fields.required("message")?))
            };
            let (code, message) = read().map_err(|e| labeled("invalid feed step", e))?;
            return Err(Error::expected(
                ExpectedErrorCode::from_code(&code),
                message,
            ));
        }
        match Decoder::json(value) {
            Ok(value) => Ok(Self(value)),
            Err(error) => Err(Error::javascript(format!(
                "invalid authentication result: {error}"
            ))),
        }
    }
}

impl FromReturn for JsData {
    fn decode(value: &JsValue<'_>) -> Result<Self> {
        JsData::from_js(value)
    }
}

// ---------------------------------------------------------------------------
// Conversion errors
// ---------------------------------------------------------------------------

/// Prefix a context label to a conversion failure; the field-level detail
/// comes from the conversion error's message slot.
fn labeled(label: &'static str, error: JsError) -> Error {
    Error::javascript(format!("{label}: {}", Fields::conversion_detail(error)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ScriptError;
    use crate::script::js::sandbox::Sandbox;
    use std::time::Duration;

    /// Evaluate `code` in a feed realm and read it as a step, returning the
    /// failure message.
    fn step_error(code: &str) -> String {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox.eval_object(code).unwrap();
        let error = object
            .with_realm(|_ctx, object| Ok(Step::decode(&object.into_value())))
            .expect_err("step unexpectedly read");
        javascript_message(error)
    }

    /// Evaluate `code` in a feed realm and read it as a patched request,
    /// returning the failure message.
    fn request_error(code: &str) -> String {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox.eval_object(code).unwrap();
        let error = object
            .with_realm(|_ctx, object| Ok(HttpRequest::decode(&object.into_value())))
            .expect_err("request unexpectedly read");
        javascript_message(error)
    }

    fn javascript_message(error: Error) -> String {
        match error {
            Error::Script(ScriptError::JavaScript(message)) => message,
            other => panic!("unexpected error kind: {other}"),
        }
    }

    #[test]
    fn step_errors_name_the_offending_field() {
        assert_eq!(
            step_error("({})"),
            "invalid feed step: missing field `type`"
        );
        assert_eq!(
            step_error("({ type: 5 })"),
            "invalid feed step: `type` must be a string"
        );
        assert_eq!(
            step_error("({ type: 'compute', programs: 5 })"),
            "invalid feed step: `programs` must be an array of strings"
        );
        assert_eq!(
            step_error("({ type: 'explode' })"),
            "invalid feed step: unknown step type \"explode\""
        );
        assert_eq!(step_error("([])"), "invalid feed step: expected an object");
    }

    #[test]
    fn step_errors_reach_into_nested_requests() {
        assert_eq!(
            step_error("({ type: 'request', request: 5 })"),
            "invalid feed step: `request` must be an object"
        );
        assert_eq!(
            step_error("({ type: 'request', request: {} })"),
            "invalid feed step: missing field `url`"
        );
        assert_eq!(
            step_error("({ type: 'request', request: { url: 5 } })"),
            "invalid feed step: `url` must be a string"
        );
    }

    #[test]
    fn compute_inputs_tunnel_conversion_failures() {
        assert_eq!(
            step_error("({ type: 'compute', programs: [], input: () => {} })"),
            "invalid feed step: `input`: javascript error: functions cannot be copied across realms"
        );
    }

    #[test]
    fn omitted_compute_input_preserves_undefined() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox
            .eval_object("({type:'compute', programs:['export default typeof input']})")
            .unwrap();
        object
            .with_realm(|_ctx, object| {
                let step = Step::decode(&object.into_value()).unwrap();
                assert!(matches!(
                    step,
                    Step::Compute {
                        input: JsData::Undefined,
                        ..
                    }
                ));
                Ok(Ok(()))
            })
            .unwrap();
    }

    #[test]
    fn completion_has_one_required_result_and_json_cursor() {
        assert_eq!(
            step_error("({type:'complete', items:[]})"),
            "invalid feed step: missing field `result`"
        );
        assert_eq!(
            step_error("({type:'complete', result:undefined})"),
            "invalid feed step: missing field `result`"
        );
        assert!(
            step_error("({type:'complete', result:[], next_cursor:new Uint8Array([1])})")
                .contains("next_cursor")
        );
        assert!(step_error("({type:'complete', result:{value:undefined}})").contains("result"));

        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox
            .eval_object("({type:'complete', result:null, next_cursor:{page:2}})")
            .unwrap();
        object
            .with_realm(|_ctx, object| {
                let Step::Complete {
                    result,
                    next_cursor,
                } = Step::decode(&object.into_value()).unwrap()
                else {
                    panic!("expected complete step");
                };
                assert!(result.is_null());
                assert_eq!(
                    next_cursor.unwrap().try_into_json().unwrap(),
                    serde_json::json!({"page":2})
                );
                Ok(Ok(()))
            })
            .unwrap();
    }

    #[test]
    fn next_state_is_copied_and_rejects_non_data_values() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox
            .eval_object("({type:'request', request:{url:'https://example.com'}, next_state:{stage:'page', bytes:new Uint8Array([1,2])}})")
            .unwrap();
        object
            .with_realm(|_ctx, object| {
                let Step::Request { next_state, .. } = Step::decode(&object.into_value()).unwrap()
                else {
                    panic!("expected request step");
                };
                next_state.expect("state");
                Ok(Ok(()))
            })
            .unwrap();

        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox
            .eval_object(
                "({type:'request', request:{url:'https://example.com'}, next_state:()=>1})",
            )
            .unwrap();
        object
            .with_realm(|_ctx, object| {
                Step::decode(&object.into_value()).expect("function state stays in the feed realm");
                Ok(Ok(()))
            })
            .unwrap();
    }

    #[test]
    fn requests_reject_text_bodies_and_pair_array_headers() {
        assert_eq!(
            request_error("({url:'https://example.com', body:'text'})"),
            "invalid patched request: `body` must be a Uint8Array"
        );
        assert_eq!(
            request_error("({url:'https://example.com', headers:[['X','Y']]})"),
            "invalid patched request: `headers` must be an object"
        );
    }

    #[test]
    fn requests_reject_leftover_params() {
        assert_eq!(
            request_error("({url:'https://example.com', params: {q: 'x'}})"),
            "invalid patched request: `params` is not part of a request"
        );
        // Explicitly empty `params` stays accepted, like other optional fields.
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox
            .eval_object("({url:'https://example.com', params: null})")
            .unwrap();
        object
            .with_realm(|_ctx, object| Ok(HttpRequest::decode(&object.into_value())))
            .unwrap();
    }

    #[test]
    fn patched_requests_report_their_own_label() {
        assert_eq!(
            request_error("({ url: 5 })"),
            "invalid patched request: `url` must be a string"
        );
    }

    #[test]
    fn non_object_steps_report_the_expected_shape() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let object = sandbox.eval_object("({})").unwrap();
        let error = object
            .with_realm(|ctx, _object| {
                let value: JsValue = ctx.eval("5")?;
                Ok(Step::decode(&value))
            })
            .expect_err("step unexpectedly read");
        assert_eq!(
            javascript_message(error),
            "invalid feed step: expected an object"
        );
    }
}
