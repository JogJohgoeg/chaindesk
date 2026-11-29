// 浏览器版链上语言模型推理引擎：逐项照 chainllm.py 改写
// 支持两个模型：
// - bard（吟游诗人 TC16I001，972,800 三值权重，SWAR 16x16，整数 Viterbi 分词 + W8 防重复规则）
// - stories260k（26 万参数 per-row INT8，SWAR 11x23，512 词 BPE）

import {
  CHAINS, WRAP, INTERP, EMPTY, WRAP_CODE, NOP_CODE,
  rpcGasCap, rpcBatch, callParams, parseWrapRet, hexFromBytes, w256Hex, recordTelemetry,
} from "./rpc.js";
import { fetchBytesWithRetry, isGzipBytes } from "./retry.js";

export const MODEL_META = {
  bard: {
    id: "bard",
    label: "吟游诗人（Bard · 三值芯片同款）",
    short: "吟游诗人",
    binPath: "./models/bard_evm.bin",
    tokPath: "./models/bard_tok.json",
    desc: "972,800 三值权重 + E8 头，SWAR 16×16，约 2.02 MiB，含 W8 防重复规则",
    maxPromptTokens: 31,
  },
  stories260k: {
    id: "stories260k",
    label: "stories260K（Karpathy · MIT）",
    short: "stories260K",
    binPath: "./models/stories260k_evm.bin",
    tokPath: "./models/tok512.bin",
    desc: "26 万参数 per-row INT8，SWAR 11×23，约 823 KiB，速度更快",
    maxPromptTokens: 48,
  },
};

const loadedCache = new Map();

export function getLoadedModel(modelId) {
  return loadedCache.get(modelId) || null;
}

// ---- stories260K BPE 分词（照 chainllm.py load_tok_stories / encode_bpe）----
export function parseTokStories(buf, vocabSize = 512) {
  const raw = new Uint8Array(buf);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const dec = new TextDecoder("utf-8", { fatal: false });
  let off = 4;
  const vocab = [];
  const scores = [];
  for (let i = 0; i < vocabSize; i++) {
    const sc = dv.getFloat32(off, true);
    const ln = dv.getInt32(off + 4, true);
    off += 8;
    vocab.push(dec.decode(raw.subarray(off, off + ln)));
    off += ln;
    scores.push(sc);
  }
  return { vocab, scores };
}

export function encodeBpe(text, vocab, scores) {
  const vmap = new Map();
  for (let i = 0; i < vocab.length; i++) vmap.set(vocab[i], i);
  const out = [1]; // BOS
  if (text) {
    if (vmap.has(" ")) out.push(vmap.get(" "));
    for (const ch of text) {
      out.push(vmap.has(ch) ? vmap.get(ch) : ch.codePointAt(0) + 3);
    }
    while (true) {
      let bestSc = -1e10;
      let bestId = -1;
      let bestI = -1;
      for (let i = 0; i < out.length - 1; i++) {
        const m = vocab[out[i]] + vocab[out[i + 1]];
        if (vmap.has(m)) {
          const id = vmap.get(m);
          if (scores[id] > bestSc) {
            bestSc = scores[id];
            bestId = id;
            bestI = i;
          }
        }
      }
      if (bestI === -1) break;
      out[bestI] = bestId;
      out.splice(bestI + 1, 1);
    }
  }
  return out;
}

