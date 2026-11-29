// 仅允许在 wasm 导出符号所需的 #[no_mangle] 属性上放行 unsafe_code；
// 本文件及整个工程的函数体内均不存在任何 unsafe 代码块或裸指针操作。
#![deny(unsafe_code)]

use std::cell::RefCell;

struct WasmBuf {
    input: Vec<u8>,
    output: Vec<u8>,
}

impl WasmBuf {
    const fn new() -> Self {
        Self {
            input: Vec::new(),
            output: Vec::new(),
        }
    }
}

thread_local! {
    static STATE: RefCell<WasmBuf> = const { RefCell::new(WasmBuf::new()) };
}

/// 清空输入和输出缓冲，准备下一次编译。
// SAFETY (1/5): 单独打包的 wasm32 cdylib，导出名 minc_reset 全局唯一、不与标准库或链接器符号冲突；
// 无参数无指针，函数体全为 safe Rust。
#[allow(unsafe_code)]
#[no_mangle]
pub extern "C" fn minc_reset() {
    STATE.with(|s| {
        let mut b = s.borrow_mut();
        b.input.clear();
        b.output.clear();
    });
}

/// 每次按小端序塞入最多 16 字节 UTF-8 源码（用标量 u32 传参，避免任何裸指针读写）。
// SAFETY (2/5): 单独打包的 wasm32 cdylib，导出名 minc_push16 全局唯一、不与标准库或链接器符号冲突；
// 所有参数均为标量 u32，count 截断到 <= 16，函数体全为 safe Rust。
#[allow(unsafe_code)]
#[no_mangle]
pub extern "C" fn minc_push16(w0: u32, w1: u32, w2: u32, w3: u32, n: u32) {
    let count = (n as usize).min(16);
    if count == 0 {
        return;
    }
    let mut chunk = [0u8; 16];
    chunk[0..4].copy_from_slice(&w0.to_le_bytes());
    chunk[4..8].copy_from_slice(&w1.to_le_bytes());
    chunk[8..12].copy_from_slice(&w2.to_le_bytes());
    chunk[12..16].copy_from_slice(&w3.to_le_bytes());
    STATE.with(|s| {
        s.borrow_mut().input.extend_from_slice(&chunk[..count]);
    });
}

/// 编译缓冲中的源码：成功返回 1（输出缓冲为 EVM 字节码），失败返回 0（输出缓冲为 UTF-8 错误信息）。
// SAFETY (3/5): 单独打包的 wasm32 cdylib，导出名 minc_compile 全局唯一、不与标准库或链接器符号冲突；
// 无指针参/返回值，函数体全为 safe Rust。
#[allow(unsafe_code)]
#[no_mangle]
pub extern "C" fn minc_compile() -> i32 {
    STATE.with(|s| {
        let mut b = s.borrow_mut();
        b.output.clear();
        let src = match core::str::from_utf8(&b.input) {
            Ok(text) => text,
            Err(_) => {
                b.output.extend_from_slice("输入不是合法 UTF-8".as_bytes());
                return 0;
            }
        };
        match minc_core::compile_c(src) {
            Ok(code) => {
                b.output = code;
                1
            }
            Err(e) => {
                b.output = e.msg.into_bytes();
                0
            }
        }
    })
}

/// 返回输出缓冲字节数（成功为字节码长度，失败为错误消息 UTF-8 长度）。
// SAFETY (4/5): 单独打包的 wasm32 cdylib，导出名 minc_out_len 全局唯一、不与标准库或链接器符号冲突；
// 返回标量 u32，函数体全为 safe Rust。
#[allow(unsafe_code)]
#[no_mangle]
pub extern "C" fn minc_out_len() -> u32 {
    STATE.with(|s| s.borrow().output.len() as u32)
}

/// 从输出缓冲 offset 处按小端序读 4 字节（越界位置补 0）。
// SAFETY (5/5): 单独打包的 wasm32 cdylib，导出名 minc_read4 全局唯一、不与标准库或链接器符号冲突；
// 通过 Vec::get 边界检查读取，返回标量 u32，函数体全为 safe Rust。
#[allow(unsafe_code)]
#[no_mangle]
pub extern "C" fn minc_read4(offset: u32) -> u32 {
    STATE.with(|s| {
        let b = s.borrow();
        let off = offset as usize;
        let mut out = [0u8; 4];
        for i in 0..4 {
            if let Some(&byte) = b.output.get(off + i) {
                out[i] = byte;
            }
        }
        u32::from_le_bytes(out)
    })
}
