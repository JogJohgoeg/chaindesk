// minc 浏览器版：逐行照 minc.py（第四版）改写
// 把 C 子集直接编成 EVM 字节码（int 为 256 位有符号整数，局部变量优先放栈上，超 16 格退回内存）

const W256 = 1n << 256n;
const MASK256 = W256 - 1n;

const OPC = {
  STOP: 0x00, ADD: 0x01, MUL: 0x02, SUB: 0x03, SDIV: 0x05, SMOD: 0x07,
  LT: 0x10, GT: 0x11, SLT: 0x12, SGT: 0x13, EQ: 0x14, ISZERO: 0x15,
  AND: 0x16, OR: 0x17, XOR: 0x18, NOT: 0x19, SHL: 0x1b, SHR: 0x1c, SAR: 0x1d,
  CALLDATALOAD: 0x35, POP: 0x50, MLOAD: 0x51, MSTORE: 0x52, JUMP: 0x56,
  JUMPI: 0x57, JUMPDEST: 0x5b, RETURN: 0xf3,
};
for (let i = 1; i <= 16; i++) {
  OPC[`DUP${i}`] = 0x7f + i;
  OPC[`SWAP${i}`] = 0x8f + i;
}

export class CErr extends Error {
  constructor(msg) {
    super(msg);
    this.name = "CErr";
  }
}

class StackFar extends Error {}

// ---------------- 词法（严格 ASCII，与 minc.py re.S | re.A 一致） ----------------
const TOK_RE = /[ \t\n\r\f\v]+|\/\/[^\n]*|\/\*.*?\*\/|(0[xX][0-9a-fA-F]+|[0-9]+)|([A-Za-z_][A-Za-z0-9_]*)|(\+\+|--|<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|==|!=|<=|>=|&&|\|\||<<|>>|[-+*\/%<>=!~&|^(){}\[\];,])/ys;
const KW = new Set(["int", "if", "else", "while", "for", "return", "break", "continue", "input"]);

function countNewlines(str, end) {
  let c = 1;
  for (let i = 0; i < end; i++) {
    if (str.charCodeAt(i) === 10) c++;
  }
  return c;
}

export function lex(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    TOK_RE.lastIndex = i;
    const m = TOK_RE.exec(src);
    const line = countNewlines(src, i);
    if (!m) {
      throw new CErr(`第 ${line} 行认不出：${JSON.stringify(src.slice(i, i + 10))}`);
    }
    if (m[1] !== undefined) {
      const s = m[1];
      if (s.length > 1 && s[0] === "0" && s[1] !== "x" && s[1] !== "X") {
        throw new CErr(`第 ${line} 行：0 开头的十进制（八进制）不收：${s}`);
      }
      const v = BigInt(s);
      if (v >= W256) {
        throw new CErr(`第 ${line} 行：字面量 ≥ 2²⁵⁶`);
      }
      out.push(["num", v]);
    } else if (m[2] !== undefined) {
      out.push([KW.has(m[2]) ? "kw" : "id", m[2]]);
    } else if (m[3] !== undefined) {
      if (m[3] === "++" || m[3] === "--") {
        throw new CErr(`第 ${line} 行：++、-- 不收`);
      }
      out.push(["op", m[3]]);
    }
    i = TOK_RE.lastIndex;
  }
  out.push(["eof", null]);
  return out;
}

// ---------------- 语法（递归下降） ----------------
const PREC = [
  ["||"], ["&&"], ["|"], ["^"], ["&"],
  ["==", "!="], ["<", ">", "<=", ">="],
  ["<<", ">>"], ["+", "-"], ["*", "/", "%"],
];

class Parser {
  constructor(toks) {
    this.t = toks;
    this.i = 0;
  }

  peek(k = 0) {
    return this.t[this.i + k];
  }

  next() {
    const x = this.t[this.i];
    this.i += 1;
    return x;
  }

  eat(kind, val = null) {
    const x = this.next();
    if (x[0] !== kind || (val !== null && x[1] !== val)) {
      throw new CErr(`要 ${val ?? kind}，见到 ${JSON.stringify(typeof x[1] === "bigint" ? x[1].toString() : x[1])}`);
    }
    return x[1];
  }

  isop(v) {
    const p = this.peek();
    return p[0] === "op" && p[1] === v;
  }

  iskw(v) {
    const p = this.peek();
    return p[0] === "kw" && p[1] === v;
  }

