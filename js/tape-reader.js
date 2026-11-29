// 纯只读多节点 .tape 链上站读取器（直接连公链公开只读 RPC，不经网关、无钱包、无签名、无交易）
// 安全规则：
//   1. 每次读链强制 >=2 家互不相干运营方节点返回逐字节一致
//   2. 链上非零 SHA-256 逐文件校验，不符即拒显
//   3. 单站内存缓存硬上限 64 MB，超限立即停止拉取并照实提示
//   4. 仅允许站长自有站点 bsc:282.732.tape 读取其核对过的 frameOrigins，其它站一律为 []

export const TAPE_CHAINS = {
  bsc: {
    key: "bsc",
    name: "BNB Chain",
    chainId: 56,
    factory: "0x68224f668083c29e9800be2a646d42d18cedf7e2",
    opener: "0x021745de2f42a7839d96f2d3634d0294487d81f1",
    registry: "0xd006ffdd5ae313b17729621a00999cd3c71ce5e6",
    rpcs: [
      { url: "https://bsc-dataseed.bnbchain.org", operator: "nodereal" },
      { url: "https://bsc-rpc.publicnode.com", operator: "allnodes" },
      { url: "https://bsc-mainnet.public.blastapi.io", operator: "alchemy" },
      { url: "https://bsc.drpc.org", operator: "drpc" },
    ],
  },
  xlayer: {
    key: "xlayer",
    name: "X Layer",
    chainId: 196,
    factory: "0x1f09daefa827f02cbb40967cc91b259763760761",
    opener: "0x536add8f30f03b69f6fbf29d425a816a0dc50106",
    registry: "0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6",
    rpcs: [
      { url: "https://rpc.xlayer.tech", operator: "okx" },
      { url: "https://xlayer-mainnet.rpc.sentio.xyz", operator: "sentio" },
      { url: "https://xlayer.drpc.org", operator: "drpc" },
      { url: "https://196.rpc.thirdweb.com", operator: "thirdweb" },
    ],
  },
  base: {
    key: "base",
    name: "Base",
    chainId: 8453,
    factory: "0x1f09daefa827f02cbb40967cc91b259763760761",
    opener: "0x536add8f30f03b69f6fbf29d425a816a0dc50106",
    registry: "0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6",
    rpcs: [
      { url: "https://base-rpc.publicnode.com", operator: "allnodes" },
      { url: "https://mainnet.base.org", operator: "coinbase" },
      { url: "https://base.drpc.org", operator: "drpc" },
      { url: "https://1rpc.io/base", operator: "1rpc" },
    ],
  },
};

// 仅对站长自己的 282.732.tape 允许从其经核对的清单放开 frame-src；别人的链上站一律不许嵌任何 https 站
export const OWNER_EMBED_ALLOWED_SITE_KEY = "bsc:282.732.tape";
export const MAX_SITE_CACHE_BYTES = 64 * 1024 * 1024; // 64 MB 单站缓存硬上限

const SEL = {
  cpuAt: "0x4bc7cbbd",
  accountOf: "0x0c1905e5",
  pathCount: "0xb554782b",
  pathsRange: "0xb056072c",
  fallbackPath: "0xa76c7713",
  fileInfo: "0x6c609107",
  read: "0xccaa7afb",
  readRange: "0x15a4cae2",
};

const RANGE_BYTES = 96 * 1024;
const TE = new TextEncoder();
const TD = new TextDecoder("utf-8");

