#![forbid(unsafe_code)]

use alloc::boxed::Box;
use alloc::format;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;

use crate::ast::{BinOp, Expr, FnDef, Program, Stmt, TopItem, UnaryOp};
use crate::lex::{Kw, Tok};
use crate::u256::U256;
use crate::CErr;

/// Guard against adversarial deep nesting (e.g., 10,000 nested parens/braces)
/// so neither native nor wasm32 (1 MiB stack) can ever stack-overflow.
const MAX_PARSE_DEPTH: usize = 300;

pub struct Parser {
    t: Vec<Tok>,
    i: usize,
    depth: usize,
}

static EOF_TOK: Tok = Tok::Eof;

impl Parser {
    pub fn new(toks: Vec<Tok>) -> Self {
        Self {
            t: toks,
            i: 0,
            depth: 0,
        }
    }

    #[inline]
    fn enter(&mut self) -> Result<(), CErr> {
        self.depth += 1;
        if self.depth > MAX_PARSE_DEPTH {
            self.depth -= 1;
            return Err(CErr::new("语法嵌套过深（超过编译器上限）"));
        }
        Ok(())
    }

    #[inline]
    fn leave(&mut self) {
        self.depth = self.depth.saturating_sub(1);
    }

    #[inline]
    fn peek(&self) -> &Tok {
        self.t.get(self.i).unwrap_or(&EOF_TOK)
    }

    #[inline]
    fn next_tok(&mut self) -> Tok {
        if self.i < self.t.len() {
            let x = self.t[self.i].clone();
            self.i += 1;
            x
        } else {
            Tok::Eof
        }
    }

    #[inline]
    fn isop(&self, v: &str) -> bool {
        matches!(self.peek(), Tok::Op(s) if *s == v)
    }

    #[inline]
    fn iskw(&self, kw: Kw) -> bool {
        matches!(self.peek(), Tok::Kw(k) if *k == kw)
    }

    fn eat_op(&mut self, v: &str) -> Result<(), CErr> {
        let x = self.next_tok();
        if matches!(x, Tok::Op(s) if s == v) {
            Ok(())
        } else {
            Err(CErr::new(format!("要 {v}，见到 {}", x.display_val())))
        }
    }

    fn eat_kw(&mut self, kw: Kw) -> Result<(), CErr> {
        let x = self.next_tok();
        if matches!(x, Tok::Kw(k) if k == kw) {
            Ok(())
        } else {
            Err(CErr::new(format!(
                "要 {}，见到 {}",
                kw.as_str(),
                x.display_val()
            )))
        }
    }

    fn eat_id(&mut self) -> Result<String, CErr> {
        let x = self.next_tok();
        match x {
            Tok::Id(s) => Ok(s),
            other => Err(CErr::new(format!("要 id，见到 {}", other.display_val()))),
        }
    }

    fn eat_num(&mut self) -> Result<U256, CErr> {
        let x = self.next_tok();
        match x {
            Tok::Num(v) => Ok(v),
            other => Err(CErr::new(format!("要 num，见到 {}", other.display_val()))),
        }
    }

    pub fn program(&mut self) -> Result<Program, CErr> {
        let mut fns = Vec::new();
        let mut order = Vec::new();

        while !matches!(self.peek(), Tok::Eof) {
            self.eat_kw(Kw::Int)?;
            let name = self.eat_id()?;
            if self.isop("(") {
                self.eat_op("(")?;
                let mut params = Vec::new();
                while !self.isop(")") {
                    if !params.is_empty() {
                        self.eat_op(",")?;
                    }
                    self.eat_kw(Kw::Int)?;
                    params.push(self.eat_id()?);
                }
                self.eat_op(")")?;
                let body = self.block_stmts()?;
                let idx = fns.len();
                fns.push(FnDef { name, params, body });
                order.push(TopItem::Fn(idx));
            } else {
                match self.decl_rest(name)? {
                    Stmt::Arr(n, len) => order.push(TopItem::GlobalArr { name: n, len }),
                    Stmt::Var(n, init) => order.push(TopItem::GlobalVar { name: n, init }),
                    _ => return Err(CErr::new("编译器内部错：顶层声明类型异常")),
                }
            }
        }

        Ok(Program { fns, order })
    }

    fn decl_rest(&mut self, name: String) -> Result<Stmt, CErr> {
        if self.isop("[") {
            self.eat_op("[")?;
            let n = self.eat_num()?;
            self.eat_op("]")?;
            self.eat_op(";")?;
            let len = match n.to_u64_checked() {
                Some(v) if (1..=65_536).contains(&v) => v as u32,
                _ => {
                    return Err(CErr::new(format!(
                        "数组 {name}[{n:?}] 长度要在 1 到 65,536（MINC 判据第三节拒第 11 条）"
                    )))
                }
            };
            return Ok(Stmt::Arr(name, len));
        }
        let init = if self.isop("=") {
            self.eat_op("=")?;
            Some(self.expr()?)
        } else {
            None
        };
        self.eat_op(";")?;
        Ok(Stmt::Var(name, init))
    }

