use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rquickjs::{
    CaughtError, Context, Ctx, Exception, Module, Object, Persistent, Promise, Runtime,
    Value as JsValue,
};

use super::bridge::{FromReturn, JsData, MAX_BRIDGE_BYTES};
use crate::error::{Error, Result};
#[cfg(feature = "js-storage")]
use crate::feed::storage::SharedStorageHandler;
use rquickjs::function::{Flat, IntoArgs, This};

const QUICKJS_HEAP_LIMIT: usize = 32 * 1024 * 1024;
const QUICKJS_STACK_LIMIT: usize = 1024 * 1024;
pub(super) const MAX_COMPUTE_PROGRAMS: usize = 8;
pub(super) const MAX_COMPUTE_SOURCE_BYTES: usize = 4 * 1024 * 1024;
const BOOTSTRAP_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(test)]
const MAX_RESULT_BYTES: usize = 16 * 1024 * 1024;

/// Handles share a single lock and never carry live QuickJS values across threads.
#[derive(Clone)]
pub(super) struct JsObject {
    realm: Arc<Mutex<Registry>>,
    index: usize,
    name: &'static str,
}

pub(super) struct JsFunction<R> {
    owner: JsObject,
    index: usize,
    result: std::marker::PhantomData<fn() -> R>,
}

/// Populated only while binding a module's exports. Drop the persistent
/// references before the sandbox that owns them.
struct Registry {
    objects: Vec<Persistent<Object<'static>>>,
    functions: Vec<Persistent<rquickjs::Function<'static>>>,
    sandbox: Sandbox,
}

// SAFETY: rquickjs parallel allows moving the context. Its persistents stay
// with it and are accessed exclusively under the shared registry mutex.
unsafe impl Send for Registry {}

impl JsObject {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Registry>> {
        self.realm
            .lock()
            .map_err(|_| Error::javascript("QuickJS registry lock poisoned"))
    }

    fn member<T>(
        &self,
        name: &str,
        bind: impl for<'js> FnOnce(&Ctx<'js>, JsValue<'js>, &mut Registry) -> Result<T>,
    ) -> Result<Option<T>> {
        let mut registry = self.lock()?;
        let sandbox = registry.sandbox.clone();
        sandbox.enter(|ctx| {
            let owner = registry.objects[self.index].clone().restore(ctx)?;
            let value: JsValue = owner.get(name)?;
            if value.is_null() || value.is_undefined() {
                return Ok(Ok(None));
            }
            Ok(bind(ctx, value, &mut registry).map(Some))
        })?
    }

    pub(super) fn optional_object(&self, name: &'static str) -> Result<Option<Self>> {
        self.member(name, |ctx, value, registry| {
            let object = value
                .into_object()
                .ok_or_else(|| Error::invalid_feed(format!("{name} must be an object or null")))?;
            let index = registry.objects.len();
            registry.objects.push(Persistent::save(ctx, object));
            Ok(Self {
                realm: self.realm.clone(),
                index,
                name,
            })
        })
    }

    pub(super) fn optional_function<R>(&self, name: &str) -> Result<Option<JsFunction<R>>> {
        self.member(name, |ctx, value, registry| {
            let function = value.into_function().ok_or_else(|| {
                Error::invalid_feed(format!("{}.{name} must be a function or null", self.name))
            })?;
            let index = registry.functions.len();
            registry.functions.push(Persistent::save(ctx, function));
            Ok(JsFunction {
                owner: self.clone(),
                index,
                result: std::marker::PhantomData,
            })
        })
    }

    pub(super) fn function<R>(&self, name: &str) -> Result<JsFunction<R>> {
        self.optional_function(name)?.ok_or_else(|| {
            Error::invalid_feed(format!("missing required function {}.{name}", self.name))
        })
    }

    #[cfg(test)]
    pub(super) fn with_realm<T>(
        &self,
        callback: impl for<'js> FnOnce(Ctx<'js>, Object<'js>) -> rquickjs::Result<Result<T>>,
    ) -> Result<T> {
        let registry = self.lock()?;
        registry.sandbox.enter(|ctx| {
            callback(
                ctx.clone(),
                registry.objects[self.index].clone().restore(ctx)?,
            )
        })?
    }
}

