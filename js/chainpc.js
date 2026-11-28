// 链上计算机执行器：浏览器里用 minc.js 把 C 子集编译成 EVM 字节码，再通过只读 eth_call 在真链上运行
import {
  CHAINS, WRAP, INTERP, EMPTY, WRAP_CODE, NOP_CODE,
  rpcGasCap, rpcBatch, callParams, parseWrapRet, hexFromBytes, w256Hex, recordTelemetry,
} from "./rpc.js";
import { compileC } from "./minc.js";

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

export async function compileOnly(src) {
  const code = compileC(src);
  const codeHex = hexFromBytes(code);
  const codeSha = await sha256Hex(code);
  return { code, codeHex, codeBytes: code.length, codeSha };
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

  if (onStatus) onStatus("正在本机用 minc.js 编译成 EVM 字节码…");
  const { code, codeHex, codeBytes, codeSha } = await compileOnly(src);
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
  if (onStatus) onStatus(`已编出 ${codeBytes} 字节；已发出 1/2（链号、块号），在等 ${cfg.name} 节点…`);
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
    note: `${codeBytes}B 字节码`,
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
