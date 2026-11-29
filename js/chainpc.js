// 链上计算机执行器：浏览器里用 Rust 编译出的 WebAssembly（minc_wasm.wasm）编译 C 子集，
// 同时用 JS 版（minc.js）对照编译；两份结果逐字节一致才往真链只读执行，不一致直接拒绝并亮出两份结果。
import {
  CHAINS, WRAP, INTERP, EMPTY, WRAP_CODE, NOP_CODE,
  rpcGasCap, rpcBatch, callParams, parseWrapRet, hexFromBytes, w256Hex, recordTelemetry,
} from "./rpc.js";
import { compileC, CErr } from "./minc.js";
import { fetchBytesWithRetry, isGzipBytes, isWasmBytes } from "./retry.js";

export const C_EXAMPLES = {
  p0: {
    name: "p0.c",
    title: "P0 · 返回 42（量固定开销）",
    inputs: "",
    src: `// P0：不读输入，回 42（量固定开销）
int main() { return 42; }
`,
  },
  p1: {
    name: "p1.c",
    title: "P1 · 从 1 加到 n（每圈一加）",
    inputs: "1000",
    src: `// P1：从 1 加到 n，n = input(0)，每圈一加（判据补二第 1 条：不用公式）
int main() {
  int n = input(0);
  int s = 0;
  for (int i = 1; i <= n; i += 1) s += i;
  return s & 0xffffffff;   // 和 rv_lite 那份比：照 mod 2^32 回（推的 n 小时不影响）
}
`,
  },
  p2: {
    name: "p2.c",
    title: "P2 · 数组读写 64 格并做哈希",
    inputs: "64 0xA5A5A5A5 5381",
    src: `// P2：存 64 回、取 64 回；个数、常数、h 初值都从输入读（判据第四节第 2 条，补二第 1 条）
int a[64];
int main() {
  int n = input(0);
  int k = input(1);
  int h = input(2);
  for (int i = 0; i < n; i += 1) a[i] = ((i << 3) ^ k) & 0xffffffff;
  for (int i = n - 1; i >= 0; i -= 1) h = (((h << 5) + h) ^ a[i]) & 0xffffffff;
  return h;
}
`,
  },
};

export class DualCompileMismatchError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = "DualCompileMismatchError";
    this.detail = detail;
  }
}

export function parseInputs(inputStr) {
  const parts = String(inputStr || "").trim().split(/\s+/).filter(Boolean);
  return parts.map((tok) => {
    if (/^-?(0[xX][0-9a-fA-F]+|[0-9]+)$/.test(tok)) {
      return BigInt(tok);
    }
    throw new Error(`输入参数不是整数：${tok}`);
  });
}

async function sha256Hex(bytes) {
  if (globalThis.crypto?.subtle) {
    const dig = await crypto.subtle.digest("SHA-256", bytes);
    return hexFromBytes(new Uint8Array(dig));
  }
  return "";
}

async function gunzipBytes(rawBytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("浏览器不支持原生 gzip 解压（DecompressionStream）");
  }
  const ds = new Blob([rawBytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(ds).arrayBuffer());
}

// ---------------- Rust-wasm 懒加载与手写零依赖胶水 ----------------
// 仅在调用编译时加载 apps/chainpc/minc_wasm.wasm；未装「链上计算机」时绝不请求。
let wasmExportsPromise = null;
const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder();

export function unloadRustMinc() {
  wasmExportsPromise = null;
}

async function getRustWasmExports({ onRetry = null, signal = null } = {}) {
  if (!wasmExportsPromise) {
    wasmExportsPromise = (async () => {
      const packCfg =
        globalThis.__CHAINDESK_PACK__?.wasmConfig?.minc ||
        globalThis.__CHAINDESK_PACK__?.modelConfig?._wasm?.minc;
      const url = packCfg?.url || new URL("../apps/chainpc/minc_wasm.wasm", import.meta.url).href;
      const expectGz = Boolean(packCfg?.gzip);
      const { bytes: rawBytes } = await fetchBytesWithRetry(url, {
        label: "Rust 编译器模块（minc_wasm）",
        fetchInit: { cache: "no-cache" },
        validate: (b) => {
          if (expectGz) return isGzipBytes(b) ? null : "返回内容不是有效的 gzip 压缩包";
          return isWasmBytes(b) ? null : "返回内容不是有效的 WebAssembly 模块";
        },
        onRetry,
        signal,
      });
      let bytes = rawBytes;
      if (expectGz) {
        bytes = await gunzipBytes(bytes);
      }
      if (packCfg?.sha256) {
        const got = await sha256Hex(bytes);
        if (got !== packCfg.sha256.toLowerCase()) {
          throw new Error(`Rust 编译器 wasm SHA-256 核对失败（期望 ${packCfg.sha256.slice(0, 12)}…，实得 ${got.slice(0, 12)}…），已拒绝运行`);
        }
      }
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return instance.exports;
    })().catch((err) => {
      wasmExportsPromise = null;
      throw err;
    });
  }
  return wasmExportsPromise;
}