    fn block_stmts(&mut self) -> Result<Vec<Stmt>, CErr> {
        self.enter()?;
        let res = (|| {
            self.eat_op("{")?;
            let mut ss = Vec::new();
            while !self.isop("}") {
                if matches!(self.peek(), Tok::Eof) {
                    return Err(CErr::new("要 }，见到 None"));
                }
                ss.push(self.stmt(true)?);
            }
            self.eat_op("}")?;
            Ok(ss)
        })();
        self.leave();
        res
    }

    fn stmt(&mut self, decl_ok: bool) -> Result<Stmt, CErr> {
        self.enter()?;
        let res = self.stmt_inner(decl_ok);
        self.leave();
        res
    }

    fn stmt_inner(&mut self, decl_ok: bool) -> Result<Stmt, CErr> {
        match self.peek().clone() {
            Tok::Op("{") => Ok(Stmt::Block(self.block_stmts()?)),
            Tok::Op(";") => {
                self.next_tok();
                Ok(Stmt::Block(Vec::new()))
            }
            Tok::Kw(Kw::Int) => {
                if !decl_ok {
                    return Err(CErr::new(
                        "if / else / while / for 的身子不能直接是声明，要加 { }",
                    ));
                }
                self.next_tok();
                let name = self.eat_id()?;
                self.decl_rest(name)
            }
            Tok::Kw(Kw::If) => {
                self.next_tok();
                self.eat_op("(")?;
                let cond = self.expr()?;
                self.eat_op(")")?;
                let then_b = Box::new(self.stmt(false)?);
                let else_b = if self.iskw(Kw::Else) {
                    self.next_tok();
                    Some(Box::new(self.stmt(false)?))
                } else {
                    None
                };
                Ok(Stmt::If {
                    cond,
                    then_b,
                    else_b,
                })
            }
            Tok::Kw(Kw::While) => {
                self.next_tok();
                self.eat_op("(")?;
                let cond = self.expr()?;
                self.eat_op(")")?;
                let body = Box::new(self.stmt(false)?);
                Ok(Stmt::While {
                    cond,
                    body,
                    step: None,
                })
            }
            Tok::Kw(Kw::For) => {
                self.next_tok();
                self.eat_op("(")?;
                let init = if self.isop(";") {
                    None
                } else if self.iskw(Kw::Int) {
                    self.next_tok();
                    let name = self.eat_id()?;
                    Some(self.decl_rest(name)?)
                } else {
                    Some(self.simple()?)
                };
                if !matches!(init, Some(Stmt::Var(_, _))) {
                    self.eat_op(";")?;
                }
                let cond = if self.isop(";") {
                    Expr::Num(U256::ONE)
                } else {
                    self.expr()?
                };
                self.eat_op(";")?;
                let step = if self.isop(")") {
                    None
                } else {
                    Some(Box::new(self.simple()?))
                };
                self.eat_op(")")?;
                let body = Box::new(self.stmt(false)?);
                let wh = Stmt::While { cond, body, step };
                let ss = match init {
                    Some(s) => vec![s, wh],
                    None => vec![wh],
                };
                Ok(Stmt::Block(ss))
            }
            Tok::Kw(Kw::Return) => {
                self.next_tok();
                let e = self.expr()?;
                self.eat_op(";")?;
                Ok(Stmt::Return(e))
            }
            Tok::Kw(Kw::Break) => {
                self.next_tok();
                self.eat_op(";")?;
                Ok(Stmt::Break)
            }
            Tok::Kw(Kw::Continue) => {
                self.next_tok();
                self.eat_op(";")?;
                Ok(Stmt::Continue)
            }
            _ => {
                let s = self.simple()?;
                self.eat_op(";")?;
                Ok(s)
            }
        }
    }

    fn simple(&mut self) -> Result<Stmt, CErr> {
        let save = self.i;
        if let Tok::Id(name) = self.peek().clone() {
            self.next_tok();
            let idx = if self.isop("[") {
                self.eat_op("[")?;
                let ix = self.expr()?;
                self.eat_op("]")?;
                Some(ix)
            } else {
                None
            };
            if let Tok::Op(op) = self.peek().clone() {
                if op == "=" {
                    self.next_tok();
                    let rhs = self.expr()?;
                    return Ok(Stmt::Assign { name, idx, rhs });
                }
                if let Some(bin_op) = compound_assign_op(op) {
                    self.next_tok();
                    let rhs = self.expr()?;
                    return Ok(Stmt::CAssign {
                        name,
                        idx,
                        op: bin_op,
                        rhs,
                    });
                }
            }
        }
        self.i = save;
        Ok(Stmt::Expr(self.expr()?))
    }

