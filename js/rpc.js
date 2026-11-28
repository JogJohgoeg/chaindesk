// 只读 JSON-RPC 客户端 + 礼貌限速 + 资源监视遥测
// 不连钱包、不签名、不发交易；只发只读 eth_call / eth_blockNumber / eth_chainId / eth_getCode

export const WRAP   = "0x000000000000000000000000000000000000a11a";
export const INTERP = "0x00000000000000000000000000000000000c0de1";
export const EMPTY  = "0x000000000000000000000000000000000000d00d";
export const FROM   = "0x00000000000000000000000000000000000c0FFE";
export const PROBE  = "0x000000000000000000000000000000000000c0de";

// 与 chainllm.py / chainpc.py / 教科书一致的 51B 计量套子
export const WRAP_CODE = "602036038060206000376000355a60006000846000855afa5a9060205290036000523d6040523d600060603e3d6060016000f3";
export const NOP_CODE = "00";
// GAS PUSH1 0 MSTORE PUSH1 32 PUSH1 0 RETURN
export const GASPROBE_CODE = "5a60005260206000f3";
// 正控 5,000 gas：1,000 对 PUSH1 0 POP + STOP
export const POS_CODE = "600050".repeat(1000) + "00";
export const POS_GAS = 5000;

export const CHAINS = {
  bsc: {
    key: "bsc",
    name: "BSC",
    chainId: 56,
    rpc: "https://bsc-dataseed.bnbchain.org",
    rpcs: [
      "https://bsc-dataseed.bnbchain.org",
      "https://bsc-dataseed1.bnbchain.org",
      "https://bsc-dataseed2.bnbchain.org",
      "https://bsc-rpc.publicnode.com",
    ],
    gas: 550_000_000,
  },
  xlayer: {
    key: "xlayer",
    name: "X Layer",
    chainId: 196,
    rpc: "https://rpc.xlayer.tech",
    rpcs: ["https://rpc.xlayer.tech"],
    gas: 50_000_000,
  },
};

export const RPC_GAS = {
  "https://bsc-dataseed.bnbchain.org": 550_000_000,
  "https://bsc-dataseed1.bnbchain.org": 550_000_000,
  "https://bsc-dataseed2.bnbchain.org": 550_000_000,
  "https://bsc-rpc.publicnode.com": 50_000_000,
  "https://rpc.xlayer.tech": 50_000_000,
};

export function rpcGasCap(chainKey, rpcUrl) {
  const c = CHAINS[chainKey] || CHAINS.bsc;
  const u = rpcUrl || c.rpc;
  return Math.min(c.gas, RPC_GAS[u] || c.gas);
}

const OPERATORS = [
  ["bsc-dataseed", "bnbchain"],
  ["xlayer.tech", "okx"],
  ["publicnode", "allnodes"],
];

function operatorOf(url) {
  for (const [k, op] of OPERATORS) {
    if (url.includes(k)) return op;
  }
  return url;
}

// 串行队列 + 每家运营方至少隔 2 秒，对节点客气、不并发猛打
const opTail = new Map();
const opLastTs = new Map();

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("已停止", "AbortError"));
    const id = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException("已停止", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function enqueueOperator(url, fn) {
  const op = operatorOf(url);
  const prev = opTail.get(op) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  opTail.set(op, next);
  return next;
}

// 全局状态与资源监视日志
export const rpcState = {
  chainKey: "bsc",
  rpcUrl: CHAINS.bsc.rpc,
  chainId: null,
  block: null,
  measuredGasCap: null,
  posCtlGas: null,
  connected: false,
  busyCount: 0,
  totalExecGas: 0,
  totalRequests: 0,
  totalReqBytes: 0,
  history: [], // 每次调用一行，供资源监视器显示
  bootLog: [],
};

const listeners = new Set();
export function subscribeRpc(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emitRpcState() {
  for (const fn of listeners) {
    try { fn(rpcState); } catch { /* ignore */ }
  }
}

let nextCallId = 1;
export function recordTelemetry(entry) {
  const rec = {
    id: nextCallId++,
    ts: Date.now(),
    app: entry.app || "系统",
    action: entry.action || "rpc",
    chain: entry.chain || CHAINS[rpcState.chainKey]?.name || rpcState.chainKey,
    rpc: entry.rpc || rpcState.rpcUrl,
    block: entry.block ?? rpcState.block,
    reqBytes: entry.reqBytes || 0,
    execGas: entry.execGas ?? null,
    ms: Math.round(entry.ms || 0),
    ok: entry.ok !== false,
    note: entry.note || "",
  };
  rpcState.history.unshift(rec);
  if (rpcState.history.length > 300) rpcState.history.length = 300;
  rpcState.totalRequests += 1;
  rpcState.totalReqBytes += rec.reqBytes;
  if (typeof rec.execGas === "number" && rec.execGas > 0) {
    rpcState.totalExecGas += rec.execGas;
  }
  if (typeof rec.block === "number" && rec.block > 0) {
    rpcState.block = rec.block;
  }
  emitRpcState();
  return rec;
}

export function setActiveChain(chainKey, rpcUrl) {
  const c = CHAINS[chainKey];
  if (!c) return;
  rpcState.chainKey = chainKey;
  rpcState.rpcUrl = rpcUrl || c.rpc;
  emitRpcState();
}

export function hexFromBytes(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, "0");
  }
  return s;
}