async function compileRustWasmRaw(src, { onRetry = null, signal = null } = {}) {
  const exp = await getRustWasmExports({ onRetry, signal });
  const t0 = performance.now();
  try {
    const enc = utf8Enc.encode(String(src));
    exp.minc_reset();
    const buf = new Uint8Array(16);
    const dv = new DataView(buf.buffer);
    for (let i = 0; i < enc.length; i += 16) {
      const n = Math.min(16, enc.length - i);
      buf.fill(0);
      buf.set(enc.subarray(i, i + n));
      exp.minc_push16(
        dv.getUint32(0, true),
        dv.getUint32(4, true),
        dv.getUint32(8, true),
        dv.getUint32(12, true),
        n
      );
    }
    const ok = exp.minc_compile();
    const len = exp.minc_out_len() >>> 0;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 4) {
      const w = exp.minc_read4(i) >>> 0;
      const rem = Math.min(4, len - i);
      for (let j = 0; j < rem; j++) out[i + j] = (w >>> (j * 8)) & 0xff;
    }
    const ms = performance.now() - t0;
    if (ok === 1) {
      return { ok: true, code: out, ms };
    }
    return { ok: false, kind: "CErr", err: utf8Dec.decode(out), ms };
  } catch (err) {
    return { ok: false, kind: "Crash", err: String(err?.message || err), ms: performance.now() - t0 };
  }
}