const hexOf = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
const bytesOfHex = (hex) => {
  const s = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const encUint = (n) => BigInt(n).toString(16).padStart(64, "0");
const encAddr = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const encStrTail = (str) => {
  const b = TE.encode(str);
  const pad = (32 - (b.length % 32)) % 32;
  return encUint(b.length) + hexOf(b) + "00".repeat(pad);
};

const readU256 = (u8, off) => {
  let v = 0n;
  for (let i = 0; i < 32; i++) v = (v << 8n) | BigInt(u8[off + i]);
  return v;
};
const readAddr = (u8, off) => "0x" + hexOf(u8.subarray(off + 12, off + 32));
const readDynBytes = (u8, headOff) => {
  const ptr = Number(readU256(u8, headOff));
  const len = Number(readU256(u8, ptr));
  return u8.subarray(ptr + 32, ptr + 32 + len);
};
const readDynString = (u8, headOff) => TD.decode(readDynBytes(u8, headOff));
const readStringArray = (u8) => {
  const ptr = Number(readU256(u8, 0));
  const count = Number(readU256(u8, ptr));
  const base = ptr + 32;
  const arr = [];
  for (let i = 0; i < count; i++) {
    const rel = Number(readU256(u8, base + i * 32));
    const sPtr = base + rel;
    const len = Number(readU256(u8, sPtr));
    arr.push(TD.decode(u8.subarray(sPtr + 32, sPtr + 32 + len)));
  }
  return arr;
};

export function parseTapeTarget(raw) {
  let s = String(raw || "").trim();
  if (!s) throw new Error("请输入链上站地址，例如 tape://1.2.416.tape/、282.732.tape 或 1-2-416");

  let hash = "";
  const hashIdx = s.indexOf("#");
  if (hashIdx >= 0) {
    hash = s.slice(hashIdx);
    s = s.slice(0, hashIdx);
  }
  const qIdx = s.indexOf("?");
  if (qIdx >= 0) s = s.slice(0, qIdx);

  if (/^tape:\/\//i.test(s)) {
    s = s.slice(7);
  } else if (/^https?:\/\//i.test(s)) {
    let u;
    try { u = new URL(s); } catch { throw new Error(`无法解析网址：${raw}`); }
    const m = u.hostname.toLowerCase().match(/^(\d+(?:-\d+){1,2})\.tapekit\.org$/);
    if (!m) throw new Error(`不是受支持的链上站地址：${raw}`);
    s = m[1].replace(/-/g, ".") + u.pathname;
  }

  const slashIdx = s.indexOf("/");
  let host = (slashIdx >= 0 ? s.slice(0, slashIdx) : s).trim().toLowerCase();
  let path = slashIdx >= 0 ? s.slice(slashIdx) : "/";
  if (!path.startsWith("/")) path = "/" + path;

  host = host.replace(/\.tapekit\.org$/, "").replace(/\.tape$/, "");
  if (/^\d+(?:-\d+){1,2}$/.test(host)) host = host.replace(/-/g, ".");

  const parts = host.split(".").filter(Boolean);
  let chain, tokenId, cpu, canonical;
  if (parts.length === 2 && parts.every((p) => /^\d+$/.test(p))) {
    chain = TAPE_CHAINS.bsc;
    tokenId = BigInt(parts[0]);
    cpu = BigInt(parts[1]);
    canonical = `${parts[0]}.${parts[1]}.tape`;
  } else if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    const area = Number(parts[1]);
    chain = area === 2 ? TAPE_CHAINS.xlayer : area === 3 ? TAPE_CHAINS.base : null;
    if (!chain) throw new Error(`不支持的区号 ${area}（目前支持 BSC 无区号、X Layer 区号 2、Base 区号 3）`);
    tokenId = BigInt(parts[0]);
    cpu = BigInt(parts[2]);
    canonical = `${parts[0]}.${area}.${parts[2]}.tape`;
  } else {
    throw new Error(`无法识别的链上站地址：${raw}（示例：tape://1.2.416.tape/、282.732.tape、1-2-416）`);
  }

  const siteKey = `${chain.key}:${canonical}`;
  const displayUrl = `tape://${canonical}${path}${hash}`;
  return { chain, tokenId, cpu, canonical, siteKey, path, hash, displayUrl };
}

export function isTapeLikeUrl(url) {
  const s = String(url || "").trim();
  return /^tape:\/\//i.test(s) || /^https?:\/\/\d+(?:-\d+){1,2}\.tapekit\.org(\/|$|#|\?)/i.test(s);
}

async function sha256Hex(u8) {
  const digest = await crypto.subtle.digest("SHA-256", u8);
  return "0x" + hexOf(new Uint8Array(digest));
}