export function bytesFromHex(hex) {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function w256Hex(x) {
  const MASK = (1n << 256n) - 1n;
  const v = BigInt(x) & MASK;
  return v.toString(16).padStart(64, "0");
}

export function callParams(target, cdHexNo0x, gas, overrides, blockHex) {
  const addrClean = target.replace(/^0x/, "").toLowerCase().padStart(40, "0");
  const data = "0x" + "0".repeat(24) + addrClean + cdHexNo0x;
  const ov = { ...overrides, [FROM]: { code: "0x" } };
  return [{ from: FROM, to: WRAP, data, gas: "0x" + gas.toString(16) }, blockHex, ov];
}

export function parseWrapRet(hexStr) {
  const h = hexStr.startsWith("0x") ? hexStr.slice(2) : hexStr;
  if (h.length < 192) {
    return { d: 0, ok: false, rHex: "" };
  }
  const d = Number(BigInt("0x" + h.slice(0, 64)));
  const ok = BigInt("0x" + h.slice(64, 128)) === 1n;
  const n = Number(BigInt("0x" + h.slice(128, 192)));
  const rHex = h.slice(192, 192 + n * 2);
  return { d, ok, rHex };
}

export async function rpcBatch(url, calls, { timeoutMs = 90_000, minSpaceMs = 2000, signal, noSpace = false } = {}) {
  const body = JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params })));
  const reqBytes = new TextEncoder().encode(body).length;
  const backoffs = [3000, 6000, 12000];

  return enqueueOperator(url, async () => {
    const op = operatorOf(url);
    rpcState.busyCount += 1;
    emitRpcState();
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (signal?.aborted) throw new DOMException("已停止", "AbortError");
        const last = opLastTs.get(op) || 0;
        const dt = Date.now() - last;
        if ((!noSpace || attempt > 0) && last > 0 && dt < minSpaceMs) {
          await sleep(minSpaceMs - dt, signal);
        }
        opLastTs.set(op, Date.now());

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(new Error("请求超时")), timeoutMs);
        const onOuterAbort = () => ctrl.abort(new DOMException("已停止", "AbortError"));
        signal?.addEventListener("abort", onOuterAbort, { once: true });

        let resp;
        try {
          resp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: ctrl.signal,
          });
        } catch (err) {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onOuterAbort);
          if (signal?.aborted) throw new DOMException("已停止", "AbortError");
          if (attempt < 2) {
            await sleep(2000 * (attempt + 1), signal);
            continue;
          }
          throw new Error(`连不上节点（${err?.message || err}）`);
        }
        clearTimeout(timer);
        signal?.removeEventListener("abort", onOuterAbort);

        if (resp.status === 429 && attempt < 3) {
          await sleep(backoffs[attempt], signal);
          continue;
        }
        if (!resp.ok) {
          const txt = (await resp.text().catch(() => "")).slice(0, 160);
          let hint = "";
          if ((resp.status === 413 || resp.status === 503) && reqBytes > 950_000) {
            hint = `（请求 ${(reqBytes / 1024).toFixed(0)} KiB 可能超过该节点上限，请改用 BSC 官方节点或 X Layer）`;
          }
          throw new Error(`HTTP ${resp.status}: ${txt}${hint}`);
        }
        const out = await resp.json();
        if (!Array.isArray(out) || out.length !== calls.length) {
          throw new Error(`节点未返回批量列表（期望 ${calls.length} 项）`);
        }
        const byId = new Map();
        for (const item of out) {
          if (item && typeof item === "object") byId.set(item.id, item);
        }
        const results = [];
        for (let i = 0; i < calls.length; i++) {
          const o = byId.get(i);
          if (!o || (!("result" in o) && !("error" in o))) {
            throw new Error(`批量响应缺少第 ${i} 项（${calls[i][0]}）`);
          }
          if ("error" in o) {
            const em = typeof o.error === "object" ? (o.error.message || JSON.stringify(o.error)) : String(o.error);
            throw new Error(`${calls[i][0]} 节点回错：${em}`);
          }
          results.push(o.result);
        }
        return { results, reqBytes };
      }
      throw new Error("节点限速（429），重试 3 次后停止");
    } finally {
      rpcState.busyCount = Math.max(0, rpcState.busyCount - 1);
      emitRpcState();
    }
  });
}

