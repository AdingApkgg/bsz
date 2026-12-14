//! Library crate of busuanzi-rs (v0.3): the binary in `main.rs` is a thin wrapper so that
//! integration tests can drive the same code.

pub mod cli;
pub mod config;
pub mod error;
pub mod http;
pub mod store;
pub mod sync_engine;
