//! Structured value bridge between Rust and the sandboxed QuickJS realms.
//!
//! The reducer call boundary used to round-trip every argument and result
//! through JSON (`serde → string → json_parse → call → json_stringify →
//! serde`), which silently dropped `undefined`, mangled typed arrays, threw
//! on BigInt, and capped every result by stringified size. This module
//! replaces that boundary with direct value construction and typed readers:
//!
//! * [`convert`] materializes values between JavaScript, [`JsData`], and
//!   JSON, and implements the rquickjs conversion traits so host data
//!   becomes a live object instead of a stringified one.
//! * [`event`] builds the objects the host hands into the realm — the
//!   reducer event, the auth page, and patchable requests.
//! * [`fields`] reads objects field by field; every failure becomes a
//!   conversion error whose message slot names the offending field, which
//!   boundary functions re-label as their own.
//! * [`step`] reads what scripts return — reducer steps, patched requests,
//!   and authentication results — with errors that name the offending field.
//!
mod convert;
mod event;
mod fields;
mod step;

pub(super) use convert::JsData;
#[cfg(feature = "js-storage")]
pub(super) use convert::js_to_json;
#[cfg(any(
    feature = "js-crypto",
    feature = "js-encoding",
    feature = "js-protobuf"
))]
pub(super) use convert::typed_bytes;
pub(super) use event::{Event, OpaqueJsValue, OperationSpec, Round, StepOutcome};
#[cfg(feature = "js-crypto")]
pub(super) use fields::{Fields, conversion_detail};
pub(super) use step::{FromReturn, ParsedAuth, Step};

/// Upper bound for values materialized across the bridge, matching the
/// serialized-result limit the old JSON boundary enforced.
pub(super) const MAX_BRIDGE_BYTES: usize = 16 * 1024 * 1024;