  program() {
    const gl = [];
    const fns = [];
    const order = [];
    while (this.peek()[0] !== "eof") {
      this.eat("kw", "int");
      const name = this.eat("id");
      if (this.isop("(")) {
        this.eat("op", "(");
        const ps = [];
        while (!this.isop(")")) {
          if (ps.length) this.eat("op", ",");
          this.eat("kw", "int");
          ps.push(this.eat("id"));
        }
        this.eat("op", ")");
        const fnNode = ["fn", name, ps, this.block()];
        fns.push(fnNode);
        order.push(fnNode);
      } else {
        const decl = this.declRest(name);
        gl.push(decl);
        order.push(decl);
      }
    }
    return { gl, fns, order };
  }

  declRest(name) {
    if (this.isop("[")) {
      this.eat("op", "[");
      const n = this.eat("num");
      this.eat("op", "]");
      this.eat("op", ";");
      if (n < 1n || n > 65536n) {
        throw new CErr(`数组 ${name}[${n}] 长度要在 1 到 65,536（MINC 判据第三节拒第 11 条）`);
      }
      return ["arr", name, Number(n)];
    }
    let init = null;
    if (this.isop("=")) {
      this.eat("op", "=");
      init = this.expr();
    }
    this.eat("op", ";");
    return ["var", name, init];
  }

  block() {
    this.eat("op", "{");
    const ss = [];
    while (!this.isop("}")) ss.push(this.stmt());
    this.eat("op", "}");
    return ["block", ss];
  }

  stmt(declOk = true) {
    const p = this.peek();
    if (p[0] === "op" && p[1] === "{") return this.block();
    if (p[0] === "op" && p[1] === ";") {
      this.next();
      return ["block", []];
    }
    if (p[0] === "kw" && p[1] === "int") {
      if (!declOk) throw new CErr("if / else / while / for 的身子不能直接是声明，要加 { }");
      this.next();
      return this.declRest(this.eat("id"));
    }
    if (p[0] === "kw" && p[1] === "if") {
      this.next();
      this.eat("op", "(");
      const c = this.expr();
      this.eat("op", ")");
      const a = this.stmt(false);
      let b = null;
      if (this.iskw("else")) {
        this.next();
        b = this.stmt(false);
      }
      return ["if", c, a, b];
    }
    if (p[0] === "kw" && p[1] === "while") {
      this.next();
      this.eat("op", "(");
      const c = this.expr();
      this.eat("op", ")");
      return ["while", c, this.stmt(false), null];
    }
    if (p[0] === "kw" && p[1] === "for") {
      this.next();
      this.eat("op", "(");
      let init = null;
      if (!this.isop(";")) {
        if (this.iskw("int")) {
          this.next();
          init = this.declRest(this.eat("id"));
        } else {
          init = this.simple();
        }
      }
      if (init === null || init[0] !== "var") this.eat("op", ";");
      const c = this.isop(";") ? ["num", 1n] : this.expr();
      this.eat("op", ";");
      const step = this.isop(")") ? null : this.simple();
      this.eat("op", ")");
      const body = this.stmt(false);
      const stmts = init ? [init, ["while", c, body, step]] : [["while", c, body, step]];
      return ["block", stmts];
    }
    if (p[0] === "kw" && p[1] === "return") {
      this.next();
      const e = this.expr();
      this.eat("op", ";");
      return ["return", e];
    }
    if (p[0] === "kw" && (p[1] === "break" || p[1] === "continue")) {
      this.next();
      this.eat("op", ";");
      return [p[1]];
    }
    const s = this.simple();
    this.eat("op", ";");
    return s;
  }

  simple() {
    const save = this.i;
    if (this.peek()[0] === "id") {
      const name = this.next()[1];
      let idx = null;
      if (this.isop("[")) {
        this.eat("op", "[");
        idx = this.expr();
        this.eat("op", "]");
      }
      const op = this.peek();
      if (op[0] === "op" && ASSIGN_OPS.has(op[1])) {
        this.next();
        const e = this.expr();
        if (op[1] !== "=") {
          return ["cassign", name, idx, op[1].slice(0, -1), e];
        }
        return ["assign", name, idx, e];
      }
    }
    this.i = save;
    return ["expr", this.expr()];
  }