impl<R: FromReturn> JsFunction<R> {
    /// Restore the original receiver and decode the result under the same lock.
    pub(super) fn call(&self, args: impl for<'js> IntoArgs<'js>) -> Result<R> {
        let registry = self.owner.lock()?;
        registry.sandbox.enter(|ctx| {
            let owner = registry.objects[self.owner.index].clone().restore(ctx)?;
            let function = registry.functions[self.index].clone().restore(ctx)?;
            let value = function.call((This(owner), Flat(args)))?;
            Ok(R::decode(&value))
        })?
    }
}

/// A persistent native QuickJS runtime with no host I/O capabilities.
///
/// No filesystem, sockets, process, environment, module loader, or
/// browser networking APIs are installed. Feed HTTP remains represented as
/// data and is executed by Rust after policy validation.
#[derive(Clone)]
pub(super) struct Sandbox {
    context: Context,
    // Keep the runtime after the context so the context is dropped first.
    _runtime: Runtime,
    deadline: Arc<Mutex<Instant>>,
    timeout: Duration,
}

impl Sandbox {
    pub(super) fn new(timeout: Duration) -> Result<Self> {
        Self::new_with_profile(timeout, SandboxProfile::Feed)
    }

    fn new_compute(timeout: Duration) -> Result<Self> {
        Self::new_with_profile(timeout, SandboxProfile::Compute)
    }

    fn new_with_profile(timeout: Duration, profile: SandboxProfile) -> Result<Self> {
        let runtime = Runtime::new().map_err(sandbox_error)?;
        runtime.set_memory_limit(QUICKJS_HEAP_LIMIT);
        runtime.set_max_stack_size(QUICKJS_STACK_LIMIT);

        let deadline = Arc::new(Mutex::new(Instant::now() + BOOTSTRAP_TIMEOUT));
        let interrupt_deadline = Arc::clone(&deadline);
        runtime.set_interrupt_handler(Some(Box::new(move || {
            interrupt_deadline
                .lock()
                .map_or(true, |deadline| Instant::now() >= *deadline)
        })));

        // Both profiles need the Eval intrinsic because Rust's Ctx::eval uses
        // it to load source. The feed profile removes every JavaScript-visible
        // dynamic compiler below, before any untrusted feed source runs.
        let context = Context::full(&runtime).map_err(sandbox_error)?;
        context.with(|ctx| {
            catch_js(&ctx, |ctx| {
                #[cfg(feature = "js-encoding")]
                super::encoding::declare(ctx)?;
                #[cfg(feature = "js-crypto")]
                super::crypto::declare(ctx)?;
                #[cfg(feature = "js-protobuf")]
                super::protobuf::declare(ctx)?;
                if matches!(profile, SandboxProfile::Feed) {
                    #[cfg(feature = "js-html")]
                    super::html::declare(ctx)?;
                    disable_dynamic_compilation(ctx)?;
                }
                Ok(())
            })
        })?;
        Ok(Self {
            context,
            _runtime: runtime,
            deadline,
            timeout,
        })
    }

    #[cfg(feature = "js-storage")]
    /// Declare `langhuan:storage` and wire the per-feed backend for it.
    ///
    /// Only called for feeds whose host installed a backend; feeds without
    /// one fail the import at link time, so the declared-module list stays
    /// the capability list.
    pub(super) fn install_storage(
        &mut self,
        handler: SharedStorageHandler,
        feed_id: &str,
    ) -> Result<()> {
        self.enter(|ctx| super::storage::install(ctx, handler, feed_id))
    }

