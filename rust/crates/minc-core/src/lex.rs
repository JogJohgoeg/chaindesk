#![forbid(unsafe_code)]

use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use crate::u256::U256;
use crate::CErr;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kw {
    Int,
    If,
    Else,
    While,
    For,
    Return,
    Break,
    Continue,
    Input,
}

impl Kw {
    pub const fn as_str(self) -> &'static str {
        match self {
            Kw::Int => "int",
            Kw::If => "if",
            Kw::Else => "else",
            Kw::While => "while",
            Kw::For => "for",
            Kw::Return => "return",
            Kw::Break => "break",
            Kw::Continue => "continue",
            Kw::Input => "input",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Tok {
    Num(U256),
    Kw(Kw),
    Id(String),
    Op(&'static str),
    Eof,
}

impl Tok {
    pub fn display_val(&self) -> String {
        match self {
            Tok::Num(v) => format!("{:?}", v),
            Tok::Kw(k) => format!("{:?}", k.as_str()),
            Tok::Id(s) => format!("{:?}", s),
            Tok::Op(s) => format!("{:?}", s),
            Tok::Eof => String::from("None"),
        }
    }
}

#[inline]
fn is_py_ascii_space(b: u8) -> bool {
    // Matches Python's \s in re.A mode: [ \t\n\r\f\v]
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0c | 0x0b)
}

#[inline]
fn is_id_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

#[inline]
fn is_id_cont(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn match_op(rem: &[u8]) -> Option<&'static str> {
    if rem.len() >= 3 {
        match &rem[..3] {
            b"<<=" => return Some("<<="),
            b">>=" => return Some(">>="),
            _ => {}
        }
    }
    if rem.len() >= 2 {
        match &rem[..2] {
            b"++" => return Some("++"),
            b"--" => return Some("--"),
            b"+=" => return Some("+="),
            b"-=" => return Some("-="),
            b"*=" => return Some("*="),
            b"/=" => return Some("/="),
            b"%=" => return Some("%="),
            b"&=" => return Some("&="),
            b"|=" => return Some("|="),
            b"^=" => return Some("^="),
            b"==" => return Some("=="),
            b"!=" => return Some("!="),
            b"<=" => return Some("<="),
            b">=" => return Some(">="),
            b"&&" => return Some("&&"),
            b"||" => return Some("||"),
            b"<<" => return Some("<<"),
            b">>" => return Some(">>"),
            _ => {}
        }
    }
    if !rem.is_empty() {
        let s = match rem[0] {
            b'-' => "-",
            b'+' => "+",
            b'*' => "*",
            b'/' => "/",
            b'%' => "%",
            b'<' => "<",
            b'>' => ">",
            b'=' => "=",
            b'!' => "!",
            b'~' => "~",
            b'&' => "&",
            b'|' => "|",
            b'^' => "^",
            b'(' => "(",
            b')' => ")",
            b'{' => "{",
            b'}' => "}",
            b'[' => "[",
            b']' => "]",
            b';' => ";",
            b',' => ",",
            _ => return None,
        };
        return Some(s);
    }
    None
}

pub fn lex(src: &str) -> Result<Vec<Tok>, CErr> {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = Vec::new();
    let mut i = 0usize;
    let mut line = 1usize;

    while i < len {
        let b = bytes[i];

        // 1. ASCII whitespace
        if is_py_ascii_space(b) {
            while i < len && is_py_ascii_space(bytes[i]) {
                if bytes[i] == b'\n' {
                    line += 1;
                }
                i += 1;
            }
            continue;
        }

        // 2. Line comment //[^\n]*
        if b == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }

        // 3. Block comment /*.*?*/ (only matches if closed, same as Python regex)
        if b == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            if let Some(rel) = src[i + 2..].find("*/") {
                let end = i + 2 + rel + 2;
                for &cb in &bytes[i..end] {
                    if cb == b'\n' {
                        line += 1;
                    }
                }
                i = end;
                continue;
            }
            // If unclosed, falls through to operator '/' just like Python's regex.
        }

        // 4. Number literal: 0[xX][0-9a-fA-F]+ | [0-9]+
        if b.is_ascii_digit() {
            if b == b'0'
                && i + 2 < len
                && (bytes[i + 1] == b'x' || bytes[i + 1] == b'X')
                && bytes[i + 2].is_ascii_hexdigit()
            {
                let start = i + 2;
                let mut end = start;
                while end < len && bytes[end].is_ascii_hexdigit() {
                    end += 1;
                }
                let val = U256::parse_hex(&src[start..end])
                    .ok_or_else(|| CErr::new(format!("第 {line} 行：字面量 ≥ 2²⁵⁶")))?;
                out.push(Tok::Num(val));
                i = end;
                continue;
            }
            let start = i;
            let mut end = start;
            while end < len && bytes[end].is_ascii_digit() {
                end += 1;
            }
            let s = &src[start..end];
            if s.len() > 1 && bytes[start] == b'0' {
                return Err(CErr::new(format!(
                    "第 {line} 行：0 开头的十进制（八进制）不收：{s}"
                )));
            }
            let val = U256::parse_dec(s)
                .ok_or_else(|| CErr::new(format!("第 {line} 行：字面量 ≥ 2²⁵⁶")))?;
            out.push(Tok::Num(val));
            i = end;
            continue;
        }

        // 5. Identifier or keyword: [A-Za-z_][A-Za-z0-9_]*
        if is_id_start(b) {
            let start = i;
            let mut end = start + 1;
            while end < len && is_id_cont(bytes[end]) {
                end += 1;
            }
            let s = &src[start..end];
            let tok = match s {
                "int" => Tok::Kw(Kw::Int),
                "if" => Tok::Kw(Kw::If),
                "else" => Tok::Kw(Kw::Else),
                "while" => Tok::Kw(Kw::While),
                "for" => Tok::Kw(Kw::For),
                "return" => Tok::Kw(Kw::Return),
                "break" => Tok::Kw(Kw::Break),
                "continue" => Tok::Kw(Kw::Continue),
                "input" => Tok::Kw(Kw::Input),
                _ => Tok::Id(String::from(s)),
            };
            out.push(tok);
            i = end;
            continue;
        }

        // 6. Operator / punctuation
        if let Some(op) = match_op(&bytes[i..]) {
            if op == "++" || op == "--" {
                return Err(CErr::new(format!("第 {line} 行：++、-- 不收")));
            }
            out.push(Tok::Op(op));
            i += op.len();
            continue;
        }

        // 7. Unrecognized character (safe UTF-8 slicing via chars)
        let snippet: String = src[i..].chars().take(10).collect();
        return Err(CErr::new(format!("第 {line} 行认不出：{snippet:?}")));
    }

    out.push(Tok::Eof);
    Ok(out)
}
