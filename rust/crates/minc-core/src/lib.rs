#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod ast;
mod codegen;
mod lex;
mod parser;
pub mod u256;

use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

/// Compile error returned for any rejected input (never panics).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CErr {
    pub msg: String,
}

impl CErr {
    pub fn new(msg: impl Into<String>) -> Self {
        Self { msg: msg.into() }
    }
}

impl fmt::Display for CErr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.msg)
    }
}

/// Compiles a minc v4 C-subset source string into raw EVM bytecode.
pub fn compile_c(src: &str) -> Result<Vec<u8>, CErr> {
    compile_c_with_stack(src, true)
}

/// Compiles with explicit stack-locals toggle (`true` = v4 default, `false` = v3 memory mode).
pub fn compile_c_with_stack(src: &str, allow_stack: bool) -> Result<Vec<u8>, CErr> {
    let toks = lex::lex(src)?;
    let mut p = parser::Parser::new(toks);
    let prog = p.program()?;
    codegen::compile_program(&prog, allow_stack)
}