// ---- 吟游诗人整数 Viterbi 分词 + W8 防重复规则（照 chainllm.py）----
export function encodeBard(text, tok) {
  const clean = text.replace(/ +/g, " ").replace(/^ +| +$/g, "");
  if (!clean) return [1];
  const s = Array.from("▁" + clean.replace(/ /g, "▁"));
  const n = s.length;
  const best = new Array(n + 1).fill(null);
  const back = new Array(n + 1).fill(null);
  best[0] = 0;
  const pieces = tok.pieces;
  const piecesArr = tok._piecesArr || (tok._piecesArr = pieces.map((p) => Array.from(p)));
  const scores = tok.scores;
  const unk = tok.unknown;

  for (let i = 0; i < n; i++) {
    if (best[i] === null) continue;
    let single = false;
    for (let pid = 4; pid < piecesArr.length; pid++) {
      const p = piecesArr[pid];
      const plen = p.length;
      if (plen === 1 && p[0] === s[i]) single = true;
      if (i + plen <= n) {
        let match = true;
        for (let j = 0; j < plen; j++) {
          if (s[i + j] !== p[j]) { match = false; break; }
        }
        if (match) {
          const end = i + plen;
          const sc = best[i] + scores[pid];
          if (best[end] === null || sc > best[end]) {
            best[end] = sc;
            back[end] = [i, pid];
          }
        }
      }
    }
    if (!single) {
      const sc = best[i] + unk;
      if (best[i + 1] === null || sc > best[i + 1]) {
        best[i + 1] = sc;
        back[i + 1] = [i, 3];
      }
    }
  }
  const ids = [];
  let i = n;
  while (i > 0) {
    const [prev, pid] = back[i];
    ids.push(pid);
    i = prev;
  }
  ids.reverse();
  const dedup = [];
  for (let idx = 0; idx < ids.length; idx++) {
    if (ids[idx] !== 3 || idx === 0 || ids[idx - 1] !== 3) dedup.push(ids[idx]);
  }
  return [1, ...dedup];
}

export function decodeBardPieces(pieces, ids) {
  let s = "";
  for (const i of ids) {
    if (i > 3) s += pieces[i];
  }
  return s.replace(/▁/g, " ");
}

export function bardPieceText(pieces, pid) {
  if (pid <= 2) return "";
  if (pid === 3) return " ⁇ ";
  return pieces[pid].replace(/▁/g, " ");
}