  expr(lvl = 0) {
    if (lvl === PREC.length) return this.unary();
    let a = this.expr(lvl + 1);
    while (this.peek()[0] === "op" && PREC[lvl].includes(this.peek()[1])) {
      const op = this.next()[1];
      a = [op, a, this.expr(lvl + 1)];
    }
    return a;
  }

  unary() {
    const p = this.peek();
    if (p[0] === "op" && (p[1] === "-" || p[1] === "!" || p[1] === "~")) {
      const op = this.next()[1];
      return ["u" + op, this.unary()];
    }
    if (this.isop("+")) {
      this.next();
      return this.unary();
    }
    let x = this.next();
    if (x[0] === "kw" && x[1] === "input") x = ["id", "input"];
    else if (x[0] === "kw") throw new CErr(`表达式里见到关键字 ${JSON.stringify(x[1])}`);
    if (x[0] === "num") return ["num", x[1]];
    if (x[0] === "op" && x[1] === "(") {
      const e = this.expr();
      this.eat("op", ")");
      return e;
    }
    if (x[0] === "id") {
      if (this.isop("(")) {
        this.eat("op", "(");
        const args = [];
        while (!this.isop(")")) {
          if (args.length) this.eat("op", ",");
          args.push(this.expr());
        }
        this.eat("op", ")");
        return ["call", x[1], args];
      }
      if (this.isop("[")) {
        this.eat("op", "[");
        const idx = this.expr();
        this.eat("op", "]");
        return ["idx", x[1], idx];
      }
      return ["id", x[1]];
    }
    throw new CErr(`表达式里见到 ${JSON.stringify(x[1])}`);
  }
}

const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);

// ---------------- 出码 ----------------
const BIN = {
  "+": ["ADD"],
  "-": ["SWAP1", "SUB"],
  "*": ["MUL"],
  "/": ["SWAP1", "SDIV"],
  "%": ["SWAP1", "SMOD"],
  "&": ["AND"],
  "|": ["OR"],
  "^": ["XOR"],
  "<<": ["SHL"],
  ">>": ["SAR"],
  "==": ["EQ"],
  "!=": ["EQ", "ISZERO"],
  "<": ["SGT"],
  ">": ["SLT"],
  "<=": ["SLT", "ISZERO"],
  ">=": ["SGT", "ISZERO"],
};

const DELTA = {
  STOP: [0, 0], ADD: [2, 1], MUL: [2, 1], SUB: [2, 1], SDIV: [2, 1], SMOD: [2, 1],
  LT: [2, 1], GT: [2, 1], SLT: [2, 1], SGT: [2, 1], EQ: [2, 1], ISZERO: [1, 1],
  AND: [2, 1], OR: [2, 1], XOR: [2, 1], NOT: [1, 1], SHL: [2, 1], SHR: [2, 1], SAR: [2, 1],
  CALLDATALOAD: [1, 1], POP: [1, 0], MLOAD: [1, 1], MSTORE: [2, 0],
  JUMP: [1, 0], JUMPI: [2, 0], RETURN: [2, 0],
};

function L(name) { return { kind: "L", name }; }
function P(name) { return { kind: "P", name }; }

class Gen {
  constructor() {
    this.items = [];
    this.n = 0;
    this.slot = 0;
    this.loops = [];
    this.d = 0;
    this.ld = new Map();
    this.stackMode = false;
    this.maxd = 0;
    this.calls = [];
    this.fvis = new Set();
  }

  lab(tag) {
    this.n += 1;
    return `${tag}${this.n}`;
  }

  emit(...xs) {
    for (const raw of xs) {
      const x = typeof raw === "number" ? BigInt(raw) : raw;
      const prev = this.items.length ? this.items[this.items.length - 1] : null;
      this.items.push(x);
      if (this.d !== null && this.d > this.maxd) this.maxd = this.d;
      if (typeof x === "string") {
        if (this.d === null) continue;
        if (x.startsWith("DUP")) this.d += 1;
        else if (!x.startsWith("SWAP")) {
          const [p, q] = DELTA[x];
          this.d += q - p;
        }
        if (x === "JUMP" || x === "JUMPI") {
          if (prev && typeof prev === "object" && prev.kind === "P" && !prev.name.startsWith("fn_")) {
            this.mark(prev.name);
          }
          if (x === "JUMP") this.d = null;
        }
      } else if (typeof x === "bigint" || (x && x.kind === "P")) {
        if (this.d !== null) this.d += 1;
      } else if (x && x.kind === "L" && !x.name.startsWith("fn_")) {
        if (this.ld.has(x.name)) {
          if (this.d !== null && this.d !== this.ld.get(x.name)) {
            throw new Error(`编译器内部错：落点 ${x.name} 两条路栈深不一样`);
          }
          this.d = this.ld.get(x.name);
        } else if (this.d === null) {
          throw new Error(`编译器内部错：落点 ${x.name} 不知道栈深`);
        } else {
          this.ld.set(x.name, this.d);
        }
      }
    }
  }

