//! Public names used by the hub for script-backed feeds.
//!
//! The QuickJS runtime implements the schema 6 book source contract.
pub type ScriptFeed = super::js::JsFeed;
pub type ScriptSupportAuth = super::js::JsSupportAuth;
pub use super::js::DebugOperationPage;