    fn expr(&mut self) -> Result<Expr, CErr> {
        self.expr_prec(0)
    }

    fn expr_prec(&mut self, lvl: usize) -> Result<Expr, CErr> {
        if lvl == 10 {
            return self.unary();
        }
        let mut lhs = self.expr_prec(lvl + 1)?;
        let mut chain = 0usize;
        while let Some(op) = match_prec_op(lvl, self.peek()) {
            chain += 1;
            if self.depth + chain > MAX_PARSE_DEPTH {
                return Err(CErr::new("表达式嵌套过深（超过编译器上限）"));
            }
            self.next_tok();
            let rhs = self.expr_prec(lvl + 1)?;
            lhs = Expr::Binary(op, Box::new(lhs), Box::new(rhs));
        }
        Ok(lhs)
    }

    fn unary(&mut self) -> Result<Expr, CErr> {
        self.enter()?;
        let res = self.unary_inner();
        self.leave();
        res
    }

    fn unary_inner(&mut self) -> Result<Expr, CErr> {
        match self.peek() {
            Tok::Op("-") => {
                self.next_tok();
                Ok(Expr::Unary(UnaryOp::Neg, Box::new(self.unary()?)))
            }
            Tok::Op("!") => {
                self.next_tok();
                Ok(Expr::Unary(UnaryOp::Not, Box::new(self.unary()?)))
            }
            Tok::Op("~") => {
                self.next_tok();
                Ok(Expr::Unary(UnaryOp::BitNot, Box::new(self.unary()?)))
            }
            Tok::Op("+") => {
                self.next_tok();
                self.unary()
            }
            _ => {
                let x = self.next_tok();
                let x = match x {
                    Tok::Kw(Kw::Input) => Tok::Id(String::from("input")),
                    Tok::Kw(k) => {
                        return Err(CErr::new(format!(
                            "表达式里见到关键字 {:?}",
                            k.as_str()
                        )))
                    }
                    other => other,
                };
                match x {
                    Tok::Num(v) => Ok(Expr::Num(v)),
                    Tok::Op("(") => {
                        let e = self.expr()?;
                        self.eat_op(")")?;
                        Ok(e)
                    }
                    Tok::Id(name) => {
                        if self.isop("(") {
                            self.eat_op("(")?;
                            let mut args = Vec::new();
                            while !self.isop(")") {
                                if matches!(self.peek(), Tok::Eof) {
                                    return Err(CErr::new("要 )，见到 None"));
                                }
                                if !args.is_empty() {
                                    self.eat_op(",")?;
                                }
                                args.push(self.expr()?);
                            }
                            self.eat_op(")")?;
                            Ok(Expr::Call(name, args))
                        } else if self.isop("[") {
                            self.eat_op("[")?;
                            let idx = self.expr()?;
                            self.eat_op("]")?;
                            Ok(Expr::Idx(name, Box::new(idx)))
                        } else {
                            Ok(Expr::Id(name))
                        }
                    }
                    other => Err(CErr::new(format!(
                        "表达式里见到 {}",
                        other.display_val()
                    ))),
                }
            }
        }
    }
}

fn compound_assign_op(op: &str) -> Option<BinOp> {
    match op {
        "+=" => Some(BinOp::Add),
        "-=" => Some(BinOp::Sub),
        "*=" => Some(BinOp::Mul),
        "/=" => Some(BinOp::Div),
        "%=" => Some(BinOp::Mod),
        "&=" => Some(BinOp::BitAnd),
        "|=" => Some(BinOp::BitOr),
        "^=" => Some(BinOp::BitXor),
        "<<=" => Some(BinOp::Shl),
        ">>=" => Some(BinOp::Shr),
        _ => None,
    }
}

fn match_prec_op(lvl: usize, tok: &Tok) -> Option<BinOp> {
    let Tok::Op(s) = tok else {
        return None;
    };
    match (lvl, *s) {
        (0, "||") => Some(BinOp::LogOr),
        (1, "&&") => Some(BinOp::LogAnd),
        (2, "|") => Some(BinOp::BitOr),
        (3, "^") => Some(BinOp::BitXor),
        (4, "&") => Some(BinOp::BitAnd),
        (5, "==") => Some(BinOp::Eq),
        (5, "!=") => Some(BinOp::Ne),
        (6, "<") => Some(BinOp::Lt),
        (6, ">") => Some(BinOp::Gt),
        (6, "<=") => Some(BinOp::Le),
        (6, ">=") => Some(BinOp::Ge),
        (7, "<<") => Some(BinOp::Shl),
        (7, ">>") => Some(BinOp::Shr),
        (8, "+") => Some(BinOp::Add),
        (8, "-") => Some(BinOp::Sub),
        (9, "*") => Some(BinOp::Mul),
        (9, "/") => Some(BinOp::Div),
        (9, "%") => Some(BinOp::Mod),
        _ => None,
    }
}