  mark(lab) {
    if (this.ld.has(lab) && this.ld.get(lab) !== this.d) {
      throw new Error(`编译器内部错：跳到 ${lab} 的栈深不一样`);
    }
    this.ld.set(lab, this.d);
  }

  dup(pos) {
    const k = this.d - pos + 1;
    if (k > 16) throw new StackFar();
    this.emit(`DUP${k}`);
  }

  put(pos) {
    const k = this.d - pos;
    if (k > 16) throw new StackFar();
    if (k === 0) throw new Error("编译器内部错：写到栈顶自己");
    this.emit(`SWAP${k}`, "POP");
  }

  drop(n) {
    for (let i = 0; i < n; i++) this.emit("POP");
  }

  alloc(words = 1) {
    const a = this.slot;
    this.slot += 32 * words;
    return a;
  }

  build() {
    // 窥孔：紧挨着 PUSH 标号 JUMPI 的 ISZERO ISZERO 去掉
    const outItems = [];
    for (const x of this.items) {
      outItems.push(x);
      const len = outItems.length;
      if (
        len >= 4 &&
        outItems[len - 1] === "JUMPI" &&
        outItems[len - 2] && typeof outItems[len - 2] === "object" && outItems[len - 2].kind === "P" &&
        outItems[len - 3] === "ISZERO" &&
        outItems[len - 4] === "ISZERO"
      ) {
        outItems.splice(len - 4, 2);
      }
    }
    this.items = outItems;

    const labels = new Map();
    let pc = 0;
    for (const it of this.items) {
      if (typeof it === "string") {
        pc += 1;
      } else if (typeof it === "bigint") {
        const v = it & MASK256;
        const k = v === 0n ? 1 : Math.ceil(v.toString(16).length / 2);
        pc += 1 + k;
      } else if (it.kind === "L") {
        labels.set(it.name, pc);
        pc += 1;
      } else if (it.kind === "P") {
        pc += 3;
      }
    }
    if (pc >= (1 << 16)) {
      throw new CErr("字节码超过 64 KiB（PUSH2 标号放不下）");
    }

    const bytes = new Uint8Array(pc);
    let pos = 0;
    for (const it of this.items) {
      if (typeof it === "string") {
        bytes[pos++] = OPC[it];
      } else if (typeof it === "bigint") {
        const v = it & MASK256;
        const k = v === 0n ? 1 : Math.ceil(v.toString(16).length / 2);
        bytes[pos++] = 0x5f + k;
        const hex = v.toString(16).padStart(k * 2, "0");
        for (let j = 0; j < k; j++) {
          bytes[pos++] = parseInt(hex.slice(j * 2, j * 2 + 2), 16);
        }
      } else if (it.kind === "L") {
        bytes[pos++] = OPC.JUMPDEST;
      } else if (it.kind === "P") {
        const addr = labels.get(it.name);
        bytes[pos++] = 0x61;
        bytes[pos++] = (addr >> 8) & 0xff;
        bytes[pos++] = addr & 0xff;
      }
    }
    return bytes;
  }
}

function constOnly(e, name) {
  if (Array.isArray(e)) {
    if (e.length && (e[0] === "id" || e[0] === "idx" || e[0] === "call")) {
      throw new CErr(`全局 ${name} 的初值要是常数表达式`);
    }
    for (let i = 1; i < e.length; i++) constOnly(e[i], name);
  }
}

function here(scope, name) {
  const h = scope.get("#here");
  if (h) {
    if (h.has(name)) throw new CErr(`同一层重复声明 ${name}`);
    h.add(name);
  }
}

function lookup(scope, name) {
  if (!scope.has(name)) throw new CErr(`没声明的变量 ${name}`);
  return scope.get(name);
}