export function guessMime(p) {
  const ext = p.split(".").pop()?.toLowerCase() || "";
  return (
    {
      html: "text/html; charset=utf-8",
      htm: "text/html; charset=utf-8",
      js: "text/javascript; charset=utf-8",
      mjs: "text/javascript; charset=utf-8",
      css: "text/css; charset=utf-8",
      json: "application/json; charset=utf-8",
      svg: "image/svg+xml",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      ico: "image/x-icon",
      woff2: "font/woff2",
      woff: "font/woff",
      mp4: "video/mp4",
      webm: "video/webm",
      mp3: "audio/mpeg",
      ogg: "audio/ogg",
      vtt: "text/vtt; charset=utf-8",
      wasm: "application/wasm",
      gz: "application/gzip",
      bin: "application/octet-stream",
    }[ext] || "application/octet-stream"
  );
}

export class TapeSiteSession {
  constructor(parsed, { onProgress, faultInjector, maxCacheBytes = MAX_SITE_CACHE_BYTES } = {}) {
    this.parsed = parsed;
    this.chain = parsed.chain;
    this.onProgress = onProgress || (() => {});
    this.faultInjector = faultInjector || null;
    this.maxCacheBytes = maxCacheBytes;

    this.container = null;
    this.fallbackPath = "";
    this.totalPathCount = 0;
    this.rawPathMap = new Map();
    this.fileCache = new Map();
    this.cachedBytes = 0;
    this.cacheLimitHit = false;
    this.inFlight = new Map();
    this.nodePenalties = new Map();

    this.stats = {
      chain: this.chain.name,
      rpcCalls: 0,
      bytesRead: 0,
      nodesUsed: new Set(),
      rateLimits: 0,
      failovers: 0,
      nodeErrors: [],
      quorumChecks: 0,
      hashChecks: 0,
      verifiedOk: false,
      firstPaintMs: 0,
    };
  }

  dispose() {
    this.fileCache.clear();
    this.inFlight.clear();
    this.cachedBytes = 0;
  }

  getSnapshotStats() {
    return {
      chain: this.chain.name,
      rpcCalls: this.stats.rpcCalls,
      bytesRead: this.stats.bytesRead,
      nodesUsed: [...this.stats.nodesUsed],
      rateLimits: this.stats.rateLimits,
      failovers: this.stats.failovers,
      nodeErrors: this.stats.nodeErrors.length,
      nodeErrorList: this.stats.nodeErrors.slice(-6),
      quorumChecks: this.stats.quorumChecks,
      hashChecks: this.stats.hashChecks,
      filesLoaded: this.fileCache.size,
      totalFiles: this.totalPathCount,
      cachedBytes: this.cachedBytes,
      maxCacheBytes: this.maxCacheBytes,
      cacheLimitHit: this.cacheLimitHit,
      verifiedOk: this.stats.verifiedOk,
      firstPaintMs: this.stats.firstPaintMs,
    };
  }

  orderedDistinctNodes() {
    const scored = [...this.chain.rpcs].sort(
      (a, b) => (this.nodePenalties.get(a.url) || 0) - (this.nodePenalties.get(b.url) || 0)
    );
    const primary = [];
    const seenOp = new Set();
    for (const n of scored) {
      if (!seenOp.has(n.operator)) {
        seenOp.add(n.operator);
        primary.push(n);
      }
    }
    const rest = scored.filter((n) => !primary.includes(n));
    return [...primary, ...rest];
  }

