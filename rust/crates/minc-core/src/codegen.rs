#![forbid(unsafe_code)]

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use crate::ast::{BinOp, Expr, FnDef, Program, Stmt, TopItem, UnaryOp};
use crate::u256::U256;
use crate::CErr;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Op {
    Add,
    Mul,
    Sub,
    SDiv,
    SMod,
    SLt,
    SGt,
    Eq,
    IsZero,
    And,
    Or,
    Xor,
    Not,
    Shl,
    Sar,
    CallDataLoad,
    Pop,
    MLoad,
    MStore,
    Jump,
    JumpI,
    JumpDest,
    Return,
    Dup(u8),  // 1..=16
    Swap(u8), // 1..=16
}

impl Op {
    fn byte(self) -> u8 {
        match self {
            Op::Add => 0x01,
            Op::Mul => 0x02,
            Op::Sub => 0x03,
            Op::SDiv => 0x05,
            Op::SMod => 0x07,
            Op::SLt => 0x12,
            Op::SGt => 0x13,
            Op::Eq => 0x14,
            Op::IsZero => 0x15,
            Op::And => 0x16,
            Op::Or => 0x17,
            Op::Xor => 0x18,
            Op::Not => 0x19,
            Op::Shl => 0x1b,
            Op::Sar => 0x1d,
            Op::CallDataLoad => 0x35,
            Op::Pop => 0x50,
            Op::MLoad => 0x51,
            Op::MStore => 0x52,
            Op::Jump => 0x56,
            Op::JumpI => 0x57,
            Op::JumpDest => 0x5b,
            Op::Return => 0xf3,
            Op::Dup(k) => 0x7f + k,
            Op::Swap(k) => 0x8f + k,
        }
    }