function names(e, name) {
  if (Array.isArray(e)) {
    if (e.length > 1 && (e[0] === "id" || e[0] === "idx" || e[0] === "call") && e[1] === name) {
      return true;
    }
    // 函数调用的实参列表是纯表达式数组（e[0] 不是节点标签字符串），必须从下标 0 开始遍历
    const start = typeof e[0] === "string" ? 1 : 0;
    for (let i = start; i < e.length; i++) {
      if (names(e[i], name)) return true;
    }
  }
  return false;
}

function retTop(G) {
  const Lcnt = G.d - 2;
  if (Lcnt > 16) throw new StackFar();
  if (Lcnt) {
    G.emit(`SWAP${Lcnt}`);
    G.drop(Lcnt);
  }
  G.emit("SWAP1", "JUMP");
}

function emitExpr(G, e, scope, F, fs) {
  const k = e[0];
  if (k === "num") { G.emit(e[1]); return; }
  if (k === "id") {
    const [t, a] = lookup(scope, e[1]);
    if (t === "svar") { G.dup(a); return; }
    if (t !== "var") throw new CErr(`${e[1]} 是数组，要带下标`);
    G.emit(a, "MLOAD");
    return;
  }
  if (k === "idx") {
    const [t, a] = lookup(scope, e[1]);
    if (t !== "arr") throw new CErr(`${e[1]} 不是数组`);
    emitExpr(G, e[2], scope, F, fs);
    G.emit(5, "SHL", a, "ADD", "MLOAD");
    return;
  }
  if (k === "call") {
    if (e[1] === "input") {
      if (e[2].length !== 1) throw new CErr("input(k) 只要一个参数");
      emitExpr(G, e[2][0], scope, F, fs);
      G.emit(5, "SHL", "CALLDATALOAD");
      return;
    }
    if (!G.fvis.has(e[1])) throw new CErr(`调的函数 ${e[1]} 没有，或者写在后面（要先定义后调用）`);
    if (scope.has(e[1])) throw new CErr(`${e[1]} 被同名变量遮住了，不能当函数调（MINC 判据第三节收 shadow）`);
    const f = F.get(e[1]);
    if (e[2].length !== f[2].length) throw new CErr(`${e[1]} 要 ${f[2].length} 个参数`);
    for (const a of e[2]) emitExpr(G, a, scope, F, fs);
    const pslots = fs.get(e[1]);
    for (let i = f[2].length - 1; i >= 0; i--) {
      G.emit(pslots.get(f[2][i])[1], "MSTORE");
    }
    const d0 = G.d;
    G.calls.push([e[1], d0]);
    const r = G.lab("ret");
    G.emit(P(r), P("fn_" + e[1]), "JUMP");
    G.d = d0 + 1;
    G.emit(L(r));
    return;
  }
  if (k === "u-" || k === "u!" || k === "u~") {
    emitExpr(G, e[1], scope, F, fs);
    if (k === "u-") G.emit(0, "SUB");
    else if (k === "u!") G.emit("ISZERO");
    else G.emit("NOT");
    return;
  }
  if (k === "&&" || k === "||") {
    const end = G.lab("sc");
    emitExpr(G, e[1], scope, F, fs);
    G.emit("ISZERO", "ISZERO", "DUP1");
    if (k === "&&") G.emit("ISZERO");
    G.emit(P(end), "JUMPI", "POP");
    emitExpr(G, e[2], scope, F, fs);
    G.emit("ISZERO", "ISZERO", L(end));
    return;
  }
  if (k in BIN) {
    emitExpr(G, e[1], scope, F, fs);
    emitExpr(G, e[2], scope, F, fs);
    G.emit(...BIN[k]);
    return;
  }
  throw new CErr(`不认的表达式 ${k}`);
}