  async singleEthCall(node, to, data, signal) {
    this.stats.rpcCalls++;
    if (this.faultInjector) {
      const pre = this.faultInjector({ phase: "before", node, to, data });
      if (pre instanceof Error) throw pre;
    }
    const reqBody = JSON.stringify({
      jsonrpc: "2.0",
      id: this.stats.rpcCalls,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 14000);
    const onOuterAbort = () => ac.abort();
    if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
    try {
      const resp = await fetch(node.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: reqBody,
        signal: ac.signal,
      });
      const text = await resp.text();
      this.stats.bytesRead += text.length;
      if (resp.status === 429) {
        this.stats.rateLimits++;
        this.nodePenalties.set(node.url, (this.nodePenalties.get(node.url) || 0) + 2);
        throw new Error(`429 限流（${new URL(node.url).host}）`);
      }
      if (!resp.ok) {
        this.nodePenalties.set(node.url, (this.nodePenalties.get(node.url) || 0) + 1);
        throw new Error(`HTTP ${resp.status}（${new URL(node.url).host}）`);
      }
      const obj = JSON.parse(text);
      if (obj.error) {
        if (/rate|limit|too many|429/i.test(String(obj.error.message || ""))) {
          this.stats.rateLimits++;
          this.nodePenalties.set(node.url, (this.nodePenalties.get(node.url) || 0) + 2);
        } else {
          this.nodePenalties.set(node.url, (this.nodePenalties.get(node.url) || 0) + 1);
        }
        throw new Error(`节点返回错误：${obj.error.message || JSON.stringify(obj.error)}`);
      }
      if (typeof obj.result !== "string" || !obj.result.startsWith("0x")) {
        throw new Error(`节点返回格式异常（${new URL(node.url).host}）`);
      }
      this.stats.nodesUsed.add(`${new URL(node.url).host}(${node.operator})`);
      let resHex = obj.result.toLowerCase();
      if (this.faultInjector) {
        const out = this.faultInjector({ phase: "after", node, to, data, result: resHex });
        if (out instanceof Error) throw out;
        if (typeof out === "string") resHex = out;
      }
      return resHex;
    } catch (e) {
      if (e?.name !== "AbortError") {
        this.nodePenalties.set(node.url, (this.nodePenalties.get(node.url) || 0) + 1);
      }
      throw e;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onOuterAbort);
    }
  }

  async quorumEthCall(to, data, label, signal) {
    const ordered = this.orderedDistinctNodes();
    const answers = [];
    const opsAnswered = new Set();

    const firstBatch = ordered.slice(0, 2);
    const settled = await Promise.allSettled(
      firstBatch.map((n) => this.singleEthCall(n, to, data, signal).then((val) => ({ node: n, val })))
    );
    for (const r of settled) {
      if (r.status === "fulfilled") {
        answers.push(r.value);
        opsAnswered.add(r.value.node.operator);
      } else {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        this.stats.nodeErrors.push(`${label}: ${r.reason?.message || r.reason}`);
      }
    }

    if (opsAnswered.size < 2) {
      for (const n of ordered.slice(2)) {
        if (opsAnswered.size >= 2) break;
        if (opsAnswered.has(n.operator)) continue;
        this.stats.failovers++;
        try {
          const val = await this.singleEthCall(n, to, data, signal);
          answers.push({ node: n, val });
          opsAnswered.add(n.operator);
        } catch (e) {
          if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
          this.stats.nodeErrors.push(`${label}: ${e?.message || e}`);
        }
      }
    }

    if (opsAnswered.size === 0) {
      this.stats.verifiedOk = false;
      throw new Error(
        `${this.chain.name} 全部 ${this.chain.rpcs.length} 个公开节点均无法连通（${label}），请检查网络或稍后重试。最近错误：${this.stats.nodeErrors.slice(-2).join("；")}`
      );
    }
    if (opsAnswered.size < 2) {
      this.stats.verifiedOk = false;
      throw new Error(
        `双节点核对失败（${label}）：${this.chain.name} 可用独立节点不足 2 家（仅 1 家响应，已拒绝展示未核对数据）。错误：${this.stats.nodeErrors.slice(-2).join("；")}`
      );
    }

    const firstVal = answers[0].val;
    for (let i = 1; i < answers.length; i++) {
      if (answers[i].val !== firstVal) {
        this.stats.verifiedOk = false;
        throw new Error(
          `多节点返回不一致（${label}）：${new URL(answers[0].node.url).host} 与 ${new URL(answers[i].node.url).host} 结果冲突，已拒绝显示！`
        );
      }
    }
    this.stats.quorumChecks++;
    this.stats.verifiedOk = true;
    return bytesOfHex(firstVal);
  }

  async ensureDirectory(signal) {
    if (this.container) return;
    const { chain, tokenId, cpu } = this.parsed;

    this.onProgress(`解析处理器 #${cpu}（双独立节点核对）…`);
    const cpuRaw = await this.quorumEthCall(chain.factory, SEL.cpuAt + encUint(cpu), "cpuAt", signal);
    const circuits = readAddr(cpuRaw, 0);

    this.onProgress(`定位链上容器 #${tokenId}@${cpu}…`);
    const acctRaw = await this.quorumEthCall(
      chain.opener,
      SEL.accountOf + encAddr(circuits) + encUint(tokenId),
      "accountOf",
      signal
    );
    this.container = readAddr(acctRaw, 0);

    this.onProgress("按需读取目录索引…");
    const [countRaw, fbRaw] = await Promise.all([
      this.quorumEthCall(chain.registry, SEL.pathCount + encAddr(this.container), "pathCount", signal),
      this.quorumEthCall(chain.registry, SEL.fallbackPath + encAddr(this.container), "fallbackPath", signal),
    ]);
    this.totalPathCount = Number(readU256(countRaw, 0));
    this.fallbackPath = readDynString(fbRaw, 0);
    if (this.totalPathCount === 0) {
      throw new Error("链上容器内没有站点文件（pathCount = 0）");
    }

    const ranges = [];
    for (let off = 0; off < this.totalPathCount; off += 100) {
      const lim = Math.min(100, this.totalPathCount - off);
      ranges.push(
        this.quorumEthCall(
          chain.registry,
          SEL.pathsRange + encAddr(this.container) + encUint(off) + encUint(lim),
          `pathsRange(${off})`,
          signal
        ).then(readStringArray)
      );
    }
    const pages = await Promise.all(ranges);
    for (const rawPath of pages.flat()) {
      const norm = rawPath.replace(/^\/+/, "");
      if (!this.rawPathMap.has(norm) || !rawPath.startsWith("/")) {
        this.rawPathMap.set(norm, rawPath);
      }
    }
  }

  resolveEntryPath(reqPath) {
    const clean = decodeURIComponent(String(reqPath || "/")).replace(/^\/+/, "");
    const candidates = [];
    if (!clean || clean.endsWith("/")) candidates.push(clean + "index.html");
    else candidates.push(clean, clean + "/index.html");
    if (this.fallbackPath) candidates.push(this.fallbackPath.replace(/^\/+/, ""));
    candidates.push("index.html");

    for (const c of candidates) {
      if (this.rawPathMap.has(c)) return c;
    }
    for (const k of this.rawPathMap.keys()) {
      if (/\.html?$/i.test(k)) return k;
    }
    return [...this.rawPathMap.keys()][0];
  }

  hasFile(normPath) {
    return this.rawPathMap.has(normPath);
  }

  async readFile(normPath, signal) {
    const clean = String(normPath || "").replace(/^\/+/, "");
    if (this.fileCache.has(clean)) return this.fileCache.get(clean);
    if (this.inFlight.has(clean)) return this.inFlight.get(clean);

    const rawPath = this.rawPathMap.get(clean);
    if (!rawPath) throw new Error(`链上容器内不存在文件：${clean}`);

    const task = (async () => {
      const infoData = SEL.fileInfo + encAddr(this.container) + encUint(64) + encStrTail(rawPath);
      const infoRaw = await this.quorumEthCall(this.chain.registry, infoData, `fileInfo(${clean})`, signal);
      const size = Number(readU256(infoRaw, 0));
      const contentType = readDynString(infoRaw, 32) || guessMime(clean);
      const expectedSha = "0x" + hexOf(infoRaw.subarray(64, 96));

      // 单站内存缓存硬上限检查（默认 64 MB）
      if (this.cachedBytes + size > this.maxCacheBytes) {
        this.cacheLimitHit = true;
        const capMb = (this.maxCacheBytes / (1024 * 1024)).toFixed(1);
        const curMb = (this.cachedBytes / (1024 * 1024)).toFixed(2);
        const fileMb = (size / (1024 * 1024)).toFixed(2);
        throw new Error(
          `单站缓存已达上限（${capMb} MB）：当前已用 ${curMb} MB，文件 ${clean} 需 ${fileMb} MB，已停止继续拉取以保护内存。`
        );
      }

      let fileBytes;
      if (size <= RANGE_BYTES) {
        const rdData = SEL.read + encAddr(this.container) + encUint(64) + encStrTail(rawPath);
        const rdRaw = await this.quorumEthCall(this.chain.registry, rdData, `read(${clean})`, signal);
        fileBytes = readDynBytes(rdRaw, 0);
      } else {
        const offsets = [];
        for (let off = 0; off < size; off += RANGE_BYTES) {
          offsets.push([off, Math.min(RANGE_BYTES, size - off)]);
        }
        const chunks = await mapPool(offsets, 3, async ([off, len]) => {
          const rrData =
            SEL.readRange + encAddr(this.container) + encUint(128) + encUint(off) + encUint(len) + encStrTail(rawPath);
          const rrRaw = await this.quorumEthCall(this.chain.registry, rrData, `readRange(${clean}@${off})`, signal);
          return readDynBytes(rrRaw, 0);
        });
        const merged = new Uint8Array(size);
        let pos = 0;
        for (const ch of chunks) {
          merged.set(ch, pos);
          pos += ch.length;
        }
        fileBytes = merged.subarray(0, pos);
      }

      if (fileBytes.length !== size) {
        this.stats.verifiedOk = false;
        throw new Error(`文件长度不一致（${clean}）：链上声明 ${size} B，实读 ${fileBytes.length} B`);
      }

      const zeroHash = "0x" + "00".repeat(32);
      if (expectedSha !== zeroHash) {
        const actualSha = await sha256Hex(fileBytes);
        if (actualSha !== expectedSha) {
          this.stats.verifiedOk = false;
          throw new Error(`SHA-256 校验失败（${clean}）：链上与实算不符`);
        }
        this.stats.hashChecks++;
      }

      const fileObj = { path: clean, contentType, size, sha256: expectedSha, bytes: fileBytes };
      this.fileCache.set(clean, fileObj);
      this.cachedBytes += fileBytes.length;
      return fileObj;
    })();

    this.inFlight.set(clean, task);
    try {
      return await task;
    } finally {
      this.inFlight.delete(clean);
    }
  }

  async loadPageOnDemand(reqPath, signal) {
    const t0 = performance.now();
    await this.ensureDirectory(signal);

    const entry = this.resolveEntryPath(reqPath);
    const entryDir = dirOf(entry);
    this.onProgress(`按需读取入口页：${entry}（容器共 ${this.totalPathCount} 个文件）…`);
    const entryFile = await this.readFile(entry, signal);
    const entryText = TD.decode(entryFile.bytes);

    const queue = [];
    const queued = new Set([entry]);
    const enqueue = (ref, fromDir) => {
      const p = resolvePathInContainer(ref, fromDir, this.rawPathMap);
      if (p && !queued.has(p)) {
        queued.add(p);
        queue.push(p);
      }
    };

    const doc = new DOMParser().parseFromString(entryText, "text/html");
    doc.querySelectorAll("script[src]").forEach((el) => enqueue(el.getAttribute("src"), entryDir));
    doc.querySelectorAll('link[rel~="stylesheet"][href], link[rel="modulepreload"][href]').forEach((el) =>
      enqueue(el.getAttribute("href"), entryDir)
    );
    doc.querySelectorAll("script[type=module]:not([src])").forEach((el) => {
      extractJsImports(el.textContent || "").forEach((spec) => enqueue(spec, entryDir));
    });

    // 仅对站长自己的 282.732.tape 预读 desk.pack.gz 以提取已核对清单里的 frameOrigins
    const isOwnerSite = this.parsed.siteKey === OWNER_EMBED_ALLOWED_SITE_KEY;
    if (isOwnerSite && this.rawPathMap.has("desk.pack.gz") && /desk\.pack\.gz/.test(entryText)) {
      enqueue("desk.pack.gz", entryDir);
    }

    const upfrontFiles = [entryFile];
    while (queue.length > 0) {
      const batch = queue.splice(0, 6);
      this.onProgress(`按需拉取依赖（已读 ${upfrontFiles.length} / 总 ${this.totalPathCount}）：${batch[0]}…`);
      const fetched = await mapPool(batch, 4, (p) => this.readFile(p, signal));
      for (const f of fetched) {
        upfrontFiles.push(f);
        const fDir = dirOf(f.path);
        if (isJsFile(f.path, f.contentType)) {
          extractJsImports(TD.decode(f.bytes)).forEach((spec) => enqueue(spec, fDir));
        } else if (isCssFile(f.path, f.contentType)) {
          extractCssRefs(TD.decode(f.bytes)).forEach((ref) => enqueue(ref, fDir));
        }
      }
    }

    // 严格规则：只有站长自己的 282.732.tape 才允许提取其核对过的 frameOrigins；其它任何站一律返回 []
    let allowedFrameOrigins = [];
    if (isOwnerSite) {
      const packFile = upfrontFiles.find((f) => f.path === "desk.pack.gz");
      if (packFile) allowedFrameOrigins = await extractVerifiedPackFrameOrigins(packFile.bytes);
    }

    this.stats.firstPaintMs = Math.round(performance.now() - t0);
    return {
      canonical: this.parsed.canonical,
      siteKey: this.parsed.siteKey,
      chain: this.chain.name,
      container: this.container,
      entry,
      entryDir,
      upfrontFiles,
      knownPaths: [...this.rawPathMap.keys()],
      allowedFrameOrigins,
      elapsedMs: this.stats.firstPaintMs,
      stats: this.getSnapshotStats(),
    };
  }
}