    /// A single boundary for deadlines and exceptions.
    fn enter<T>(&self, run: impl for<'js> FnOnce(&Ctx<'js>) -> rquickjs::Result<T>) -> Result<T> {
        self.context.with(|ctx| {
            *self
                .deadline
                .lock()
                .map_err(|_| Error::javascript("QuickJS deadline lock poisoned"))? =
                Instant::now() + self.timeout;
            catch_js(&ctx, run)
        })
    }

    /// Execute website-provided programs in a fresh, capability-free realm.
    ///
    /// The only value crossing into the realm is the [`JsData`] input,
    /// materialized as a live JavaScript value (bytes become `Uint8Array`);
    /// the only value crossing out is the final program's result, deep-copied
    /// back as [`JsData`]. The realm is destroyed when this function returns
    /// and never shares globals with a feed.
    pub(super) fn compute(
        programs: &[String],
        input: &JsData,
        timeout: Duration,
    ) -> Result<JsData> {
        if programs.is_empty() || programs.len() > MAX_COMPUTE_PROGRAMS {
            return Err(Error::javascript(format!(
                "compute requires 1..={MAX_COMPUTE_PROGRAMS} programs"
            )));
        }
        let source_bytes = programs.iter().map(String::len).sum::<usize>();
        if source_bytes > MAX_COMPUTE_SOURCE_BYTES {
            return Err(Error::javascript("compute source exceeds the size limit"));
        }
        if input.measure() > MAX_BRIDGE_BYTES {
            return Err(Error::javascript("compute input exceeds the size limit"));
        }

        let sandbox = Self::new_compute(timeout)?;
        let data = sandbox.enter(|ctx| {
            ctx.globals().set("input", input)?;
            let mut result = JsValue::new_undefined(ctx.clone());
            for (index, program) in programs.iter().enumerate() {
                result = module_default(ctx, &format!("<compute-{index}>"), program)?;
            }
            Ok(JsData::decode(&result))
        })??;
        if matches!(data, JsData::Undefined) {
            return Err(Error::javascript("compute returned undefined"));
        }
        Ok(data)
    }

    pub(super) fn eval_script(&self, code: &str) -> Result<()> {
        self.enter(|ctx| ctx.eval(code))
    }

    #[cfg(test)]
    pub(super) fn eval_object(&mut self, code: &str) -> Result<JsObject> {
        self.enter(|ctx| Ok(self.retain(ctx, ctx.eval(code)?)))
    }

    pub(super) fn eval_module_default(&mut self, source: &str) -> Result<JsObject> {
        self.enter(|ctx| {
            let handler = module_default(ctx, "feed", source)?;
            Ok(handler.into_object().map(|obj| self.retain(ctx, obj)))
        })?
        .ok_or_else(|| {
            Error::invalid_feed("JavaScript feed must export default its handler object")
        })
    }

    fn retain<'js>(&self, ctx: &Ctx<'js>, object: Object<'js>) -> JsObject {
        JsObject {
            realm: Arc::new(Mutex::new(Registry {
                objects: vec![Persistent::save(ctx, object)],
                functions: Vec::new(),
                sandbox: self.clone(),
            })),
            index: 0,
            name: "default",
        }
    }

    #[cfg(test)]
    pub(super) fn eval_json(&mut self, code: &str) -> Result<String> {
        let output = self.enter(|ctx| ctx.eval::<String, _>(code))?;
        self.check_result_size(&output)?;
        Ok(output)
    }

    #[cfg(test)]
    pub(super) fn eval_module_json(&mut self, code: &str) -> Result<String> {
        let output = self.enter(|ctx| module_default(ctx, "<test>", code)?.get::<String>())?;
        self.check_result_size(&output)?;
        Ok(output)
    }

    #[cfg(test)]
    fn check_result_size(&self, output: &str) -> Result<()> {
        if output.len() > MAX_RESULT_BYTES {
            return Err(Error::javascript(
                "native QuickJS result exceeds the size limit",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
enum SandboxProfile {
    Feed,
    Compute,
}

/// Run inside the realm, reporting caught exceptions as
/// sandbox errors.
fn catch_js<'js, T>(
    ctx: &Ctx<'js>,
    step: impl FnOnce(&Ctx<'js>) -> rquickjs::Result<T>,
) -> Result<T> {
    CaughtError::catch(ctx, step(ctx)).map_err(|error| sandbox_error(error.to_string()))
}

/// Remove every JavaScript-visible dynamic compiler from the feed realm
/// before any untrusted feed source runs. Compute realms keep `eval` because
/// the host itself evaluates the provided programs.
fn disable_dynamic_compilation<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<()> {
    ctx.eval::<(), _>(
        r#"
        (() => {
          const prototypes = [
            Object.getPrototypeOf(function() {}),
            Object.getPrototypeOf(async function() {}),
            Object.getPrototypeOf(function*() {}),
            Object.getPrototypeOf(async function*() {}),
          ];
          for (const prototype of prototypes) {
            Object.defineProperty(prototype, "constructor", {
              value: undefined,
              writable: false,
              configurable: false,
            });
          }
          Object.defineProperty(globalThis, "eval", {
            value: undefined,
            writable: false,
            configurable: false,
          });
          Object.defineProperty(globalThis, "Function", {
            value: undefined,
            writable: false,
            configurable: false,
          });
        })();
        "#,
    )
}

fn sandbox_error(error: impl std::fmt::Display) -> Error {
    Error::javascript(format!("native QuickJS sandbox: {error}"))
}

/// Ensure a module's evaluation promise completed. A pending promise means
/// the module used top-level await; a rejected one means its body threw —
/// `Promise::result` re-throws the rejection into the context, so returning
/// [`rquickjs::Error::Exception`] here surfaces the original error message.
fn module_default<'js>(ctx: &Ctx<'js>, name: &str, code: &str) -> rquickjs::Result<JsValue<'js>> {
    let module = Module::declare(ctx.clone(), name, code)?;
    let (module, promise) = module.eval()?;
    ensure_module_finished(ctx, &promise)?;
    module.namespace()?.get("default")
}

fn ensure_module_finished<'js>(ctx: &Ctx<'js>, promise: &Promise<'js>) -> rquickjs::Result<()> {
    match promise.result::<JsValue>() {
        None => Err(Exception::throw_message(
            ctx,
            "module evaluation did not complete: top-level await is not supported",
        )),
        Some(Ok(_)) => Ok(()),
        Some(Err(_)) => Err(rquickjs::Error::Exception),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bound_method_keeps_its_receiver_and_resolves_getters_once() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let root = sandbox
            .eval_object(
                r#"({
            get nested() {
                if (this.loaded) throw Error("reloaded object");
                this.loaded = true;
                return { value: 40, get next() {
                    if (this.loaded) throw Error("reloaded method");
                    this.loaded = true;
                    return function(n) { return this.value += n; };
                }};
            }
        })"#,
            )
            .unwrap();
        let nested = root.optional_object("nested").unwrap().unwrap();
        let next = nested.function::<JsData>("next").unwrap();
        drop((nested, root, sandbox));
        assert_eq!(
            next.call((1,)).unwrap().try_into_json().unwrap(),
            serde_json::json!(41)
        );
        std::thread::spawn(move || {
            assert_eq!(
                next.call((2,)).unwrap().try_into_json().unwrap(),
                serde_json::json!(43)
            );
        })
        .join()
        .unwrap();
    }

    #[cfg(feature = "js-encoding")]
    #[test]
    fn encoding_is_available_in_the_feed_realm() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let result = sandbox
            .eval_module_json(
                r#"import { TextDecoder, TextEncoder, Bytes } from "langhuan:encoding";
                   export default JSON.stringify({
                       decoder: typeof TextDecoder,
                       encoder: typeof TextEncoder,
                       bytes: typeof Bytes,
                   });"#,
            )
            .unwrap();
        assert_eq!(
            result,
            r#"{"decoder":"function","encoder":"function","bytes":"object"}"#
        );
    }

    #[cfg(feature = "js-encoding")]
    #[test]
    fn encoding_decodes_text_and_converts_bytes() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let result = sandbox
            .eval_module_json(
                r#"import { TextDecoder, TextEncoder, Bytes } from "langhuan:encoding";
                   export default JSON.stringify({
                       gbk: new TextDecoder("gbk").decode(new Uint8Array([0xC4, 0xE3, 0xBA, 0xC3])),
                       utf8: new TextDecoder().decode(new TextEncoder().encode("你好")),
                       bom: new TextDecoder().decode(new TextEncoder().encode("x")).length,
                       b64: Bytes.toBase64(new TextEncoder().encode("foobar")),
                       hex: Bytes.toHex(Bytes.fromBase64("Zm9vYmFy")),
                       padded: Bytes.fromBase64("Zg==").length,
                       urlSafe: Bytes.toBase64(new Uint8Array([0xFB, 0xFF, 0xBF]), { urlSafe: true }),
                   });"#,
            )
            .unwrap();
        assert_eq!(
            result,
            r#"{"gbk":"你好","utf8":"你好","bom":1,"b64":"Zm9vYmFy","hex":"666f6f626172","padded":1,"urlSafe":"-_-_"}"#
        );
    }

    #[cfg(feature = "js-crypto")]
    #[cfg(feature = "js-encoding")]
    #[test]
    fn crypto_and_compression_work_from_javascript() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let result = sandbox
            .eval_module_json(
                r#"import { Crypto, Compression } from "langhuan:crypto";
                   import { TextDecoder, TextEncoder, Bytes } from "langhuan:encoding";
                   export default JSON.stringify({
                       md5: Bytes.toHex(Crypto.md5(new TextEncoder().encode("abc"))),
                       hmac: Bytes.toHex(Crypto.hmac("sha256", new TextEncoder().encode("Jefe"),
                           new TextEncoder().encode("what do ya want for nothing?"))),
                       gcm: Bytes.toHex(Crypto.aes({
                           op: "encrypt",
                           mode: "gcm",
                           key: Bytes.fromHex("7fddb57453c241d03efbed3ac44e371c"),
                           iv: Bytes.fromHex("ee283a3fc75575e33efd4887"),
                           data: Bytes.fromHex("d5de42b461646c255c87bd2962d3b9a2"),
                       })),
                       gunzip: new TextDecoder().decode(
                           Compression.gunzip(Compression.gzip(new TextEncoder().encode("packed")))),
                       random: Crypto.randomBytes(32).length,
                   });"#,
            )
            .unwrap();
        assert_eq!(
            result,
            concat!(
                r#"{"md5":"900150983cd24fb0d6963f7d28e17f72","#,
                r#""hmac":"5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843","#,
                r#""gcm":"2ccda4a5415cb91e135c2a0f78c9b2fdb36d1df9b9d5e596f83e8b7f52971cb3","#,
                r#""gunzip":"packed","random":32}"#
            )
        );
    }

    #[cfg(feature = "js-encoding")]
    #[test]
    fn compute_realm_has_the_host_byte_utilities() {
        let result = Sandbox::compute(
            &[
                r#"import { TextDecoder, TextEncoder, Bytes } from "langhuan:encoding";
                export default JSON.stringify({
                    decoder: typeof TextDecoder,
                    encoder: typeof TextEncoder,
                    bytes: typeof Bytes,
                });"#
                    .to_owned(),
            ],
            &JsData::Null,
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(
            result,
            JsData::Str(
                r#"{"decoder":"function","encoder":"function","bytes":"object"}"#.to_owned()
            )
        );
    }

    #[test]
    fn exported_modules_follow_the_build_features() {
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        for (module, enabled) in [
            ("encoding", cfg!(feature = "js-encoding")),
            ("crypto", cfg!(feature = "js-crypto")),
            ("protobuf", cfg!(feature = "js-protobuf")),
            ("html", cfg!(feature = "js-html")),
        ] {
            let code = format!(r#"import "langhuan:{module}"; export default "ok";"#);
            let result = sandbox.eval_module_json(&code);
            if enabled {
                assert_eq!(result.unwrap(), "ok");
            } else {
                assert!(
                    result
                        .unwrap_err()
                        .to_string()
                        .contains(&format!("langhuan:{module}"))
                );
            }
        }
    }

    #[test]
    fn has_no_host_capabilities() {
        let result = Sandbox::new(Duration::from_secs(5))
            .unwrap()
            .eval_json(
                r#"JSON.stringify({
                    fetch: typeof fetch,
                    process: typeof process,
                    require: typeof require,
                    wasi: typeof WASI,
                    webAssembly: typeof WebAssembly,
                    deno: typeof Deno,
                    bun: typeof Bun,
                    std: typeof std,
                    os: typeof os,
                })"#,
            )
            .unwrap();
        assert_eq!(
            result,
            r#"{"fetch":"undefined","process":"undefined","require":"undefined","wasi":"undefined","webAssembly":"undefined","deno":"undefined","bun":"undefined","std":"undefined","os":"undefined"}"#
        );
    }

    #[test]
    fn feed_realm_disables_dynamic_code_compilation() {
        let result = Sandbox::new(Duration::from_secs(5))
            .unwrap()
            .eval_json(
                r#"JSON.stringify({
                    evalType: typeof eval,
                    functionType: typeof Function,
                    constructorCompile: (() => {
                        try {
                            return (() => {}).constructor("return 1")();
                        } catch (_) {
                            return "blocked";
                        }
                    })(),
                })"#,
            )
            .unwrap();
        assert_eq!(
            result,
            r#"{"evalType":"undefined","functionType":"undefined","constructorCompile":"blocked"}"#
        );
    }

    #[test]
    fn compute_uses_a_disposable_capability_free_realm() {
        let result = Sandbox::compute(
            &[
                "globalThis.remoteValue = input.value * 2;".to_owned(),
                r#"export default {
                    value: globalThis.remoteValue,
                    evalType: typeof eval,
                    htmlType: typeof HTML,
                    fetchType: typeof fetch,
                    processType: typeof process,
                    authType: typeof auth,
                    requireType: typeof require,
                    stdType: typeof std,
                    osType: typeof os,
                    webAssemblyType: typeof WebAssembly,
                };"#
                .to_owned(),
            ],
            &JsData::from_json(&serde_json::json!({ "value": 21 })),
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(
            result.try_into_json().unwrap(),
            serde_json::json!({
                "value": 42,
                "evalType": "function",
                "htmlType": "undefined",
                "fetchType": "undefined",
                "processType": "undefined",
                "authType": "undefined",
                "requireType": "undefined",
                "stdType": "undefined",
                "osType": "undefined",
                "webAssemblyType": "undefined",
            })
        );

        let next = Sandbox::compute(
            &["export default typeof globalThis.remoteValue;".to_owned()],
            &JsData::Null,
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(
            next.try_into_json().unwrap(),
            serde_json::json!("undefined")
        );
    }

    #[test]
    fn compute_input_and_result_can_carry_bytes() {
        let result = Sandbox::compute(
            &[
                "globalThis.kept = input.bytes;".to_owned(),
                r#"export default { length: input.bytes.length, first: input.bytes[0], kind: Object.prototype.toString.call(globalThis.kept) };"#
                    .to_owned(),
            ],
            &JsData::Obj(vec![(
                "bytes".to_owned(),
                JsData::Bytes(bytes::Bytes::from_static(&[7, 8, 9])),
            )]),
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(
            result.try_into_json().unwrap(),
            serde_json::json!({
                "length": 3,
                "first": 7,
                "kind": "[object Uint8Array]",
            })
        );

        let echoed = Sandbox::compute(
            &["export default input.bytes;".to_owned()],
            &JsData::Obj(vec![(
                "bytes".to_owned(),
                JsData::Bytes(bytes::Bytes::from_static(&[250, 251])),
            )]),
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(
            echoed,
            JsData::Bytes(bytes::Bytes::from_static(&[250, 251]))
        );
    }

    #[test]
    fn compute_rejects_undefined_results() {
        let error = Sandbox::compute(
            &["globalThis.nothing = 1;".to_owned()],
            &JsData::Null,
            Duration::from_secs(5),
        )
        .unwrap_err();
        assert!(error.to_string().contains("undefined"));
    }

    #[test]
    fn compute_interrupts_infinite_loop() {
        let error = Sandbox::compute(
            &["while (true) {}".to_owned()],
            &JsData::Null,
            Duration::from_millis(50),
        )
        .unwrap_err();
        assert!(error.to_string().contains("interrupt"));
    }

    #[test]
    fn enforces_heap_limit() {
        let error = Sandbox::new(Duration::from_secs(5))
            .unwrap()
            .eval_json(
                r#"(() => {
                  const values = [];
                  while (true) values.push("x".repeat(1024 * 1024));
                })()"#,
            )
            .unwrap_err();
        assert!(error.to_string().to_lowercase().contains("memory"));
    }

    #[test]
    fn enforces_stack_limit() {
        let error = Sandbox::new(Duration::from_secs(5))
            .unwrap()
            .eval_json("(function recurse() { return recurse(); })()")
            .unwrap_err();
        assert!(error.to_string().to_lowercase().contains("stack"));
    }

    #[test]
    fn supports_unicode_and_control_character_regexps() {
        let result = Sandbox::new(Duration::from_secs(5))
            .unwrap()
            .eval_json(
                r#"JSON.stringify({
                    invalid: /[;,\x00-\x1f\x7f]/.test("1"),
                    message: "登錄尚未完成：未檢測到起點登錄 Cookie",
                })"#,
            )
            .unwrap();
        assert!(result.contains("登錄尚未完成"));
    }

    #[cfg(feature = "js-html")]
    #[test]
    fn html_module_is_available_in_the_feed_realm() {
        let result = Sandbox::new(Duration::from_secs(5))
            .unwrap()
            .eval_module_json(
                r#"import { HTML } from "langhuan:html";
                   export default JSON.stringify({
                       html: typeof HTML,
                       parse: typeof HTML.parse,
                       encode: typeof HTML.encodeURIComponent,
                       encodes: typeof HTML.encodeURIComponents,
                       decodeEntities: typeof HTML.decodeEntities,
                       find: typeof HTML.parse("<div><p>x</p></div>").find,
                   });"#,
            )
            .unwrap();
        assert_eq!(
            result,
            r#"{"html":"object","parse":"function","encode":"function","encodes":"function","decodeEntities":"function","find":"function"}"#
        );
    }

    #[test]
    fn interrupts_infinite_loop() {
        let error = Sandbox::new(Duration::from_millis(50))
            .unwrap()
            .eval_json("while (true) {}")
            .unwrap_err();
        assert!(error.to_string().contains("interrupt"));
    }
}