function emitStmt(G, s, scope, F, fs, fn) {
  const k = s[0];
  if (k === "block") {
    const inner = new Map(scope);
    inner.set("#here", new Set());
    const d0 = G.d;
    for (const x of s[1]) emitStmt(G, x, inner, F, fs, fn);
    G.drop(G.d - d0);
    return;
  }
  if (k === "var") {
    here(scope, s[1]);
    if (G.stackMode) {
      const pos = G.d + 1;
      scope.set(s[1], ["svar", pos]);
      if (s[2] === null) G.emit(0);
      else if (names(s[2], s[1])) {
        G.emit(0);
        emitExpr(G, s[2], scope, F, fs);
        G.put(pos);
      } else {
        emitExpr(G, s[2], scope, F, fs);
      }
      if (G.d !== pos) throw new Error("编译器内部错：声明以后栈深不对");
      return;
    }
    const a = G.alloc();
    scope.set(s[1], ["var", a]);
    if (s[2] !== null) {
      emitExpr(G, s[2], scope, F, fs);
      G.emit(a, "MSTORE");
    } else {
      G.emit(0, a, "MSTORE");
    }
    return;
  }
  if (k === "arr") {
    here(scope, s[1]);
    scope.set(s[1], ["arr", G.alloc(s[2])]);
    return;
  }
  if (k === "assign") {
    emitExpr(G, s[3], scope, F, fs);
    const [t, a] = lookup(scope, s[1]);
    if (s[2] === null) {
      if (t === "svar") { G.put(a); return; }
      if (t !== "var") throw new CErr(`${s[1]} 是数组`);
      G.emit(a, "MSTORE");
    } else {
      if (t !== "arr") throw new CErr(`${s[1]} 不是数组`);
      emitExpr(G, s[2], scope, F, fs);
      G.emit(5, "SHL", a, "ADD", "MSTORE");
    }
    return;
  }
  if (k === "cassign") {
    const [t, a] = lookup(scope, s[1]);
    if (s[2] === null) {
      if (t === "svar") {
        if (a === G.d) {
          emitExpr(G, s[4], scope, F, fs);
          G.emit(...BIN[s[3]]);
          return;
        }
        G.dup(a);
        emitExpr(G, s[4], scope, F, fs);
        G.emit(...BIN[s[3]]);
        G.put(a);
        return;
      }
      if (t !== "var") throw new CErr(`${s[1]} 是数组`);
      G.emit(a, "MLOAD");
      emitExpr(G, s[4], scope, F, fs);
      G.emit(...BIN[s[3]]);
      G.emit(a, "MSTORE");
    } else {
      if (t !== "arr") throw new CErr(`${s[1]} 不是数组`);
      emitExpr(G, s[2], scope, F, fs);
      G.emit(5, "SHL", a, "ADD", "DUP1", "MLOAD");
      emitExpr(G, s[4], scope, F, fs);
      G.emit(...BIN[s[3]]);
      G.emit("SWAP1", "MSTORE");
    }
    return;
  }
  if (k === "expr") {
    emitExpr(G, s[1], scope, F, fs);
    G.emit("POP");
    return;
  }
  if (k === "if") {
    const el = G.lab("else");
    const end = G.lab("fi");
    emitExpr(G, s[1], scope, F, fs);
    G.emit("ISZERO", P(el), "JUMPI");
    emitStmt(G, s[2], scope, F, fs, fn);
    G.emit(P(end), "JUMP", L(el));
    if (s[3] !== null) emitStmt(G, s[3], scope, F, fs, fn);
    G.emit(L(end));
    return;
  }
  if (k === "while") {
    const top = G.lab("wh");
    const cont = G.lab("cont");
    const end = G.lab("od");
    emitExpr(G, s[1], scope, F, fs);
    G.emit("ISZERO", P(end), "JUMPI", L(top));
    const lp = [cont, end, false, G.d];
    G.loops.push(lp);
    emitStmt(G, s[2], scope, F, fs, fn);
    G.loops.pop();
    if (lp[2]) G.emit(L(cont));
    if (s[3] !== null) emitStmt(G, s[3], scope, F, fs, fn);
    emitExpr(G, s[1], scope, F, fs);
    G.emit(P(top), "JUMPI", L(end));
    return;
  }
  if (k === "break" || k === "continue") {
    if (!G.loops.length) throw new CErr(`${k} 不在循环里`);
    const topLp = G.loops[G.loops.length - 1];
    if (k === "continue") topLp[2] = true;
    const d0 = G.d;
    G.drop(d0 - topLp[3]);
    G.emit(P(topLp[k === "break" ? 1 : 0]), "JUMP");
    G.d = d0;
    return;
  }
  if (k === "return") {
    const d0 = G.d;
    emitExpr(G, s[1], scope, F, fs);
    retTop(G);
    G.d = d0;
    return;
  }
  throw new CErr(`不认的语句 ${k}`);
}