export async function extractVerifiedPackFrameOrigins(gzBytes) {
  try {
    if (typeof DecompressionStream === "undefined") return [];
    const ds = new DecompressionStream("gzip");
    const ab = await new Response(new Blob([gzBytes]).stream().pipeThrough(ds)).arrayBuffer();
    const pkg = JSON.parse(TD.decode(new Uint8Array(ab)));
    const origins = new Set();
    const collect = (obj) => {
      if (!obj || typeof obj !== "object") return;
      if (obj.owner === "community") return;
      const list =
        obj.frameOrigins ||
        obj.network?.frameOrigins ||
        obj.permissions?.frameOrigins ||
        obj.capabilities?.frameOrigins;
      if (Array.isArray(list)) {
        for (const raw of list) {
          try {
            const u = new URL(String(raw));
            if (u.protocol === "https:" && u.origin === raw.replace(/\/+$/, "")) {
              origins.add(u.origin);
            }
          } catch {}
        }
      }
    };
    if (pkg.manifests && typeof pkg.manifests === "object") Object.values(pkg.manifests).forEach(collect);
    if (Array.isArray(pkg.catalog)) pkg.catalog.forEach(collect);
    return [...origins].slice(0, 16);
  } catch {
    return [];
  }
}

function dirOf(p) {
  const idx = p.lastIndexOf("/");
  return idx >= 0 ? p.slice(0, idx + 1) : "";
}
function isJsFile(path, type) {
  return /\.(m?js)$/i.test(path) || /javascript|ecmascript/i.test(type || "");
}
function isCssFile(path, type) {
  return /\.css$/i.test(path) || /text\/css/i.test(type || "");
}
function resolvePathInContainer(ref, fromDir, rawPathMap) {
  const s = String(ref || "").trim();
  if (!s || /^(https?:|blob:|data:|#|mailto:|tel:|javascript:)/i.test(s)) return null;
  try {
    const u = new URL(s, "https://tape-site.invalid/" + fromDir);
    if (u.origin !== "https://tape-site.invalid") return null;
    let p = decodeURIComponent(u.pathname).replace(/^\/+/, "");
    if (!p || p.endsWith("/")) p += "index.html";
    return rawPathMap.has(p) ? p : null;
  } catch {
    return null;
  }
}
function extractJsImports(src) {
  const specs = [];
  const re = /(?:\bimport\s*\(\s*|\bfrom\s*|\bimport\s+)(["'])([^"'\n]+)\1/g;
  let m;
  while ((m = re.exec(src))) {
    if (/^(\.{1,2}\/|\/)/.test(m[2])) specs.push(m[2]);
  }
  return specs;
}
function extractCssRefs(src) {
  const refs = [];
  const r1 = /url\(\s*(["']?)([^"')]+)\1\s*\)/g;
  const r2 = /@import\s+(["'])([^"']+)\1/g;
  let m;
  while ((m = r1.exec(src))) refs.push(m[2]);
  while ((m = r2.exec(src))) refs.push(m[2]);
  return refs;
}
async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}