// 开机自检：连节点、核链号、取块号、核空槽、量只读 gas 上限 + 5,000 gas 正控
export async function probeNode(chainKey, rpcUrl, { app = "开机自检", onLine } = {}) {
  const cfg = CHAINS[chainKey] || CHAINS.bsc;
  const url = rpcUrl || cfg.rpc;
  const wantGas = rpcGasCap(chainKey, url);

  const t0 = performance.now();
  const { results: r1, reqBytes: b1 } = await rpcBatch(
    url,
    [["eth_chainId", []], ["eth_blockNumber", []]],
    { noSpace: true, timeoutMs: 25_000 }
  );
  const ms1 = performance.now() - t0;
  const cid = Number(BigInt(r1[0]));
  const latest = Number(BigInt(r1[1]));
  if (cid !== cfg.chainId) {
    throw new Error(`节点链号 ${cid} 与 ${cfg.name}（${cfg.chainId}）不符`);
  }
  const blk = Math.max(0, latest - 2);
  const blkHex = "0x" + blk.toString(16);

  recordTelemetry({
    app,
    action: "连节点/取块号",
    chain: cfg.name,
    rpc: url,
    block: blk,
    reqBytes: b1,
    execGas: null,
    ms: ms1,
    ok: true,
    note: `chainId=${cid}`,
  });

  if (onLine) onLine(`已连 ${cfg.name}（chainId=${cid}），最新块 #${latest.toLocaleString("en-US")}，钉块 #${blk.toLocaleString("en-US")}（${Math.round(ms1)} ms）`, "ok");

  // 第 2 批：核 3 个覆盖空地址 + 量节点给多少 gas（GASPROBE）+ 正控 5,000 gas
  const ovPos = {
    [WRAP]: { code: "0x" + WRAP_CODE },
    [INTERP]: { code: "0x" + POS_CODE },
    [EMPTY]: { code: "0x" + NOP_CODE },
  };
  const ovEmp = {
    [WRAP]: { code: "0x" + WRAP_CODE },
    [EMPTY]: { code: "0x" + NOP_CODE },
  };
  const t1 = performance.now();
  const { results: r2, reqBytes: b2 } = await rpcBatch(
    url,
    [
      ["eth_getCode", [WRAP, blkHex]],
      ["eth_getCode", [INTERP, blkHex]],
      ["eth_getCode", [EMPTY, blkHex]],
      ["eth_call", [{ from: FROM, to: PROBE, gas: "0x" + wantGas.toString(16) }, blkHex, { [PROBE]: { code: "0x" + GASPROBE_CODE }, [FROM]: { code: "0x" } }]],
      ["eth_call", callParams(INTERP, "", wantGas, ovPos, blkHex)],
      ["eth_call", callParams(EMPTY, "", wantGas, ovEmp, blkHex)],
    ],
    { noSpace: true, timeoutMs: 30_000 }
  );
  const ms2 = performance.now() - t1;

  for (let i = 0; i < 3; i++) {
    if (r2[i] !== "0x" && r2[i] !== "0x0") {
      throw new Error(`覆盖地址链上有代码（槽 ${i}），停止`);
    }
  }
  const granted = Number(BigInt(r2[3]));
  const p1 = parseWrapRet(r2[4]);
  const p0 = parseWrapRet(r2[5]);
  const posGas = p1.ok && p0.ok ? (p1.d - p0.d) : null;

  rpcState.chainKey = chainKey;
  rpcState.rpcUrl = url;
  rpcState.chainId = cid;
  rpcState.block = blk;
  rpcState.measuredGasCap = granted;
  rpcState.posCtlGas = posGas;
  rpcState.connected = true;

  recordTelemetry({
    app,
    action: "量gas上限+正控",
    chain: cfg.name,
    rpc: url,
    block: blk,
    reqBytes: b2,
    execGas: posGas,
    ms: ms2,
    ok: posGas === POS_GAS,
    note: `实得 ${granted.toLocaleString("en-US")} gas；正控 ${posGas}`,
  });

  if (onLine) {
    onLine(`量得节点只读 gas：请求 ${wantGas.toLocaleString("en-US")} → 实得 ${granted.toLocaleString("en-US")}（+${(21000).toLocaleString("en-US")} 起步约 ${(granted + 21000).toLocaleString("en-US")}，${Math.round(ms2)} ms）`, "ok");
    onLine(`计量尺正控：${posGas === POS_GAS ? `5,000 gas 精确通过` : `异常（${posGas}）`}；3 个覆盖地址均为空`, posGas === POS_GAS ? "ok" : "warn");
  }

  return { chainId: cid, block: blk, latest, granted, posGas, ms: ms1 + ms2 };
}