export function compileC(src, _stack = true) {
  const { fns, order } = new Parser(lex(src)).program();

  const seen = new Set();
  for (const it of order) {
    if (seen.has(it[1])) throw new CErr(`顶层重名：${it[1]}`);
    seen.add(it[1]);
    if (it[0] === "fn" && new Set(it[2]).size !== it[2].length) {
      throw new CErr(`${it[1]} 的参数重名`);
    }
  }

  const F = new Map();
  for (const f of fns) F.set(f[1], f);
  if (!F.has("main") || F.get("main")[2].length) {
    throw new CErr("要有 int main()（不带参数）");
  }

  // 递归检查（三色 DFS）
  function collectCalls(node, acc) {
    if (Array.isArray(node)) {
      if (node.length && node[0] === "call") acc.add(node[1]);
      for (const x of node) {
        if (Array.isArray(x)) collectCalls(x, acc);
      }
    }
    return acc;
  }
  const graph = new Map();
  for (const [n, f] of F) {
    const s = collectCalls(f[3], new Set());
    s.delete("input");
    graph.set(n, s);
  }
  const color = new Map();
  function dfs(n, path) {
    color.set(n, 1);
    for (const c of graph.get(n) || []) {
      if (!F.has(c)) throw new CErr(`没有函数 ${c}`);
      if (color.get(c) === 1) throw new CErr(`不许递归：${[...path, n, c].join(" → ")}`);
      if (!color.get(c)) dfs(c, [...path, n]);
    }
    color.set(n, 2);
  }
  for (const n of F.keys()) {
    if (!color.get(n)) dfs(n, []);
  }

  const G = new Gen();
  const glob = new Map();
  const fslots = new Map();
  for (const [n, f] of F) {
    const m = new Map();
    for (const p of f[2]) m.set(p, ["var", G.alloc()]);
    fslots.set(n, m);
  }
  for (const it of order) {
    if (it[0] !== "fn") {
      glob.set(it[1], [it[0], G.alloc(it[0] === "arr" ? it[2] : 1)]);
    }
  }

  const visAt = new Map();
  let fv = new Set();
  const gv = new Map();
  for (const it of order) {
    if (it[0] === "fn") {
      fv = new Set(fv);
      fv.add(it[1]);
      visAt.set(it[1], [new Map(gv), new Set(fv)]);
    } else {
      if (it[0] === "var" && it[2] !== null) {
        constOnly(it[2], it[1]);
        G.fvis = new Set(fv);
        emitExpr(G, it[2], new Map(gv), F, fslots);
        G.emit(glob.get(it[1])[1], "MSTORE");
      }
      gv.set(it[1], glob.get(it[1]));
    }
  }

  const d0 = G.d;
  G.emit(P("ret_main"), P("fn_main"), "JUMP");
  G.d = d0 + 1;
  G.emit(L("ret_main"), 0, "MSTORE", 32, 0, "RETURN");

  const fmax = new Map();
  const fcalls = new Map();
  for (const [n, f] of F) {
    const [gvis, fvis] = visAt.get(n);
    G.fvis = fvis;
    const i0 = G.items.length;
    const slot0 = G.slot;
    const modes = _stack ? [true, false] : [false];
    for (const mode of modes) {
      G.stackMode = mode;
      G.items.length = i0;
      G.slot = slot0;
      const scope = new Map(gvis);
      for (const [pk, pv] of fslots.get(n)) scope.set(pk, pv);
      scope.set("#here", new Set(f[2]));
      try {
        G.emit(L("fn_" + n));
        G.d = 1;
        G.loops = [];
        G.maxd = 1;
        G.calls = [];
        for (const x of f[3][1]) emitStmt(G, x, scope, F, fslots, n);
        G.emit(0);
        retTop(G);
        fmax.set(n, G.maxd);
        fcalls.set(n, [...G.calls]);
        break;
      } catch (err) {
        if (err instanceof StackFar) {
          if (!mode) throw new Error("编译器内部错：放内存也够不着");
        } else {
          throw err;
        }
      }
    }
  }

  G.stackMode = false;
  const deep = new Map();
  function chainDepth(n) {
    if (!deep.has(n)) {
      let best = fmax.get(n) ?? 1;
      for (const [c, dc] of fcalls.get(n) || []) {
        if (F.has(c)) {
          const v = dc + chainDepth(c);
          if (v > best) best = v;
        }
      }
      deep.set(n, best);
    }
    return deep.get(n);
  }
  const B = chainDepth("main");
  if (_stack && B > 900) return compileC(src, false);
  if (B > 1024) {
    throw new CErr(`调用链上栈最多要 ${B} 格（往大里算），超过 EVM 的 1,024 格（实现的限制，判据补七）`);
  }
  return G.build();
}