    /// (popped, pushed) stack delta
    fn delta(self) -> (i64, i64) {
        match self {
            Op::Dup(_) => (0, 1),
            Op::Swap(_) => (0, 0),
            Op::Add
            | Op::Mul
            | Op::Sub
            | Op::SDiv
            | Op::SMod
            | Op::SLt
            | Op::SGt
            | Op::Eq
            | Op::And
            | Op::Or
            | Op::Xor
            | Op::Shl
            | Op::Sar => (2, 1),
            Op::IsZero | Op::Not | Op::CallDataLoad | Op::MLoad => (1, 1),
            Op::Pop | Op::Jump => (1, 0),
            Op::MStore | Op::JumpI | Op::Return => (2, 0),
            Op::JumpDest => (0, 0),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Item {
    Op(Op),
    Push(U256),
    Label(String),
    PushLabel(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum VarKind {
    Var(u64),
    Arr(u64),
    SVar(i64),
}

struct LoopCtx {
    cont_lab: String,
    end_lab: String,
    used_cont: bool,
    depth: i64,
}

enum GenErr {
    StackFar,
    Compile(CErr),
}

impl From<CErr> for GenErr {
    fn from(e: CErr) -> Self {
        GenErr::Compile(e)
    }
}

struct Gen {
    items: Vec<Item>,
    n: u64,
    slot: u64,
    loops: Vec<LoopCtx>,
    d: Option<i64>,
    ld: BTreeMap<String, i64>,
    stack_mode: bool,
    maxd: i64,
    calls: Vec<(String, i64)>,
    fvis: BTreeSet<String>,
}

impl Gen {
    fn new() -> Self {
        Self {
            items: Vec::new(),
            n: 0,
            slot: 0,
            loops: Vec::new(),
            d: Some(0),
            ld: BTreeMap::new(),
            stack_mode: false,
            maxd: 0,
            calls: Vec::new(),
            fvis: BTreeSet::new(),
        }
    }

    fn lab(&mut self, tag: &str) -> String {
        self.n += 1;
        format!("{tag}{}", self.n)
    }

    fn emit_item(&mut self, item: Item) -> Result<(), GenErr> {
        let prev_push_lab = match self.items.last() {
            Some(Item::PushLabel(s)) => Some(s.clone()),
            _ => None,
        };
        self.items.push(item.clone());
        if let Some(cur_d) = self.d {
            if cur_d > self.maxd {
                self.maxd = cur_d;
            }
        }
        match item {
            Item::Op(op) => {
                if let Some(cur_d) = self.d {
                    let (p, q) = op.delta();
                    self.d = Some(cur_d + q - p);
                    if matches!(op, Op::Jump | Op::JumpI) {
                        if let Some(lab) = prev_push_lab {
                            if !lab.starts_with("fn_") {
                                self.mark(&lab)?;
                            }
                        }
                        if op == Op::Jump {
                            self.d = None;
                        }
                    }
                }
            }
            Item::Push(_) | Item::PushLabel(_) => {
                if let Some(cur_d) = self.d {
                    self.d = Some(cur_d + 1);
                }
            }
            Item::Label(lab) => {
                if !lab.starts_with("fn_") {
                    if let Some(&expected) = self.ld.get(&lab) {
                        if let Some(cur_d) = self.d {
                            if cur_d != expected {
                                return Err(CErr::new(format!(
                                    "编译器内部错：落点 {lab} 两条路栈深不一样"
                                ))
                                .into());
                            }
                        }
                        self.d = Some(expected);
                    } else if let Some(cur_d) = self.d {
                        self.ld.insert(lab, cur_d);
                    } else {
                        return Err(CErr::new(format!(
                            "编译器内部错：落点 {lab} 不知道栈深"
                        ))
                        .into());
                    }
                }
            }
        }
        Ok(())
    }

    #[inline]
    fn emit_op(&mut self, op: Op) -> Result<(), GenErr> {
        self.emit_item(Item::Op(op))
    }

    #[inline]
    fn emit_u64(&mut self, v: u64) -> Result<(), GenErr> {
        self.emit_item(Item::Push(U256::from_u64(v)))
    }

    #[inline]
    fn emit_u256(&mut self, v: U256) -> Result<(), GenErr> {
        self.emit_item(Item::Push(v))
    }

    #[inline]
    fn emit_plab(&mut self, name: String) -> Result<(), GenErr> {
        self.emit_item(Item::PushLabel(name))
    }

    #[inline]
    fn emit_lab(&mut self, name: String) -> Result<(), GenErr> {
        self.emit_item(Item::Label(name))
    }

    fn mark(&mut self, lab: &str) -> Result<(), GenErr> {
        let cur_d = self
            .d
            .ok_or_else(|| CErr::new(format!("编译器内部错：跳到 {lab} 时栈深未知")))?;
        if let Some(&prev) = self.ld.get(lab) {
            if prev != cur_d {
                return Err(
                    CErr::new(format!("编译器内部错：跳到 {lab} 的栈深不一样")).into(),
                );
            }
        }
        self.ld.insert(String::from(lab), cur_d);
        Ok(())
    }

    fn cur_d(&self) -> Result<i64, GenErr> {
        self.d
            .ok_or_else(|| CErr::new("编译器内部错：当前栈深未知").into())
    }

    fn dup(&mut self, pos: i64) -> Result<(), GenErr> {
        let k = self.cur_d()? - pos + 1;
        if k > 16 {
            return Err(GenErr::StackFar);
        }
        if k < 1 {
            return Err(CErr::new("编译器内部错：DUP 索引无效").into());
        }
        self.emit_op(Op::Dup(k as u8))
    }

    fn put(&mut self, pos: i64) -> Result<(), GenErr> {
        let k = self.cur_d()? - pos;
        if k > 16 {
            return Err(GenErr::StackFar);
        }
        if k <= 0 {
            return Err(CErr::new("编译器内部错：写到栈顶自己").into());
        }
        self.emit_op(Op::Swap(k as u8))?;
        self.emit_op(Op::Pop)
    }

    fn drop_n(&mut self, n: i64) -> Result<(), GenErr> {
        if n < 0 {
            return Err(CErr::new("编译器内部错：弹栈数为负").into());
        }
        for _ in 0..n {
            self.emit_op(Op::Pop)?;
        }
        Ok(())
    }

    fn alloc(&mut self, words: u64) -> Result<u64, GenErr> {
        let a = self.slot;
        let bytes = words
            .checked_mul(32)
            .ok_or_else(|| CErr::new("内存槽地址溢出"))?;
        self.slot = self
            .slot
            .checked_add(bytes)
            .ok_or_else(|| CErr::new("内存槽地址溢出"))?;
        Ok(a)
    }

    fn emit_bin_ops(&mut self, op: BinOp) -> Result<(), GenErr> {
        match op {
            BinOp::Add => self.emit_op(Op::Add),
            BinOp::Sub => {
                self.emit_op(Op::Swap(1))?;
                self.emit_op(Op::Sub)
            }
            BinOp::Mul => self.emit_op(Op::Mul),
            BinOp::Div => {
                self.emit_op(Op::Swap(1))?;
                self.emit_op(Op::SDiv)
            }
            BinOp::Mod => {
                self.emit_op(Op::Swap(1))?;
                self.emit_op(Op::SMod)
            }
            BinOp::BitAnd => self.emit_op(Op::And),
            BinOp::BitOr => self.emit_op(Op::Or),
            BinOp::BitXor => self.emit_op(Op::Xor),
            BinOp::Shl => self.emit_op(Op::Shl),
            BinOp::Shr => self.emit_op(Op::Sar),
            BinOp::Eq => self.emit_op(Op::Eq),
            BinOp::Ne => {
                self.emit_op(Op::Eq)?;
                self.emit_op(Op::IsZero)
            }
            BinOp::Lt => self.emit_op(Op::SGt),
            BinOp::Gt => self.emit_op(Op::SLt),
            BinOp::Le => {
                self.emit_op(Op::SLt)?;
                self.emit_op(Op::IsZero)
            }
            BinOp::Ge => {
                self.emit_op(Op::SGt)?;
                self.emit_op(Op::IsZero)
            }
            BinOp::LogAnd | BinOp::LogOr => {
                Err(CErr::new("编译器内部错：短路运算不走 BIN").into())
            }
        }
    }

    fn build(mut self) -> Result<Vec<u8>, CErr> {
        // Peephole: remove `ISZERO ISZERO` immediately preceding `PUSH <label> JUMPI`.
        let mut opt: Vec<Item> = Vec::with_capacity(self.items.len());
        for x in self.items.drain(..) {
            opt.push(x);
            let n = opt.len();
            if n >= 4
                && opt[n - 1] == Item::Op(Op::JumpI)
                && matches!(opt[n - 2], Item::PushLabel(_))
                && opt[n - 3] == Item::Op(Op::IsZero)
                && opt[n - 4] == Item::Op(Op::IsZero)
            {
                let jmp = opt.pop();
                let plab = opt.pop();
                opt.pop();
                opt.pop();
                if let Some(p) = plab {
                    opt.push(p);
                }
                if let Some(j) = jmp {
                    opt.push(j);
                }
            }
        }

        // Pass 1: compute label PCs and total bytecode size.
        let mut labels: BTreeMap<String, usize> = BTreeMap::new();
        let mut pc: usize = 0;
        for it in &opt {
            match it {
                Item::Op(_) => pc += 1,
                Item::Push(v) => pc += 1 + v.minimal_be_len(),
                Item::Label(name) => {
                    labels.insert(name.clone(), pc);
                    pc += 1;
                }
                Item::PushLabel(_) => pc += 3,
            }
        }
        if pc >= (1 << 16) {
            return Err(CErr::new("字节码超过 64 KiB（PUSH2 标号放不下）"));
        }

        // Pass 2: emit bytes.
        let mut out = Vec::with_capacity(pc);
        for it in &opt {
            match it {
                Item::Op(op) => out.push(op.byte()),
                Item::Push(v) => {
                    let (buf, start) = v.minimal_be_bytes();
                    let k = 32 - start;
                    out.push(0x5f + (k as u8));
                    out.extend_from_slice(&buf[start..32]);
                }
                Item::Label(_) => out.push(Op::JumpDest.byte()),
                Item::PushLabel(name) => {
                    let addr = *labels
                        .get(name)
                        .ok_or_else(|| CErr::new(format!("编译器内部错：找不到标号 {name}")))?;
                    out.push(0x61);
                    out.push(((addr >> 8) & 0xff) as u8);
                    out.push((addr & 0xff) as u8);
                }
            }
        }
        Ok(out)
    }
}

struct Scope {
    vars: BTreeMap<String, VarKind>,
    here: BTreeSet<String>,
}

impl Scope {
    fn child(&self) -> Self {
        Self {
            vars: self.vars.clone(),
            here: BTreeSet::new(),
        }
    }

    fn declare_here(&mut self, name: &str) -> Result<(), CErr> {
        if self.here.contains(name) {
            return Err(CErr::new(format!("同一层重复声明 {name}")));
        }
        self.here.insert(String::from(name));
        Ok(())
    }

    fn lookup(&self, name: &str) -> Result<VarKind, CErr> {
        self.vars
            .get(name)
            .copied()
            .ok_or_else(|| CErr::new(format!("没声明的变量 {name}")))
    }
}

fn const_only(e: &Expr, name: &str) -> Result<(), CErr> {
    match e {
        Expr::Num(_) => Ok(()),
        Expr::Id(_) | Expr::Idx(_, _) | Expr::Call(_, _) => {
            Err(CErr::new(format!("全局 {name} 的初值要是常数表达式")))
        }
        Expr::Unary(_, inner) => const_only(inner, name),
        Expr::Binary(_, a, b) => {
            const_only(a, name)?;
            const_only(b, name)
        }
    }
}

fn names_in_expr(e: &Expr, target: &str) -> bool {
    match e {
        Expr::Num(_) => false,
        Expr::Id(n) => n == target,
        Expr::Idx(n, ix) => n == target || names_in_expr(ix, target),
        Expr::Call(n, args) => n == target || args.iter().any(|a| names_in_expr(a, target)),
        Expr::Unary(_, inner) => names_in_expr(inner, target),
        Expr::Binary(_, a, b) => names_in_expr(a, target) || names_in_expr(b, target),
    }
}

fn collect_calls_expr(e: &Expr, acc: &mut BTreeSet<String>) {
    match e {
        Expr::Num(_) | Expr::Id(_) => {}
        Expr::Idx(_, ix) => collect_calls_expr(ix, acc),
        Expr::Call(n, args) => {
            if n != "input" {
                acc.insert(n.clone());
            }
            for a in args {
                collect_calls_expr(a, acc);
            }
        }
        Expr::Unary(_, inner) => collect_calls_expr(inner, acc),
        Expr::Binary(_, a, b) => {
            collect_calls_expr(a, acc);
            collect_calls_expr(b, acc);
        }
    }
}

fn collect_calls_stmt(s: &Stmt, acc: &mut BTreeSet<String>) {
    match s {
        Stmt::Block(ss) => {
            for x in ss {
                collect_calls_stmt(x, acc);
            }
        }
        Stmt::Var(_, Some(e)) | Stmt::Expr(e) | Stmt::Return(e) => collect_calls_expr(e, acc),
        Stmt::Var(_, None) | Stmt::Arr(_, _) | Stmt::Break | Stmt::Continue => {}
        Stmt::Assign { idx, rhs, .. } | Stmt::CAssign { idx, rhs, .. } => {
            if let Some(ix) = idx {
                collect_calls_expr(ix, acc);
            }
            collect_calls_expr(rhs, acc);
        }
        Stmt::If {
            cond,
            then_b,
            else_b,
        } => {
            collect_calls_expr(cond, acc);
            collect_calls_stmt(then_b, acc);
            if let Some(eb) = else_b {
                collect_calls_stmt(eb, acc);
            }
        }
        Stmt::While { cond, body, step } => {
            collect_calls_expr(cond, acc);
            collect_calls_stmt(body, acc);
            if let Some(st) = step {
                collect_calls_stmt(st, acc);
            }
        }
    }
}

fn ret_top(g: &mut Gen) -> Result<(), GenErr> {
    let l_cnt = g.cur_d()? - 2;
    if l_cnt > 16 {
        return Err(GenErr::StackFar);
    }
    if l_cnt < 0 {
        return Err(CErr::new("编译器内部错：return 时栈深不足").into());
    }
    if l_cnt > 0 {
        g.emit_op(Op::Swap(l_cnt as u8))?;
        g.drop_n(l_cnt)?;
    }
    g.emit_op(Op::Swap(1))?;
    g.emit_op(Op::Jump)
}

fn emit_expr(
    g: &mut Gen,
    e: &Expr,
    scope: &Scope,
    fn_map: &BTreeMap<&str, &FnDef>,
    fslots: &BTreeMap<&str, BTreeMap<&str, u64>>,
) -> Result<(), GenErr> {
    match e {
        Expr::Num(v) => g.emit_u256(*v),
        Expr::Id(name) => match scope.lookup(name)? {
            VarKind::SVar(pos) => g.dup(pos),
            VarKind::Var(addr) => {
                g.emit_u64(addr)?;
                g.emit_op(Op::MLoad)
            }
            VarKind::Arr(_) => Err(CErr::new(format!("{name} 是数组，要带下标")).into()),
        },
        Expr::Idx(name, idx_e) => match scope.lookup(name)? {
            VarKind::Arr(addr) => {
                emit_expr(g, idx_e, scope, fn_map, fslots)?;
                g.emit_u64(5)?;
                g.emit_op(Op::Shl)?;
                g.emit_u64(addr)?;
                g.emit_op(Op::Add)?;
                g.emit_op(Op::MLoad)
            }
            _ => Err(CErr::new(format!("{name} 不是数组")).into()),
        },
        Expr::Call(name, args) => {
            if name == "input" {
                if args.len() != 1 {
                    return Err(CErr::new("input(k) 只要一个参数").into());
                }
                emit_expr(g, &args[0], scope, fn_map, fslots)?;
                g.emit_u64(5)?;
                g.emit_op(Op::Shl)?;
                g.emit_op(Op::CallDataLoad)?;
                return Ok(());
            }
            if !g.fvis.contains(name.as_str()) {
                return Err(CErr::new(format!(
                    "调的函数 {name} 没有，或者写在后面（要先定义后调用）"
                ))
                .into());
            }
            if scope.vars.contains_key(name.as_str()) {
                return Err(CErr::new(format!(
                    "{name} 被同名变量遮住了，不能当函数调（MINC 判据第三节收 shadow）"
                ))
                .into());
            }
            let f = fn_map
                .get(name.as_str())
                .ok_or_else(|| CErr::new(format!("没有函数 {name}")))?;
            if args.len() != f.params.len() {
                return Err(CErr::new(format!("{name} 要 {} 个参数", f.params.len())).into());
            }
            for a in args {
                emit_expr(g, a, scope, fn_map, fslots)?;
            }
            let pslots = fslots
                .get(name.as_str())
                .ok_or_else(|| CErr::new("编译器内部错：缺少参数槽"))?;
            for p in f.params.iter().rev() {
                let addr = *pslots
                    .get(p.as_str())
                    .ok_or_else(|| CErr::new("编译器内部错：缺少参数地址"))?;
                g.emit_u64(addr)?;
                g.emit_op(Op::MStore)?;
            }
            let d0 = g.cur_d()?;
            g.calls.push((name.clone(), d0));
            let r = g.lab("ret");
            g.emit_plab(r.clone())?;
            g.emit_plab(format!("fn_{name}"))?;
            g.emit_op(Op::Jump)?;
            g.d = Some(d0 + 1);
            g.emit_lab(r)
        }
        Expr::Unary(op, inner) => {
            emit_expr(g, inner, scope, fn_map, fslots)?;
            match op {
                UnaryOp::Neg => {
                    g.emit_u64(0)?;
                    g.emit_op(Op::Sub)
                }
                UnaryOp::Not => g.emit_op(Op::IsZero),
                UnaryOp::BitNot => g.emit_op(Op::Not),
            }
        }
        Expr::Binary(BinOp::LogAnd | BinOp::LogOr, a, b) => {
            let is_and = matches!(e, Expr::Binary(BinOp::LogAnd, _, _));
            let end = g.lab("sc");
            emit_expr(g, a, scope, fn_map, fslots)?;
            g.emit_op(Op::IsZero)?;
            g.emit_op(Op::IsZero)?;
            g.emit_op(Op::Dup(1))?;
            if is_and {
                g.emit_op(Op::IsZero)?;
            }
            g.emit_plab(end.clone())?;
            g.emit_op(Op::JumpI)?;
            g.emit_op(Op::Pop)?;
            emit_expr(g, b, scope, fn_map, fslots)?;
            g.emit_op(Op::IsZero)?;
            g.emit_op(Op::IsZero)?;
            g.emit_lab(end)
        }
        Expr::Binary(op, a, b) => {
            emit_expr(g, a, scope, fn_map, fslots)?;
            emit_expr(g, b, scope, fn_map, fslots)?;
            g.emit_bin_ops(*op)
        }
    }
}

fn emit_stmt(
    g: &mut Gen,
    s: &Stmt,
    scope: &mut Scope,
    fn_map: &BTreeMap<&str, &FnDef>,
    fslots: &BTreeMap<&str, BTreeMap<&str, u64>>,
) -> Result<(), GenErr> {
    match s {
        Stmt::Block(ss) => {
            let mut inner = scope.child();
            let d0 = g.cur_d()?;
            for x in ss {
                emit_stmt(g, x, &mut inner, fn_map, fslots)?;
            }
            let d1 = g.cur_d()?;
            g.drop_n(d1 - d0)
        }
        Stmt::Var(name, init) => {
            scope.declare_here(name)?;
            if g.stack_mode {
                let pos = g.cur_d()? + 1;
                scope.vars.insert(name.clone(), VarKind::SVar(pos));
                match init {
                    None => g.emit_u64(0)?,
                    Some(e) if names_in_expr(e, name) => {
                        g.emit_u64(0)?;
                        emit_expr(g, e, scope, fn_map, fslots)?;
                        g.put(pos)?;
                    }
                    Some(e) => {
                        emit_expr(g, e, scope, fn_map, fslots)?;
                    }
                }
                if g.cur_d()? != pos {
                    return Err(CErr::new("编译器内部错：声明以后栈深不对").into());
                }
                return Ok(());
            }
            let a = g.alloc(1)?;
            scope.vars.insert(name.clone(), VarKind::Var(a));
            if let Some(e) = init {
                emit_expr(g, e, scope, fn_map, fslots)?;
                g.emit_u64(a)?;
                g.emit_op(Op::MStore)
            } else {
                g.emit_u64(0)?;
                g.emit_u64(a)?;
                g.emit_op(Op::MStore)
            }
        }
        Stmt::Arr(name, len) => {
            scope.declare_here(name)?;
            let a = g.alloc(*len as u64)?;
            scope.vars.insert(name.clone(), VarKind::Arr(a));
            Ok(())
        }
        Stmt::Assign { name, idx, rhs } => {
            emit_expr(g, rhs, scope, fn_map, fslots)?;
            let vk = scope.lookup(name)?;
            match idx {
                None => match vk {
                    VarKind::SVar(pos) => g.put(pos),
                    VarKind::Var(a) => {
                        g.emit_u64(a)?;
                        g.emit_op(Op::MStore)
                    }
                    VarKind::Arr(_) => Err(CErr::new(format!("{name} 是数组")).into()),
                },
                Some(ix) => match vk {
                    VarKind::Arr(a) => {
                        emit_expr(g, ix, scope, fn_map, fslots)?;
                        g.emit_u64(5)?;
                        g.emit_op(Op::Shl)?;
                        g.emit_u64(a)?;
                        g.emit_op(Op::Add)?;
                        g.emit_op(Op::MStore)
                    }
                    _ => Err(CErr::new(format!("{name} 不是数组")).into()),
                },
            }
        }
        Stmt::CAssign { name, idx, op, rhs } => {
            let vk = scope.lookup(name)?;
            match idx {
                None => match vk {
                    VarKind::SVar(pos) => {
                        if pos == g.cur_d()? {
                            emit_expr(g, rhs, scope, fn_map, fslots)?;
                            g.emit_bin_ops(*op)
                        } else {
                            g.dup(pos)?;
                            emit_expr(g, rhs, scope, fn_map, fslots)?;
                            g.emit_bin_ops(*op)?;
                            g.put(pos)
                        }
                    }
                    VarKind::Var(a) => {
                        g.emit_u64(a)?;
                        g.emit_op(Op::MLoad)?;
                        emit_expr(g, rhs, scope, fn_map, fslots)?;
                        g.emit_bin_ops(*op)?;
                        g.emit_u64(a)?;
                        g.emit_op(Op::MStore)
                    }
                    VarKind::Arr(_) => Err(CErr::new(format!("{name} 是数组")).into()),
                },
                Some(ix) => match vk {
                    VarKind::Arr(a) => {
                        emit_expr(g, ix, scope, fn_map, fslots)?;
                        g.emit_u64(5)?;
                        g.emit_op(Op::Shl)?;
                        g.emit_u64(a)?;
                        g.emit_op(Op::Add)?;
                        g.emit_op(Op::Dup(1))?;
                        g.emit_op(Op::MLoad)?;
                        emit_expr(g, rhs, scope, fn_map, fslots)?;
                        g.emit_bin_ops(*op)?;
                        g.emit_op(Op::Swap(1))?;
                        g.emit_op(Op::MStore)
                    }
                    _ => Err(CErr::new(format!("{name} 不是数组")).into()),
                },
            }
        }
        Stmt::Expr(e) => {
            emit_expr(g, e, scope, fn_map, fslots)?;
            g.emit_op(Op::Pop)
        }
        Stmt::If {
            cond,
            then_b,
            else_b,
        } => {
            let el = g.lab("else");
            let end = g.lab("fi");
            emit_expr(g, cond, scope, fn_map, fslots)?;
            g.emit_op(Op::IsZero)?;
            g.emit_plab(el.clone())?;
            g.emit_op(Op::JumpI)?;
            emit_stmt(g, then_b, scope, fn_map, fslots)?;
            g.emit_plab(end.clone())?;
            g.emit_op(Op::Jump)?;
            g.emit_lab(el)?;
            if let Some(eb) = else_b {
                emit_stmt(g, eb, scope, fn_map, fslots)?;
            }
            g.emit_lab(end)
        }
        Stmt::While { cond, body, step } => {
            let top = g.lab("wh");
            let cont = g.lab("cont");
            let end = g.lab("od");
            emit_expr(g, cond, scope, fn_map, fslots)?;
            g.emit_op(Op::IsZero)?;
            g.emit_plab(end.clone())?;
            g.emit_op(Op::JumpI)?;
            g.emit_lab(top.clone())?;
            let lp_depth = g.cur_d()?;
            g.loops.push(LoopCtx {
                cont_lab: cont.clone(),
                end_lab: end.clone(),
                used_cont: false,
                depth: lp_depth,
            });
            emit_stmt(g, body, scope, fn_map, fslots)?;
            let lp = g
                .loops
                .pop()
                .ok_or_else(|| CErr::new("编译器内部错：循环栈为空"))?;
            if lp.used_cont {
                g.emit_lab(cont)?;
            }
            if let Some(st) = step {
                emit_stmt(g, st, scope, fn_map, fslots)?;
            }
            emit_expr(g, cond, scope, fn_map, fslots)?;
            g.emit_plab(top)?;
            g.emit_op(Op::JumpI)?;
            g.emit_lab(end)
        }
        Stmt::Break => {
            let (end_lab, lp_depth) = match g.loops.last() {
                Some(lp) => (lp.end_lab.clone(), lp.depth),
                None => return Err(CErr::new("break 不在循环里").into()),
            };
            let d0 = g.cur_d()?;
            g.drop_n(d0 - lp_depth)?;
            g.emit_plab(end_lab)?;
            g.emit_op(Op::Jump)?;
            g.d = Some(d0);
            Ok(())
        }
        Stmt::Continue => {
            let (cont_lab, lp_depth) = match g.loops.last_mut() {
                Some(lp) => {
                    lp.used_cont = true;
                    (lp.cont_lab.clone(), lp.depth)
                }
                None => return Err(CErr::new("continue 不在循环里").into()),
            };
            let d0 = g.cur_d()?;
            g.drop_n(d0 - lp_depth)?;
            g.emit_plab(cont_lab)?;
            g.emit_op(Op::Jump)?;
            g.d = Some(d0);
            Ok(())
        }
        Stmt::Return(e) => {
            let d0 = g.cur_d()?;
            emit_expr(g, e, scope, fn_map, fslots)?;
            ret_top(g)?;
            g.d = Some(d0);
            Ok(())
        }
    }
}

pub fn compile_program(prog: &Program, allow_stack: bool) -> Result<Vec<u8>, CErr> {
    // 1. Top-level duplicate name & parameter duplicate name checks.
    let mut seen: BTreeSet<&str> = BTreeSet::new();
    for it in &prog.order {
        match it {
            TopItem::Fn(idx) => {
                let f = &prog.fns[*idx];
                if !seen.insert(f.name.as_str()) {
                    return Err(CErr::new(format!("顶层重名：{}", f.name)));
                }
                let mut pseen: BTreeSet<&str> = BTreeSet::new();
                for p in &f.params {
                    if !pseen.insert(p.as_str()) {
                        return Err(CErr::new(format!("{} 的参数重名", f.name)));
                    }
                }
            }
            TopItem::GlobalVar { name, .. } | TopItem::GlobalArr { name, .. } => {
                if !seen.insert(name.as_str()) {
                    return Err(CErr::new(format!("顶层重名：{name}")));
                }
            }
        }
    }

    // 2. Function map & main check.
    let mut fn_map: BTreeMap<&str, &FnDef> = BTreeMap::new();
    for f in &prog.fns {
        fn_map.insert(f.name.as_str(), f);
    }
    match fn_map.get("main") {
        Some(f) if f.params.is_empty() => {}
        _ => return Err(CErr::new("要有 int main()（不带参数）")),
    }

    // 3. Call graph & three-color DFS recursion check.
    let mut graph: BTreeMap<&str, BTreeSet<String>> = BTreeMap::new();
    for f in &prog.fns {
        let mut acc = BTreeSet::new();
        for s in &f.body {
            collect_calls_stmt(s, &mut acc);
        }
        graph.insert(f.name.as_str(), acc);
    }
    let mut color: BTreeMap<&str, u8> = BTreeMap::new();
    let mut path: Vec<&str> = Vec::new();
    for f in &prog.fns {
        let n = f.name.as_str();
        if color.get(n).copied().unwrap_or(0) == 0 {
            dfs_check(n, &fn_map, &graph, &mut color, &mut path)?;
        }
    }

    // 4. Emit code (retry with allow_stack=false if B > 900).
    let mut use_stack = allow_stack;
    loop {
        match codegen_pass(prog, &fn_map, use_stack)? {
            PassOut::Ok(bytes) => return Ok(bytes),
            PassOut::RetryMemory => {
                use_stack = false;
            }
        }
    }
}

fn dfs_check<'a>(
    start: &'a str,
    fn_map: &BTreeMap<&'a str, &'a FnDef>,
    graph: &BTreeMap<&'a str, BTreeSet<String>>,
    color: &mut BTreeMap<&'a str, u8>,
    path: &mut Vec<&'a str>,
) -> Result<(), CErr> {
    // Iterative 3-color DFS so arbitrarily long call chains (e.g., 10,000 functions) never overflow the stack.
    let mut stack: Vec<(&'a str, Vec<&'a str>, usize)> = Vec::new();
    let init_callees: Vec<&'a str> = match graph.get(start) {
        Some(cs) => {
            let mut v = Vec::with_capacity(cs.len());
            for c in cs {
                let Some(&fdef) = fn_map.get(c.as_str()) else {
                    return Err(CErr::new(format!("没有函数 {c}")));
                };
                v.push(fdef.name.as_str());
            }
            v
        }
        None => Vec::new(),
    };
    color.insert(start, 1);
    path.push(start);
    stack.push((start, init_callees, 0));

    while let Some((node, callees, idx)) = stack.last_mut() {
        if *idx < callees.len() {
            let cname = callees[*idx];
            *idx += 1;
            let col = color.get(cname).copied().unwrap_or(0);
            if col == 1 {
                let mut chain = String::new();
                for p in path.iter() {
                    chain.push_str(p);
                    chain.push_str(" → ");
                }
                chain.push_str(cname);
                return Err(CErr::new(format!("不许递归：{chain}")));
            }
            if col == 0 {
                let next_callees: Vec<&'a str> = match graph.get(cname) {
                    Some(cs) => {
                        let mut v = Vec::with_capacity(cs.len());
                        for c in cs {
                            let Some(&fdef) = fn_map.get(c.as_str()) else {
                                return Err(CErr::new(format!("没有函数 {c}")));
                            };
                            v.push(fdef.name.as_str());
                        }
                        v
                    }
                    None => Vec::new(),
                };
                color.insert(cname, 1);
                path.push(cname);
                stack.push((cname, next_callees, 0));
            }
        } else {
            let finished = *node;
            stack.pop();
            path.pop();
            color.insert(finished, 2);
        }
    }
    Ok(())
}

enum PassOut {
    Ok(Vec<u8>),
    RetryMemory,
}

fn codegen_pass(
    prog: &Program,
    fn_map: &BTreeMap<&str, &FnDef>,
    allow_stack: bool,
) -> Result<PassOut, CErr> {
    let mut g = Gen::new();

    // Allocate parameter slots in source function order (matches Python dict insertion order).
    let mut fslots: BTreeMap<&str, BTreeMap<&str, u64>> = BTreeMap::new();
    for f in &prog.fns {
        let mut pm = BTreeMap::new();
        for p in &f.params {
            let addr = map_gen_err(g.alloc(1))?;
            pm.insert(p.as_str(), addr);
        }
        fslots.insert(f.name.as_str(), pm);
    }

    // Allocate global slots in source top-level order.
    let mut glob: BTreeMap<&str, VarKind> = BTreeMap::new();
    for it in &prog.order {
        match it {
            TopItem::GlobalVar { name, .. } => {
                let addr = map_gen_err(g.alloc(1))?;
                glob.insert(name.as_str(), VarKind::Var(addr));
            }
            TopItem::GlobalArr { name, len } => {
                let addr = map_gen_err(g.alloc(*len as u64))?;
                glob.insert(name.as_str(), VarKind::Arr(addr));
            }
            TopItem::Fn(_) => {}
        }
    }

    // Entry: emit global initializers in order; record visibility snapshots for each function.
    let mut vis_at: BTreeMap<&str, (BTreeMap<String, VarKind>, BTreeSet<String>)> = BTreeMap::new();
    let mut fv: BTreeSet<String> = BTreeSet::new();
    let mut gv: BTreeMap<String, VarKind> = BTreeMap::new();
    for it in &prog.order {
        match it {
            TopItem::Fn(idx) => {
                let name = prog.fns[*idx].name.as_str();
                fv.insert(String::from(name));
                vis_at.insert(name, (gv.clone(), fv.clone()));
            }
            TopItem::GlobalVar { name, init } => {
                if let Some(e) = init {
                    const_only(e, name)?;
                    g.fvis = fv.clone();
                    let gscope = Scope {
                        vars: gv.clone(),
                        here: BTreeSet::new(),
                    };
                    map_gen_err(emit_expr(&mut g, e, &gscope, fn_map, &fslots))?;
                    let VarKind::Var(addr) = glob[name.as_str()] else {
                        return Err(CErr::new("编译器内部错：全局变量槽异常"));
                    };
                    map_gen_err(g.emit_u64(addr))?;
                    map_gen_err(g.emit_op(Op::MStore))?;
                }
                gv.insert(name.clone(), glob[name.as_str()]);
            }
            TopItem::GlobalArr { name, .. } => {
                gv.insert(name.clone(), glob[name.as_str()]);
            }
        }
    }

    // Call main -> store return value at 0 -> RETURN 32 bytes.
    let d0 = map_gen_err(g.cur_d())?;
    map_gen_err(g.emit_plab(String::from("ret_main")))?;
    map_gen_err(g.emit_plab(String::from("fn_main")))?;
    map_gen_err(g.emit_op(Op::Jump))?;
    g.d = Some(d0 + 1);
    map_gen_err(g.emit_lab(String::from("ret_main")))?;
    map_gen_err(g.emit_u64(0))?;
    map_gen_err(g.emit_op(Op::MStore))?;
    map_gen_err(g.emit_u64(32))?;
    map_gen_err(g.emit_u64(0))?;
    map_gen_err(g.emit_op(Op::Return))?;

    // Emit each function in source order.
    let mut fmax: BTreeMap<&str, i64> = BTreeMap::new();
    let mut fcalls: BTreeMap<&str, Vec<(String, i64)>> = BTreeMap::new();

    for f in &prog.fns {
        let name = f.name.as_str();
        let (gvis, fvis) = vis_at
            .get(name)
            .ok_or_else(|| CErr::new("编译器内部错：缺少函数可见表"))?;
        g.fvis = fvis.clone();
        let i0 = g.items.len();
        let slot0 = g.slot;
        let modes: &[bool] = if allow_stack { &[true, false] } else { &[false] };

        for &mode in modes {
            g.stack_mode = mode;
            g.items.truncate(i0);
            g.slot = slot0;

            let mut vars = gvis.clone();
            if let Some(ps) = fslots.get(name) {
                for (&pk, &pa) in ps {
                    vars.insert(String::from(pk), VarKind::Var(pa));
                }
            }
            let here: BTreeSet<String> = f.params.iter().cloned().collect();
            let mut scope = Scope { vars, here };

            let res: Result<(), GenErr> = (|| {
                g.emit_lab(format!("fn_{name}"))?;
                g.d = Some(1);
                g.loops.clear();
                g.maxd = 1;
                g.calls.clear();
                for s in &f.body {
                    emit_stmt(&mut g, s, &mut scope, fn_map, &fslots)?;
                }
                g.emit_u64(0)?;
                ret_top(&mut g)?;
                Ok(())
            })();

            match res {
                Ok(()) => {
                    fmax.insert(name, g.maxd);
                    fcalls.insert(name, g.calls.clone());
                    break;
                }
                Err(GenErr::StackFar) => {
                    if !mode {
                        return Err(CErr::new("编译器内部错：放内存也够不着"));
                    }
                    // Retry this function in memory mode.
                }
                Err(GenErr::Compile(e)) => return Err(e),
            }
        }
    }
    g.stack_mode = false;

    // Upper-bound stack depth B across call chain from main.
    let mut deep: BTreeMap<&str, i64> = BTreeMap::new();
    let b = chain_depth("main", fn_map, &fmax, &fcalls, &mut deep);
    if allow_stack && b > 900 {
        return Ok(PassOut::RetryMemory);
    }
    if b > 1024 {
        return Err(CErr::new(format!(
            "调用链上栈最多要 {b} 格（往大里算），超过 EVM 的 1,024 格（实现的限制，判据补七）"
        )));
    }

    Ok(PassOut::Ok(g.build()?))
}

fn chain_depth<'a>(
    start: &'a str,
    fn_map: &BTreeMap<&'a str, &'a FnDef>,
    fmax: &BTreeMap<&'a str, i64>,
    fcalls: &BTreeMap<&'a str, Vec<(String, i64)>>,
    deep: &mut BTreeMap<&'a str, i64>,
) -> i64 {
    // Iterative post-order evaluation on DAG so arbitrarily deep call chains never overflow the stack.
    let mut stack: Vec<(&'a str, bool)> = Vec::new();
    stack.push((start, false));
    while let Some((n, expanded)) = stack.pop() {
        if deep.contains_key(n) {
            continue;
        }
        if expanded {
            let mut best = fmax.get(n).copied().unwrap_or(1);
            if let Some(cs) = fcalls.get(n) {
                for (c, dc) in cs {
                    if let Some(&fdef) = fn_map.get(c.as_str()) {
                        let sub = deep.get(fdef.name.as_str()).copied().unwrap_or(1);
                        let cand = dc.saturating_add(sub);
                        if cand > best {
                            best = cand;
                        }
                    }
                }
            }
            deep.insert(n, best);
        } else {
            stack.push((n, true));
            if let Some(cs) = fcalls.get(n) {
                for (c, _) in cs {
                    if let Some(&fdef) = fn_map.get(c.as_str()) {
                        let cn = fdef.name.as_str();
                        if !deep.contains_key(cn) {
                            stack.push((cn, false));
                        }
                    }
                }
            }
        }
    }
    deep.get(start).copied().unwrap_or(1)
}

fn map_gen_err<T>(r: Result<T, GenErr>) -> Result<T, CErr> {
    match r {
        Ok(v) => Ok(v),
        Err(GenErr::Compile(e)) => Err(e),
        Err(GenErr::StackFar) => Err(CErr::new("编译器内部错：全局阶段 StackFar")),
    }
}
