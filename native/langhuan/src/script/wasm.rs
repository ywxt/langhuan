//! Import-free, metered Wasm transformations. No JS values or feed capabilities.
use wasmi::{
    CompilationMode, Config, EnforcedLimits, Engine, Instance, Module, Store, StoreLimitsBuilder,
};

pub(super) const MAX_MODULE: usize = 512 * 1024;
pub(super) const MAX_BUFFER: usize = 4 * 1024 * 1024;
const MAX_MODULES: usize = 4;
const MAX_MEMORY: usize = 8 * 1024 * 1024;
const FUEL: u64 = 5_000_000;

/// Owned by one feed. Never evict a module while JS may retain handles to it.
#[derive(Default)]
pub(super) struct Modules(Vec<(Vec<u8>, Module)>);

impl Modules {
    pub(super) fn load(&mut self, bytes: Vec<u8>) -> Result<Module, String> {
        if bytes.len() > MAX_MODULE {
            return Err("module exceeds 512 KiB".into());
        }
        if let Some((_, module)) = self.0.iter().find(|(key, _)| key == &bytes) {
            return Ok(module.clone());
        }
        if self.0.len() >= MAX_MODULES {
            return Err("module limit reached".into());
        }
        // A failed compilation drops its engine and all associated allocations.
        let mut config = Config::default();
        config
            .consume_fuel(true)
            .compilation_mode(CompilationMode::Eager)
            .enforced_limits(EnforcedLimits::strict())
            .wasm_multi_memory(false)
            .set_max_recursion_depth(256)
            .set_max_stack_height(256 * 1024);
        let module = Module::new(&Engine::new(&config), &bytes[..]).map_err(|e| e.to_string())?;
        if module.imports().next().is_some() {
            return Err("imports are forbidden".into());
        }
        self.0.push((bytes, module.clone()));
        Ok(module)
    }
}

pub(super) fn call(module: &Module, name: &str, input: &[u8]) -> Result<Vec<u8>, String> {
    if input.len() > MAX_BUFFER {
        return Err("input exceeds 4 MiB".into());
    }
    let limits = StoreLimitsBuilder::new()
        .memory_size(MAX_MEMORY)
        .memories(1)
        .instances(1)
        .tables(1)
        .table_elements(4096)
        .trap_on_grow_failure(true)
        .build();
    let mut store = Store::new(module.engine(), limits);
    store.limiter(|limits| limits);
    // The start function, allocator and user export share a single budget.
    store.set_fuel(FUEL).map_err(|e| e.to_string())?;
    let instance = Instance::new(&mut store, module, &[]).map_err(|e| e.to_string())?;
    let memory = instance
        .get_memory(&store, "memory")
        .ok_or("missing exported memory")?;
    let alloc = instance
        .get_typed_func::<i32, i32>(&store, "alloc")
        .map_err(|_| "expected alloc(i32) -> i32")?;
    let transform = instance
        .get_typed_func::<(i32, i32), i64>(&store, name)
        .map_err(|_| "expected a transform export (i32, i32) -> i64")?;
    let len = input.len() as i32;
    let ptr = alloc.call(&mut store, len).map_err(|e| e.to_string())?;
    memory
        .write(&mut store, ptr as u32 as usize, input)
        .map_err(|_| "input outside memory")?;
    let packed = transform
        .call(&mut store, (ptr, len))
        .map_err(|e| e.to_string())? as u64;
    let start = (packed >> 32) as usize;
    let len = packed as u32 as usize;
    if len > MAX_BUFFER {
        return Err("output exceeds 4 MiB".into());
    }
    // Validate against post-call memory, including on 32-bit Android.
    memory
        .data(&store)
        .get(start..)
        .and_then(|tail| tail.get(..len))
        .map(<[u8]>::to_vec)
        .ok_or_else(|| "output outside memory".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn binary(body: &str) -> Vec<u8> {
        wat::parse_str(format!(
            r#"(module
            (memory (export "memory") 1)
            (func (export "alloc") (param i32) (result i32) i32.const 16)
            (func (export "run") (param i32 i32) (result i64) {body}))"#
        ))
        .unwrap()
    }

    #[test]
    fn cache_is_bounded_by_distinct_binaries() {
        let mut modules = Modules::default();
        for i in 0..MAX_MODULES {
            modules.load(binary(&format!("i64.const {i}"))).unwrap();
        }
        modules.load(binary("i64.const 0")).unwrap();
        assert!(modules.load(binary("i64.const 10")).is_err());
        assert_eq!(modules.0.len(), MAX_MODULES);
    }

    #[test]
    fn rejects_invalid_imported_and_oversized_modules() {
        let mut modules = Modules::default();
        assert!(modules.load(vec![0; MAX_MODULE + 1]).is_err());
        assert!(modules.load(vec![1, 2, 3]).is_err());
        let imported = wat::parse_str(r#"(module (import "env" "read" (func)))"#).unwrap();
        assert!(modules.load(imported).unwrap_err().contains("imports"));
        assert!(modules.0.is_empty());
    }

    #[test]
    fn rejects_invalid_ranges_signatures_and_sizes() {
        let run = |body: &str| {
            let module = Modules::default().load(binary(body)).unwrap();
            call(&module, "run", &[0]).unwrap_err()
        };
        assert!(run("i64.const 0xffffffff00000002").contains("outside memory"));
        assert!(run("i64.const 4194305").contains("output exceeds"));
        assert!(run("i64.const 0x0001000000000001").contains("outside memory"));
        let module = Modules::default().load(binary("i64.const 0")).unwrap();
        assert!(call(&module, "run", &vec![0; MAX_BUFFER + 1]).is_err());
        assert!(
            call(&module, "run", &vec![0; 65536])
                .unwrap_err()
                .contains("input outside")
        );
        assert!(call(&module, "alloc", &[]).is_err());
        assert!(call(&module, "missing", &[]).is_err());
        assert_eq!(call(&module, "run", &[]).unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn traps_growth_and_unbounded_execution_including_start() {
        for body in [
            "i32.const 128 memory.grow drop i64.const 0",
            "(loop br 0) unreachable",
            "unreachable",
        ] {
            let module = Modules::default().load(binary(body)).unwrap();
            assert!(call(&module, "run", &[]).is_err());
        }
        let start = wat::parse_str("(module (func $init (loop br 0)) (start $init))").unwrap();
        let module = Modules::default().load(start).unwrap();
        assert!(call(&module, "run", &[]).unwrap_err().contains("fuel"));
    }
}