function compileJsRaw(src) {
  const t0 = performance.now();
  try {
    const code = compileC(String(src));
    return { ok: true, code, ms: performance.now() - t0 };
  } catch (err) {
    if (err instanceof CErr) {
      return { ok: false, kind: "CErr", err: err.message, ms: performance.now() - t0 };
    }
    return { ok: false, kind: "Crash", err: String(err?.message || err), ms: performance.now() - t0 };
  }
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export async function compileOnly(src, hooks = null) {
  const rs = hooks?.rust
    ? await hooks.rust(src)
    : await compileRustWasmRaw(src, { onRetry: hooks?.onStatus || null, signal: hooks?.signal || null });
  const js = hooks?.js ? hooks.js(src) : compileJsRaw(src);

  // 两份均编译通过：逐字节比对
  if (rs.ok && js.ok) {
    const rsHex = hexFromBytes(rs.code);
    const rsSha = await sha256Hex(rs.code);
    if (bytesEqual(rs.code, js.code)) {
      return {
        code: rs.code,
        codeHex: rsHex,
        codeBytes: rs.code.length,
        codeSha: rsSha,
        verified: true,
        verifyLine: "Rust 版与 JS 版编译结果一致",
        rustMs: Number(rs.ms.toFixed(3)),
        jsMs: Number(js.ms.toFixed(3)),
      };
    }
    const jsHex = hexFromBytes(js.code);
    const jsSha = await sha256Hex(js.code);
    const detail = [
      "Rust 版与 JS 版编译结果不一致，已拒绝运行！",
      "",
      `[Rust-wasm] ${rs.code.length} B · sha256=${rsSha}`,
      `0x${rsHex}`,
      "",
      `[JS 对照] ${js.code.length} B · sha256=${jsSha}`,
      `0x${jsHex}`,
    ].join("\n");
    throw new DualCompileMismatchError("Rust 版与 JS 版编译结果不一致，已拒绝运行", detail);
  }

  // 两份均正常拒绝（CErr）
  if (!rs.ok && !js.ok && rs.kind === "CErr" && js.kind === "CErr") {
    throw new CErr(`${rs.err}（Rust 版与 JS 版均拒绝）`);
  }

  // 一方通过一方拒绝，或一方发生异常崩溃：全部亮出并拒绝运行
  const fmtSide = async (label, r) => {
    if (r.ok) {
      const hx = hexFromBytes(r.code);
      const sh = await sha256Hex(r.code);
      return `[${label}] 编译通过：${r.code.length} B · sha256=${sh}\n0x${hx}`;
    }
    return `[${label}] ${r.kind}：${r.err}`;
  };
  const detail = [
    "Rust 版与 JS 版编译结果不一致，已拒绝运行！",
    "",
    await fmtSide("Rust-wasm", rs),
    "",
    await fmtSide("JS 对照", js),
  ].join("\n");
  throw new DualCompileMismatchError("Rust 版与 JS 版编译结果不一致，已拒绝运行", detail);
}

export async function runCOnChain({
  src,
  inputsStr = "",
  chainKey = "bsc",
  rpcUrl = null,
  app = "链上计算机",
  signal = null,
  onStatus = null,
}) {
  const cfg = CHAINS[chainKey] || CHAINS.bsc;
  const url = rpcUrl || cfg.rpc;
  const gasCap = rpcGasCap(chainKey, url);

  if (onStatus) onStatus("正在本机用 Rust-wasm 编译并与 JS 版逐字节对照…");
  const { code, codeHex, codeBytes, codeSha, verifyLine, rustMs, jsMs } = await compileOnly(src, { onStatus, signal });
  const inputs = parseInputs(inputsStr);
  const cdHex = inputs.map((x) => w256Hex(x)).join("");

  // 计算 calldata 0 / 非 0 字节
  let cdZero = 0;
  let cdNonZero = 0;
  for (let i = 0; i < cdHex.length; i += 2) {
    if (cdHex.slice(i, i + 2) === "00") cdZero++;
    else cdNonZero++;
  }

  const ov = {
    [WRAP]: { code: "0x" + WRAP_CODE },
    [INTERP]: { code: "0x" + codeHex },
    [EMPTY]: { code: "0x" + NOP_CODE },
  };
  const ovEmp = {
    [WRAP]: { code: "0x" + WRAP_CODE },
    [EMPTY]: { code: "0x" + NOP_CODE },
  };

  const tAll0 = performance.now();
  if (onStatus) onStatus(`${verifyLine}（${codeBytes} B）；已发出 1/2（链号、块号），在等 ${cfg.name} 节点…`);
  const t1 = performance.now();
  const { results: [cidH, latestH], reqBytes: b1 } = await rpcBatch(
    url,
    [["eth_chainId", []], ["eth_blockNumber", []]],
    { signal }
  );
  const cid = Number(BigInt(cidH));
  if (cid !== cfg.chainId) {
    throw new Error(`节点链号 ${cid} 与 ${cfg.name}（${cfg.chainId}）不符，停止`);
  }
  recordTelemetry({
    app,
    action: "runc:链号/块号",
    chain: cfg.name,
    rpc: url,
    block: Number(BigInt(latestH)),
    reqBytes: b1,
    execGas: null,
    ms: performance.now() - t1,
    ok: true,
  });

  let back = 2;
  let blkNum = 0;
  let res2 = null;
  let b2 = 0;
  let ms2 = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    blkNum = Math.max(0, Number(BigInt(latestH)) - back);
    const blkHex = "0x" + blkNum.toString(16);
    if (onStatus) onStatus(`已发出 2/2：在块 #${blkNum.toLocaleString("en-US")} 上核空地址、跑程序、跑校准，在等节点…`);
    const t2 = performance.now();
    try {
      const r = await rpcBatch(
        url,
        [
          ["eth_getCode", [WRAP, blkHex]],
          ["eth_getCode", [INTERP, blkHex]],
          ["eth_getCode", [EMPTY, blkHex]],
          ["eth_call", callParams(INTERP, cdHex, gasCap, ov, blkHex)],
          ["eth_call", callParams(EMPTY, "", gasCap, ovEmp, blkHex)],
        ],
        { signal, noSpace: attempt === 0 }
      );
      res2 = r.results;
      b2 = r.reqBytes;
      ms2 = performance.now() - t2;
      break;
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      const msg = String(err?.message || err);
      if ((msg.includes("header not found") || msg.includes("missing trie node")) && attempt < 3) {
        back += 2;
        continue;
      }
      recordTelemetry({
        app,
        action: "runc:执行",
        chain: cfg.name,
        rpc: url,
        block: blkNum,
        reqBytes: 0,
        execGas: null,
        ms: performance.now() - t2,
        ok: false,
        note: msg.slice(0, 80),
      });
      throw err;
    }
  }

  for (let i = 0; i < 3; i++) {
    if (res2[i] !== "0x" && res2[i] !== "0x0") {
      throw new Error(`覆盖地址链上有代码（槽 ${i}），停止`);
    }
  }

  const p1 = parseWrapRet(res2[3]);
  const p0 = parseWrapRet(res2[4]);
  if (!p1.ok) {
    recordTelemetry({
      app,
      action: "runc:执行",
      chain: cfg.name,
      rpc: url,
      block: blkNum,
      reqBytes: b2,
      execGas: null,
      ms: ms2,
      ok: false,
      note: "CALL 未成（可能超 gas 或异常）",
    });
    throw new Error(`程序那次调用没成（给了 ${gasCap.toLocaleString("en-US")} gas，可能死循环或超出上限）`);
  }

  const execGas = p1.d - p0.d;
  recordTelemetry({
    app,
    action: "runc:执行",
    chain: cfg.name,
    rpc: url,
    block: blkNum,
    reqBytes: b2,
    execGas,
    ms: ms2,
    ok: true,
    note: `${codeBytes}B 字节码（Rust+JS一致）`,
  });

  const retHex32 = p1.rHex.slice(0, 64).padEnd(64, "0");
  const retUnsigned = BigInt("0x" + retHex32);
  const retSigned = retUnsigned >= (1n << 255n) ? retUnsigned - (1n << 256n) : retUnsigned;

  return {
    retUnsigned,
    retSigned,
    retHex: "0x" + retHex32,
    execGas,
    codeBytes,
    codeSha,
    codeHex,
    verifyLine,
    rustMs,
    jsMs,
    inputs: inputs.map((x) => x.toString()),
    calldataZero: cdZero,
    calldataNonZero: cdNonZero,
    chain: cfg.name,
    chainId: cid,
    rpc: url,
    block: blkNum,
    reqBytes: b1 + b2,
    seconds: Number(((performance.now() - tAll0) / 1000).toFixed(2)),
  };
}