export function w8Words(text) {
  return text.toLowerCase().match(/[a-z0-9']+/g) || [];
}

function arrEq(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function w8Forbidden(before, after) {
  const w = w8Words(after);
  if (w.length < 16 || arrEq(w8Words(before), w)) return false;
  const tail = w.slice(w.length - 8);
  for (let i = 0; i < w.length - 8; i++) {
    let same = true;
    for (let j = 0; j < 8; j++) {
      if (w[i + j] !== tail[j]) { same = false; break; }
    }
    if (same) return true;
  }
  return false;
}

export function pickBardW8(logits, pieces, opening, genIds, useW8 = true, eos = 2, unk = 3, tryK = 40) {
  const idxs = [];
  for (let i = 0; i < logits.length; i++) {
    if (i !== unk) idxs.push(i);
  }
  idxs.sort((a, b) => (logits[b] - logits[a]) || (a - b));
  const order = idxs.slice(0, tryK);
  if (!useW8) return { pick: order[0], intervened: false, waived: false };

  const before = opening + decodeBardPieces(pieces, genIds);
  let pick = null;
  for (const p of order) {
    if (p === eos || !w8Forbidden(before, opening + decodeBardPieces(pieces, [...genIds, p]))) {
      pick = p;
      break;
    }
  }
  let waived = false;
  if (pick === null) {
    pick = order[0];
    waived = true;
  }
  return { pick, intervened: pick !== order[0], waived };
}

export function unpackRes(w0) {
  const M64 = (1n << 64n) - 1n;
  const S63 = 1n << 63n;
  const S64 = 1n << 64n;
  const best = Number((w0 >> 128n) & M64);
  let bv = (w0 >> 64n) & M64;
  if (bv >= S63) bv -= S64;
  let chk = w0 & M64;
  if (chk >= S63) chk -= S64;
  return { best, bv: Number(bv), chk: Number(chk) };
}

export function unpackLogits192(packedWords) {
  const out = [];
  for (const w of packedWords) {
    for (let lane = 0; lane < 8; lane++) {
      let v = Number((w >> BigInt(lane * 32)) & 0xffffffffn);
      if (v >= 0x80000000) v -= 0x100000000;
      out.push(v);
    }
  }
  return out;
}

async function sha256Hex(bytes, strict = false) {
  if (globalThis.crypto?.subtle) {
    const dig = await crypto.subtle.digest("SHA-256", bytes);
    return hexFromBytes(new Uint8Array(dig));
  }
  if (strict) {
    throw new Error("浏览器不支持 WebCrypto SHA-256，无法核对模型指纹，已拒绝运行");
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

function decodeBase64Bytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function fetchAndVerifyAsset(spec, label, { onRetry = null, signal = null } = {}) {
  let rawBytes;
  if (spec.inlineB64) {
    rawBytes = decodeBase64Bytes(spec.inlineB64);
  } else {
    const isCross = /^https?:\/\//i.test(spec.url);
    const { bytes } = await fetchBytesWithRetry(spec.url, {
      label,
      fetchInit: isCross ? { mode: "cors", credentials: "omit", cache: "no-cache" } : { cache: "no-cache" },
      validate: spec.gzip ? (b) => (isGzipBytes(b) ? null : "返回内容不是有效的 gzip 压缩包") : null,
      onRetry,
      signal,
    });
    rawBytes = bytes;
  }
  if (spec.gzip) {
    rawBytes = await gunzipBytes(rawBytes);
  }
  const gotSha = await sha256Hex(rawBytes, Boolean(spec.sha256));
  if (spec.sha256 && gotSha !== spec.sha256.toLowerCase()) {
    throw new Error(`${label} SHA-256 核对失败（期望 ${spec.sha256.slice(0, 12)}…，实得 ${gotSha.slice(0, 12)}…），已拒绝运行`);
  }
  return { bytes: rawBytes, sha256: gotSha };
}

export async function loadModel(modelId, { onRetry = null, signal = null } = {}) {
  if (loadedCache.has(modelId)) return loadedCache.get(modelId);
  const meta = MODEL_META[modelId];
  if (!meta) throw new Error(`未知模型：${modelId}`);

  const packCfg = globalThis.__CHAINDESK_PACK__?.modelConfig?.[modelId];
  const binSpec = packCfg?.bin || { url: meta.binPath, gzip: false, sha256: "" };
  const tokSpec = packCfg?.tok || { url: meta.tokPath, gzip: false, sha256: "" };

  const t0 = performance.now();
  const [binAsset, tokAsset] = await Promise.all([
    fetchAndVerifyAsset(binSpec, `${meta.short}模型包`, { onRetry, signal }),
    fetchAndVerifyAsset(tokSpec, `${meta.short}分词表`, { onRetry, signal }),
  ]);

  const codeBytes = binAsset.bytes;
  const codeHex = "0x" + hexFromBytes(codeBytes);
  const codeSha = binAsset.sha256;

  let tok;
  if (modelId === "bard") {
    tok = JSON.parse(new TextDecoder("utf-8").decode(tokAsset.bytes));
  } else {
    tok = parseTokStories(
      tokAsset.bytes.buffer.slice(tokAsset.bytes.byteOffset, tokAsset.bytes.byteOffset + tokAsset.bytes.byteLength),
      512
    );
  }

  const entry = {
    id: modelId,
    meta,
    codeBytesLen: codeBytes.length,
    codeHex,
    codeSha,
    tokSha: tokAsset.sha256,
    verified: Boolean(binSpec.sha256 && tokSpec.sha256),
    sourceMode: packCfg?.mode || "local",
    tok,
    loadMs: Math.round(performance.now() - t0),
  };
  loadedCache.set(modelId, entry);
  return entry;
}

export async function generateOnChain({
  modelId = "bard",
  prompt = "Once upon a time",
  maxTokens = 16,
  chainKey = "bsc",
  rpcUrl = null,
  useW8 = true,
  app = "吟游诗人",
  signal = null,
  onStatus = null,
  onToken = null,
}) {
  const isBard = modelId === "bard";
  const cfg = CHAINS[chainKey] || CHAINS.bsc;
  const url = rpcUrl || cfg.rpc;
  const gasCap = rpcGasCap(chainKey, url);

  if (onStatus) onStatus(`正在装载 ${MODEL_META[modelId].short} 模型字节码…`);
  const model = await loadModel(modelId, { onRetry: onStatus, signal });

  const ptoks = isBard
    ? encodeBard(prompt, model.tok)
    : encodeBpe(prompt, model.tok.vocab, model.tok.scores);

  if (ptoks.length > model.meta.maxPromptTokens) {
    throw new Error(`开头过长（当前 ${ptoks.length} 词片，上限 ${model.meta.maxPromptTokens}）`);
  }

  const ov = {
    [WRAP]: { code: "0x" + WRAP_CODE },
    [INTERP]: { code: model.codeHex },
    [EMPTY]: { code: "0x" + NOP_CODE },
  };
  const ovEmp = {
    [WRAP]: { code: "0x" + WRAP_CODE },
    [EMPTY]: { code: "0x" + NOP_CODE },
  };

  if (onStatus) onStatus(`已发出：核对 ${cfg.name} 链号与块号，在等节点…`);
  const tHead = performance.now();
  const { results: headRes, reqBytes: headBytes } = await rpcBatch(
    url,
    [["eth_chainId", []], ["eth_blockNumber", []]],
    { signal }
  );
  const cid = Number(BigInt(headRes[0]));
  if (cid !== cfg.chainId) {
    throw new Error(`节点链号 ${cid} 与 ${cfg.name}（${cfg.chainId}）不符，停止`);
  }
  recordTelemetry({
    app,
    action: "核链号/块号",
    chain: cfg.name,
    rpc: url,
    block: Number(BigInt(headRes[1])),
    reqBytes: headBytes,
    execGas: null,
    ms: performance.now() - tHead,
    ok: true,
  });

  async function pinAndCheck(latestHex) {
    const blkNum = Math.max(0, Number(BigInt(latestHex)) - 2);
    const blkHex = "0x" + blkNum.toString(16);
    const tC = performance.now();
    const { results: codes, reqBytes } = await rpcBatch(
      url,
      [WRAP, INTERP, EMPTY].map((a) => ["eth_getCode", [a, blkHex]]),
      { signal }
    );
    for (let i = 0; i < 3; i++) {
      if (codes[i] !== "0x" && codes[i] !== "0x0") {
        throw new Error(`覆盖地址链上有代码，停止`);
      }
    }
    recordTelemetry({
      app,
      action: "核空地址",
      chain: cfg.name,
      rpc: url,
      block: blkNum,
      reqBytes,
      execGas: null,
      ms: performance.now() - tC,
      ok: true,
    });
    return { blkHex, blkNum, ts: Date.now() };
  }

  let pinned = await pinAndCheck(headRes[1]);
  const blocksUsed = [pinned.blkNum];

  async function runStep(inputsWords, stepLabel) {
    const cdHex = inputsWords.map((x) => w256Hex(x)).join("");
    for (let retry = 0; retry < 3; retry++) {
      if (Date.now() - pinned.ts > 45_000) {
        const { results: [latH] } = await rpcBatch(url, [["eth_blockNumber", []]], { signal });
        pinned = await pinAndCheck(latH);
        if (!blocksUsed.includes(pinned.blkNum)) blocksUsed.push(pinned.blkNum);
      }
      const pCall = callParams(INTERP, cdHex, gasCap, ov, pinned.blkHex);
      const pEmp = callParams(EMPTY, "", gasCap, ovEmp, pinned.blkHex);
      const t0 = performance.now();
      try {
        const { results: [r1h, r0h], reqBytes } = await rpcBatch(
          url,
          [["eth_call", pCall], ["eth_call", pEmp]],
          { signal, timeoutMs: 90_000 }
        );
        const dtMs = performance.now() - t0;
        const p1 = parseWrapRet(r1h);
        const p0 = parseWrapRet(r0h);
        if (!(p1.ok && p0.ok && p1.rHex.length >= 64)) {
          throw new Error(`只读调用未完成（ok1=${p1.ok} ok0=${p0.ok}，可能超 gas 上限 ${gasCap.toLocaleString("en-US")}）`);
        }
        const words = [];
        for (let off = 0; off + 64 <= p1.rHex.length; off += 64) {
          words.push(BigInt("0x" + p1.rHex.slice(off, off + 64)));
        }
        const { best, bv, chk } = unpackRes(words[0]);
        const execGas = p1.d - p0.d;
        recordTelemetry({
          app,
          action: stepLabel,
          chain: cfg.name,
          rpc: url,
          block: pinned.blkNum,
          reqBytes,
          execGas,
          ms: dtMs,
          ok: true,
        });

        if (isBard) {
          if (words.length < 25) throw new Error(`bard 回包不足 25 字（got ${words.length}）`);
          const logits = unpackLogits192(words.slice(1, 25));
          return {
            tok: best,
            logit: bv,
            chk,
            logits,
            kvNew: words.slice(25),
            execGas,
            seconds: Number((dtMs / 1000).toFixed(2)),
            reqBytes,
            block: pinned.blkNum,
          };
        }
        return {
          tok: best,
          logit: bv,
          chk,
          kvNew: words.slice(1),
          execGas,
          seconds: Number((dtMs / 1000).toFixed(2)),
          reqBytes,
          block: pinned.blkNum,
        };
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        const msg = String(err?.message || err);
        if ((msg.includes("header not found") || msg.includes("missing trie node")) && retry < 2) {
          const { results: [latH] } = await rpcBatch(url, [["eth_blockNumber", []]], { signal });
          pinned = await pinAndCheck(latH);
          if (!blocksUsed.includes(pinned.blkNum)) blocksUsed.push(pinned.blkNum);
          continue;
        }
        recordTelemetry({
          app,
          action: stepLabel,
          chain: cfg.name,
          rpc: url,
          block: pinned.blkNum,
          reqBytes: 0,
          execGas: null,
          ms: performance.now() - t0,
          ok: false,
          note: msg.slice(0, 80),
        });
        throw err;
      }
    }
    throw new Error("连续重试未成功");
  }

  const tAll0 = performance.now();
  let kvCache = [];
  let pos = 0;
  const chunk = isBard ? (gasCap <= 60_000_000 ? 2 : 8) : 8;

  async function prefillSeq(seq, labelPrefix) {
    kvCache = [];
    pos = 0;
    let gSum = 0;
    let sSum = 0;
    let lastR = null;
    let batchIdx = 0;
    while (pos < seq.length) {
      batchIdx += 1;
      const batch = seq.slice(pos, pos + chunk);
      const wordsIn = isBard
        ? [pos, batch.length, ...batch, ...kvCache]
        : [1, pos, batch.length, ...batch, ...kvCache];
      if (onStatus) {
        onStatus(`已发出：${labelPrefix}（${pos + 1}..${pos + batch.length}/${seq.length} 词片），在等 ${cfg.name} 节点…`);
      }
      const r = await runStep(wordsIn, `${labelPrefix}#${batchIdx}`);
      for (const w of r.kvNew) kvCache.push(w);
      pos += batch.length;
      gSum += r.execGas;
      sSum += r.seconds;
      lastR = r;
    }
    return { lastR, gSum, sSum };
  }

  let ctx = [...ptoks];
  const { lastR: firstStep, gSum: prefillGas, sSum: prefillS } = await prefillSeq(ctx, `${model.meta.short}预填`);

  const genLogs = [];
  const genIds = [];
  const genText = [];
  let w8Intervened = 0;
  let w8Waived = 0;
  let windowDrops = 0;

  for (let step = 1; step <= maxTokens; step++) {
    if (signal?.aborted) break;
    let r, stepGas, stepS, kind;
    let droppedHere = false;

    if (step === 1) {
      r = firstStep;
      stepGas = prefillGas;
      stepS = Number(prefillS.toFixed(2));
      kind = "prefill";
    } else if (isBard && ctx.length >= 32) {
      ctx = ctx.slice(16);
      windowDrops += 1;
      droppedHere = true;
      const ref = await prefillSeq(ctx, `${model.meta.short}滑窗重填`);
      r = ref.lastR;
      stepGas = ref.gSum;
      stepS = Number(ref.sSum.toFixed(2));
      kind = "window_refill";
    } else {
      const lastTok = ctx[ctx.length - 1];
      const wordsIn = isBard
        ? [pos, 1, lastTok, ...kvCache]
        : [1, pos, 1, lastTok, ...kvCache];
      if (onStatus) onStatus(`已发出：算第 ${step}/${maxTokens} 个词，在等 ${cfg.name} 节点…`);
      r = await runStep(wordsIn, `${model.meta.short}第${step}词`);
      for (const w of r.kvNew) kvCache.push(w);
      pos += 1;
      stepGas = r.execGas;
      stepS = r.seconds;
      kind = "decode";
    }

    let nextTok, piece, info;
    if (isBard) {
      const picked = pickBardW8(r.logits, model.tok.pieces, prompt, genIds, useW8);
      nextTok = picked.pick;
      if (picked.intervened) w8Intervened += 1;
      if (picked.waived) w8Waived += 1;
      if (nextTok === 2) break; // EOS
      piece = bardPieceText(model.tok.pieces, nextTok);
      info = {
        step,
        tok: nextTok,
        piece,
        logit: r.logits[nextTok],
        topTok: r.tok,
        topLogit: r.logit,
        chk: r.chk,
        execGas: stepGas,
        seconds: stepS,
        reqBytes: r.reqBytes,
        block: r.block,
        chain: cfg.name,
        kind,
        w8Intervened: picked.intervened,
        w8Waived: picked.waived,
        droppedHere,
      };
    } else {
      nextTok = r.tok;
      if (nextTok === 1 || nextTok === 2) break;
      piece = model.tok.vocab[nextTok];
      info = {
        step,
        tok: nextTok,
        piece,
        logit: r.logit,
        chk: r.chk,
        execGas: stepGas,
        seconds: stepS,
        reqBytes: r.reqBytes,
        block: r.block,
        chain: cfg.name,
        kind,
        droppedHere: false,
      };
    }

    genIds.push(nextTok);
    ctx.push(nextTok);
    genLogs.push(info);
    genText.push(piece);
    if (onToken) onToken(info, genText.join(""));
  }

  const totalSeconds = Number(((performance.now() - tAll0) / 1000).toFixed(2));
  const totalExecGas = genLogs.reduce((s, x) => s + x.execGas, 0);
  const decLogs = genLogs.filter((x) => x.kind === "decode");
  const avgDecodeGas = decLogs.length ? Math.round(decLogs.reduce((s, x) => s + x.execGas, 0) / decLogs.length) : 0;

  return {
    modelId,
    prompt,
    promptTokens: ptoks,
    generated: genText.join(""),
    fullText: prompt + genText.join(""),
    generatedTokenIds: genIds,
    steps: genLogs,
    totalExecGas,
    prefillExecGas: prefillGas,
    avgDecodeGas,
    totalSeconds,
    chain: cfg.name,
    chainId: cid,
    rpc: url,
    blocks: blocksUsed,
    w8Intervened,
    w8Waived,
    windowDrops,
  };
}
