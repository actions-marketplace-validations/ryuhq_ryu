//! The router walker behind the route inventory test (`route_inventory_test`).
//!
//! axum 0.7 has no public route iterator. Its `Router` `Debug` output prints
//! the route table (`RouteId(n): "/path"`) and each method router's handler
//! slots (`post: Route`, `get: None`, ...), so the walker parses that. If an
//! axum upgrade changes the format, [`walk`] panics instead of returning an
//! empty or partial table. `walker_reads_the_constructed_router` tests it.

use std::collections::{BTreeMap, BTreeSet};

use regex::Regex;

/// The `(method, path)` pairs the router serves, from its `Debug` output.
pub(super) fn walk(router: &axum::Router) -> BTreeSet<(String, String)> {
    let debug = format!("{router:?}");
    let start = debug
        .find("path_router: ")
        .expect("the axum Router Debug format names its path router");
    let end = debug
        .find(", fallback_router: ")
        .expect("the axum Router Debug format names its fallback router");
    let table = &debug[start..end];
    assert!(
        debug.contains("default_fallback: true"),
        "the Gateway router must not install a catch-all fallback handler"
    );

    let path_pattern = Regex::new(r#"RouteId\((\d+)\): "((?:[^"\\]|\\.)*)""#).unwrap();
    let paths: BTreeMap<u32, String> = path_pattern
        .captures_iter(table)
        .map(|captures| (captures[1].parse().unwrap(), captures[2].to_owned()))
        .collect();

    let slots = [
        "get", "head", "delete", "options", "patch", "post", "put", "trace", "connect", "fallback",
    ];
    let method_pattern = Regex::new(&format!(
        r"RouteId\((\d+)\): MethodRouter\(MethodRouter \{{ {}",
        slots
            .iter()
            .map(|slot| format!(r"{slot}: (\w+),"))
            .collect::<Vec<_>>()
            .join(" ")
            .trim_end_matches(',')
    ))
    .unwrap();
    let service_pattern = Regex::new(r"RouteId\((\d+)\): Route\(").unwrap();

    let mut methods: BTreeMap<u32, BTreeSet<String>> = BTreeMap::new();
    for captures in method_pattern.captures_iter(table) {
        let id: u32 = captures[1].parse().unwrap();
        let mut served = BTreeSet::new();
        for (index, slot) in slots.iter().enumerate() {
            let handler = &captures[index + 2];
            match *slot {
                // An `any(...)` handler, or a `fallback(...)` on a method
                // router, serves every method.
                "fallback" if handler != "Default" => {
                    served.insert("ANY".to_owned());
                }
                "fallback" => {}
                // `get(...)` also answers HEAD, so HEAD is folded into GET.
                "head" if &captures[2] != "None" => {}
                _ if handler != "None" => {
                    served.insert(slot.to_ascii_uppercase());
                }
                _ => {}
            }
        }
        methods.insert(id, served);
    }
    for captures in service_pattern.captures_iter(table) {
        methods.insert(
            captures[1].parse().unwrap(),
            BTreeSet::from(["ANY".to_owned()]),
        );
    }

    let mut routes = BTreeSet::new();
    for (id, path) in paths {
        // axum's own nest and fallback plumbing, never a Gateway route.
        if path.contains("__private__axum") {
            continue;
        }
        let served = methods
            .get(&id)
            .unwrap_or_else(|| panic!("no handler parsed for {path}: the walker is out of date"));
        assert!(
            !served.is_empty(),
            "{path} serves no method: the walker is out of date"
        );
        for method in served {
            routes.insert((method.clone(), path.clone()));
        }
    }
    routes
}
