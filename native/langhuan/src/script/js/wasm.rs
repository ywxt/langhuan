//! Feed-only Wasm bindings. The JS handle owns compiled code, never a live store.
use super::module::{Namespace, declare_module};
use crate::script::wasm::{self, Modules};
use rquickjs::module::{Declarations, Exports, ModuleDef};
use rquickjs::{Ctx, Exception, Object, Result as JsResult, TypedArray};
use std::cell::{Cell, RefCell};

const MAX_ACTIONS: usize = 16;
// Runtime-local and reset once on entry, even when guest exceptions are caught.
type Budget = Cell<usize>;

pub(super) fn reset_budget(ctx: &Ctx<'_>) {
    if let Some(budget) = ctx.userdata::<Budget>() {
        budget.set(MAX_ACTIONS);
    }
}

fn charge(ctx: &Ctx<'_>) -> JsResult<()> {
    let budget = ctx
        .userdata::<Budget>()
        .ok_or_else(|| Exception::throw_message(ctx, "Wasm unavailable"))?;
    let left = budget
        .get()
        .checked_sub(1)
        .ok_or_else(|| Exception::throw_message(ctx, "Wasm operation limit reached"))?;
    budget.set(left);
    Ok(())
}

struct WasmModule;

pub(super) fn declare(ctx: &Ctx<'_>) -> JsResult<()> {
    ctx.store_userdata(Budget::new(MAX_ACTIONS))
        .map_err(|_| Exception::throw_message(ctx, "cannot install Wasm budget"))?;
    declare_module::<WasmModule>(ctx, "langhuan:wasm")
}

impl ModuleDef for WasmModule {
    fn declare<'js>(exports: &Declarations<'js>) -> JsResult<()> {
        exports.declare("Wasm")?;
        Ok(())
    }

    fn evaluate<'js>(ctx: &Ctx<'js>, exports: &Exports<'js>) -> JsResult<()> {
        let modules = RefCell::new(Modules::default());
        let wasm = Namespace::new(ctx)?
            .function(
                "load",
                move |ctx: Ctx<'js>, source: TypedArray<'js, u8>| -> JsResult<Object<'js>> {
                    charge(&ctx)?;
                    let bytes = super::bridge::bounded_bytes(&ctx, &source, wasm::MAX_MODULE)?;
                    let module = modules
                        .borrow_mut()
                        .load(bytes)
                        .map_err(|e| Exception::throw_message(&ctx, &format!("Wasm.load: {e}")))?;
                    Ok(Namespace::new(&ctx)?
                        .function(
                            "call",
                            move |ctx: Ctx<'js>, name: String, input: TypedArray<'js, u8>| {
                                charge(&ctx)?;
                                let input =
                                    super::bridge::bounded_bytes(&ctx, &input, wasm::MAX_BUFFER)?;
                                let output = wasm::call(&module, &name, &input).map_err(|e| {
                                    Exception::throw_message(&ctx, &format!("Wasm.call: {e}"))
                                })?;
                                TypedArray::new_copy(ctx, output)
                            },
                        )?
                        .object())
                },
            )?
            .object();
        exports.export("Wasm", wasm)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::script::js::{bridge::JsData, sandbox::Sandbox};
    use std::time::Duration;

    #[test]
    fn loads_from_js_and_isolates_calls_and_subarrays() {
        let binary = wat::parse_str(
            r#"(module
            (memory (export "memory") 1)
            (global $count (mut i32) (i32.const 0))
            (func (export "alloc") (param i32) (result i32) i32.const 16)
            (func (export "change") (param i32 i32) (result i64)
                global.get $count i32.const 1 i32.add global.set $count
                local.get 0 local.get 0 i32.load8_u global.get $count i32.add i32.store8
                local.get 0 i64.extend_i32_u i64.const 32 i64.shl
                local.get 1 i64.extend_i32_u i64.or))"#,
        )
        .unwrap();
        let code = format!(
            r#"
            import {{ Wasm }} from 'langhuan:wasm';
            const module = Wasm.load(new Uint8Array({binary:?}));
            const data = new Uint8Array([0,4,255,0]).subarray(1,3);
            const a=module.call("change",data);
            const b=module.call("change",data);
            export default JSON.stringify([a instanceof Uint8Array,...a,...b,...data]);
        "#
        );
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        assert_eq!(
            sandbox.eval_module_json(&code).unwrap(),
            "[true,5,255,5,255,4,255]"
        );
    }

    #[test]
    fn compute_cannot_import_wasm() {
        let error = Sandbox::compute(
            &["import { Wasm } from 'langhuan:wasm'; export default typeof Wasm;".into()],
            &JsData::Null,
            Duration::from_secs(1),
        )
        .unwrap_err();
        assert!(error.to_string().contains("langhuan:wasm"), "{error}");
    }

    #[test]
    fn documented_example_and_budget_reset_between_handler_calls() {
        let docs = include_str!("../../../../../docs/book-sources/api-reference.md");
        let example = docs
            .split_once("## `langhuan:wasm`")
            .unwrap()
            .1
            .split_once("```js\n")
            .unwrap()
            .1
            .split_once("```")
            .unwrap()
            .0;
        let code = format!(
            r#"{example}
            export default {{
                probe() {{
                    let successes = 0;
                    try {{
                        for(let i=0; i<17; i++) {{
                            demo.call("increment", new Uint8Array([0]));
                            successes++;
                        }}
                    }} catch(e) {{
                        if (!String(e).includes("operation limit")) throw e;
                    }}
                    return [Array.from(output),successes];
                }}
            }};"#
        );
        let mut sandbox = Sandbox::new(Duration::from_secs(5)).unwrap();
        let feed = sandbox.eval_module_default(&code).unwrap();
        let probe = feed.function::<JsData>("probe").unwrap();
        for _ in 0..2 {
            let data = probe.call(()).unwrap();
            assert_eq!(data.into_json(), serde_json::json!([[5, 255], 16]));
        }
    }
}
