// 21nand system 内置软件：链上浏览器（纯只读、直接连公链公开节点、不经网关、不连钱包）
// 三项安全与资源约束：
//   1. 框内再嵌 https 子站仅对站长自有站 bsc:282.732.tape（经双节点+SHA-256 核对的清单）开放，其它站一律 frame-src blob:
//   2. 切站与关窗主动释放旧站 blob URL 与文件缓存；单站内存缓存硬上限 64 MB，超限照实提示
//   3. 限制最多 1 层嵌套：若当前 21nand system 已跑在隔离沙箱内，禁止再嵌套打开链上浏览器

import { escHtml } from "../../js/net.js";
import {
  parseTapeTarget,
  isTapeLikeUrl,
  TapeSiteSession,
  OWNER_EMBED_ALLOWED_SITE_KEY,
  MAX_SITE_CACHE_BYTES,
} from "../../js/tape-reader.js";

const APP_ID = "tapebrowser";
const GUEST_LS_PREFIX = `chaindesk:app:${APP_ID}:guest::`;
const SANDBOX_SRC = "./apps/tapebrowser/sandbox.html";

const MAX_KEY_LEN = 256;
const MAX_VAL_LEN = 64 * 1024;
const MAX_KEYS_PER_SITE = 200;
const MAX_SITE_BYTES = 256 * 1024;

const ALLOWED_MSG_TYPES = new Set([
  "sandbox-ready",
  "site-rendered",
  "render-error",
  "guest-error",
  "need-file",
  "storage-op",
  "nav-internal",
  "nav-hash",
  "nav-tape",
  "open-external",
  "disposed",
  "neg-control-result",
  "channel-neg-control-sent",
]);

function readGuestLocalBucket(siteKey) {
  try {
    const raw = window.localStorage.getItem(GUEST_LS_PREFIX + siteKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === "string" && typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeGuestLocalBucket(siteKey, obj) {
  const json = JSON.stringify(obj);
  if (json.length > MAX_SITE_BYTES) return false;
  try {
    window.localStorage.setItem(GUEST_LS_PREFIX + siteKey, json);
    return true;
  } catch {
    return false;
  }
}

function createRateLimiter() {
  const buckets = new Map();
  return function allow(bucketName, maxCount, windowMs) {
    const now = performance.now();
    let arr = buckets.get(bucketName);
    if (!arr) {
      arr = [];
      buckets.set(bucketName, arr);
    }
    while (arr.length && now - arr[0] > windowMs) arr.shift();
    if (arr.length >= maxCount) return false;
    arr.push(now);
    return true;
  };
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function mountApp(container, { win, opts }) {
  // 改动 3：防止浏览器自己嵌自己无限套娃（限最多 1 层）
  const curDepth = Number(globalThis.__TAPE_SANDBOX_DEPTH__ || 0);
  if (window.origin === "null" || curDepth >= 1) {
    container.innerHTML = `
      <div class="site-card-wrap">
        <div class="site-card">
          <div class="site-card-head">
            <span class="site-card-glyph">链</span>
            <div>
              <h3>链上浏览器（已达嵌套上限）</h3>
              <div class="mono site-card-url">当前嵌套层数：${curDepth || 1} / 上限 1 层</div>
            </div>
          </div>
          <p class="site-card-desc">
            当前 21nand system 已经运行在链上浏览器的隔离沙箱内。为防止浏览器自己嵌自己造成无限套娃与内存耗尽，这里不再嵌套打开第二层链上浏览器。
          </p>
          <div class="about-warn">请回到外层「链上浏览器」地址栏输入要访问的 .tape 链上站。</div>
        </div>
      </div>
    `;
    return () => {};
  }

  container.innerHTML = `
    <div class="tbr-shell">
      <div class="tbr-bar">
        <div class="tbr-nav">
          <button type="button" class="btn-ghost btn-sm" id="tb-back" title="后退" disabled>←</button>
          <button type="button" class="btn-ghost btn-sm" id="tb-fwd" title="前进" disabled>→</button>
          <button type="button" class="btn-ghost btn-sm" id="tb-reload" title="强制刷新（重读链）">↻</button>
        </div>
        <input id="tb-addr" class="tbr-addr mono" type="text" value="tape://1.2.416.tape/" placeholder="输入 tape://名字/路径、名字.tape 或 1-2-416" autocomplete="off" spellcheck="false">
        <button type="button" class="btn btn-sm" id="tb-go">打开</button>
        <button type="button" class="btn-ghost btn-sm" id="tb-hud-btn" title="显示或隐藏读链遥测">遥测</button>
      </div>
      <div class="tbr-presets">
        <button type="button" class="q-chip" data-tb-site="tape://1.2.416.tape/">YouTape</button>
        <button type="button" class="q-chip" data-tb-site="tape://282.732.tape/">21nand</button>
        <button type="button" class="q-chip" data-tb-site="5878-0">达人休闲</button>
        <button type="button" class="q-chip" data-tb-site="10-2-6">SnapVault</button>
        <button type="button" class="q-chip" data-tb-site="2.2.168.tape">BEM-DRAW</button>
        <button type="button" class="q-chip" data-tb-site="1.2.300.tape">余烬世界</button>
        <span class="tbr-status" id="tb-status">纯只读 · 直连公开节点不经网关 · 无钱包</span>
      </div>
      <div class="tbr-stage-wrap">
        <div class="tbr-stage" id="tb-stage">
          <div class="tbr-welcome">
            <h4>链上站只读浏览器</h4>
            <p>直接从 BNB Chain、X Layer、Base 公开只读节点拉取 <code>.tape</code> 链上站并双独立节点核对 + SHA-256 校验，不经网关、不连钱包、页面运行在 <code>sandbox="allow-scripts"</code> 隔离框内。</p>
            <p class="dim">可点击上方快捷站，或输入 <code>tape://1.2.416.tape/</code>、<code>282.732.tape</code>、<code>5878-0</code>、<code>1-2-416</code> 回车打开。</p>
          </div>
        </div>
        <div class="tbr-hud hidden" id="tb-hud" aria-label="读链遥测">
          <div class="tbr-hud-head">
            <span>只读 eth_call 遥测 · sandbox="allow-scripts"</span>
            <button type="button" class="btn-ghost btn-sm" id="tb-hud-close">收起</button>
          </div>
          <div class="tbr-hud-body" id="tb-hud-body"></div>
          <pre class="tbr-guest-errs hidden" id="tb-guest-errs"></pre>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const addrInput = $("#tb-addr");
  const btnBack = $("#tb-back");
  const btnFwd = $("#tb-fwd");
  const btnReload = $("#tb-reload");
  const btnGo = $("#tb-go");
  const btnHud = $("#tb-hud-btn");
  const btnHudClose = $("#tb-hud-close");
  const statusEl = $("#tb-status");
  const stageEl = $("#tb-stage");
  const hudEl = $("#tb-hud");
  const hudBody = $("#tb-hud-body");
  const guestErrEl = $("#tb-guest-errs");

  const guestSessionMaps = new Map();
  const sessionCache = new Map(); // 仅保留当前活跃站点的 session，切站即释放旧站缓存
  const historyStack = [];
  let historyIdx = -1;

  let disposed = false;
  let currentCtrl = null;
  let currentFrame = null;
  let activeContext = null; // { win, siteKey, parsed, session, limiter }
  let guestErrors = [];
  let channelBlocked = [];
  let externalOpenedLog = [];
  let totalBlobsRevoked = 0;

  function getGuestSessionBucket(siteKey) {
    if (!guestSessionMaps.has(siteKey)) guestSessionMaps.set(siteKey, {});
    return guestSessionMaps.get(siteKey);
  }

  function applyGuestStorageOp(siteKey, area, op, key, value) {
    if (area !== "local" && area !== "session") return { ok: false, reason: "invalid-area" };
    if (op !== "set" && op !== "remove" && op !== "clear") return { ok: false, reason: "invalid-op" };
    const bucket = area === "local" ? readGuestLocalBucket(siteKey) : { ...getGuestSessionBucket(siteKey) };

    if (op === "clear") {
      if (area === "local") writeGuestLocalBucket(siteKey, {});
      else guestSessionMaps.set(siteKey, {});
      return { ok: true };
    }
    if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY_LEN) {
      return { ok: false, reason: "key-size-rejected" };
    }
    if (op === "remove") {
      delete bucket[key];
    } else {
      if (typeof value !== "string" || value.length > MAX_VAL_LEN) {
        return { ok: false, reason: "value-size-rejected" };
      }
      if (!(key in bucket) && Object.keys(bucket).length >= MAX_KEYS_PER_SITE) {
        return { ok: false, reason: "key-count-rejected" };
      }
      bucket[key] = value;
      if (JSON.stringify(bucket).length > MAX_SITE_BYTES) {
        return { ok: false, reason: "site-quota-rejected" };
      }
    }
    if (area === "local") {
      if (!writeGuestLocalBucket(siteKey, bucket)) return { ok: false, reason: "quota-write-failed" };
    } else {
      guestSessionMaps.set(siteKey, bucket);
    }
    return { ok: true };
  }

  function updateNavButtons() {
    btnBack.disabled = historyIdx <= 0;
    btnFwd.disabled = historyIdx < 0 || historyIdx >= historyStack.length - 1;
  }

  function updateHud(info) {
    const verifyHtml =
      info.verifiedOk === true
        ? `<span class="ok">✓ 双独立节点 + SHA-256 通过</span>`
        : info.verifiedOk === false
        ? `<span class="bad">✗ 核对未通过/已拒显</span>`
        : "—";
    const cacheStr =
      info.cachedBytes !== undefined
        ? `${fmtBytes(info.cachedBytes)} / ${fmtBytes(info.maxCacheBytes || MAX_SITE_CACHE_BYTES)}`
        : "—";
    hudBody.innerHTML = [
      `<div><span>站点 / 链</span><b>${escHtml(info.site || "—")} (${escHtml(info.chain || "—")})</b></div>`,
      `<div><span>核对状态</span><b>${verifyHtml}</b></div>`,
      `<div><span>独立节点</span><b>${escHtml((info.nodes || []).join(" / ") || "—")}</b></div>`,
      `<div><span>读链次数</span><b>${info.rpcCalls ?? 0} 次（双节点 ${info.quorumChecks ?? 0} 次）</b></div>`,
      `<div><span>按需流量</span><b>${fmtBytes(info.bytesRead ?? 0)}（已读 ${info.filesLoaded ?? 0}/${info.totalFiles ?? 0}，验哈希 ${info.hashChecks ?? 0}）</b></div>`,
      `<div><span>单站缓存</span><b>${escHtml(cacheStr)} · 已释 blob ${totalBlobsRevoked}</b></div>`,
      `<div><span>耗时/异常</span><b>${info.firstPaintMs ?? 0} ms · 限流 ${info.rateLimits ?? 0} · 切换 ${info.failovers ?? 0} · 通道拒 ${channelBlocked.length}</b></div>`,
    ].join("");
  }

  function refreshActiveHud() {
    if (!activeContext?.session) return;
    const st = activeContext.session.getSnapshotStats();
    updateHud({
      site: activeContext.parsed?.canonical,
      chain: st.chain,
      nodes: st.nodesUsed,
      rpcCalls: st.rpcCalls,
      quorumChecks: st.quorumChecks,
      bytesRead: st.bytesRead,
      filesLoaded: st.filesLoaded,
      totalFiles: st.totalFiles,
      hashChecks: st.hashChecks,
      cachedBytes: st.cachedBytes,
      maxCacheBytes: st.maxCacheBytes,
      firstPaintMs: st.firstPaintMs,
      rateLimits: st.rateLimits,
      failovers: st.failovers,
      verifiedOk: st.verifiedOk,
    });
  }

  function recordChannelBlock(reason, detail = "") {
    channelBlocked.push({ reason, detail: String(detail).slice(0, 120), at: Date.now() });
    if (channelBlocked.length > 300) channelBlocked.shift();
    refreshActiveHud();
  }

  // 改动 2：切站或关窗时主动通知旧沙箱释放全部 blob URL，并销毁旧站内存缓存
  function disposeCurrentFrame(keepSiteKey = null) {
    const oldWin = currentFrame?.contentWindow;
    if (oldWin) {
      try { oldWin.postMessage({ type: "dispose" }, "*"); } catch {}
    }
    for (const [k, sess] of [...sessionCache.entries()]) {
      if (k !== keepSiteKey) {
        try { sess.dispose(); } catch {}
        sessionCache.delete(k);
      }
    }
  }

  async function mountFreshSandbox(parsed, session) {
    const oldWin = currentFrame?.contentWindow;
    if (oldWin) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          window.removeEventListener("message", onDisp);
          resolve();
        };
        const onDisp = (ev) => {
          if (ev.source === oldWin && ev.origin === "null" && ev.data?.type === "disposed") finish();
        };
        const timer = setTimeout(finish, 80);
        window.addEventListener("message", onDisp);
        disposeCurrentFrame(parsed ? parsed.siteKey : null);
      });
    } else {
      disposeCurrentFrame(parsed ? parsed.siteKey : null);
    }
    stageEl.textContent = "";
    const ifr = document.createElement("iframe");
    ifr.className = "tbr-frame";
    // 严格仅给 allow-scripts，绝不给 allow-same-origin / allow-top-navigation / allow-popups / allow-forms
    ifr.setAttribute("sandbox", "allow-scripts");
    ifr.setAttribute("referrerpolicy", "no-referrer");
    ifr.title = "链上站隔离沙箱";
    ifr.src = SANDBOX_SRC;
    stageEl.appendChild(ifr);
    currentFrame = ifr;
    activeContext = {
      win: ifr.contentWindow,
      siteKey: parsed ? parsed.siteKey : "__neg_raw__",
      parsed: parsed || null,
      session: session || null,
      limiter: createRateLimiter(),
    };
    return ifr;
  }

  function waitSandboxReady(ifr, signal) {
    return new Promise((resolve, reject) => {
      const onMsg = (ev) => {
        if (ev.source === ifr.contentWindow && ev.origin === "null" && ev.data?.type === "sandbox-ready") {
          cleanup();
          resolve();
        }
      };
      const onAbort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
      const timer = setTimeout(() => { cleanup(); reject(new Error("隔离沙箱初始化超时")); }, 8000);
      function cleanup() {
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        if (signal) signal.removeEventListener("abort", onAbort);
      }
      window.addEventListener("message", onMsg);
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function onMessage(ev) {
    if (disposed || !activeContext || !currentFrame) return;
    if (ev.data?.type === "disposed" && ev.origin === "null" && typeof ev.data.revoked === "number") {
      totalBlobsRevoked += ev.data.revoked;
      refreshActiveHud();
      return;
    }
    if (ev.source !== currentFrame.contentWindow || ev.origin !== "null") return;

    const d = ev.data;
    if (!d || typeof d !== "object" || typeof d.type !== "string") {
      recordChannelBlock("malformed-message");
      return;
    }
    if (!ALLOWED_MSG_TYPES.has(d.type)) {
      recordChannelBlock("disallowed-type", d.type);
      return;
    }
    if (d.type !== "sandbox-ready" && d.type !== "neg-control-result" && d.type !== "channel-neg-control-sent") {
      if (!activeContext.limiter("all", 80, 1000)) {
        recordChannelBlock("rate-limit-global", d.type);
        return;
      }
    }

    const ctx = activeContext;

    if (d.type === "site-rendered") {
      statusEl.textContent = `已渲染：${ctx.parsed?.displayUrl || ""}（${String(d.title || "无标题").slice(0, 60)} · origin=null）`;
      refreshActiveHud();
      return;
    }
    if (d.type === "render-error") {
      statusEl.textContent = `沙箱渲染出错：${String(d.message || "").slice(0, 180)}`;
      return;
    }
    if (d.type === "guest-error") {
      guestErrors.push(String(d.message || "").slice(0, 300));
      guestErrEl.textContent = guestErrors.slice(-6).join("\n");
      guestErrEl.classList.remove("hidden");
      refreshActiveHud();
      return;
    }

    if (d.type === "storage-op") {
      if (!ctx.parsed) { recordChannelBlock("storage-no-site"); return; }
      if (!ctx.limiter("storage", 40, 1000)) { recordChannelBlock("rate-limit-storage", d.key); return; }
      if ("site" in d || "namespace" in d) {
        recordChannelBlock("spoofed-site-field-ignored", String(d.site || d.namespace));
        return;
      }
      const res = applyGuestStorageOp(ctx.siteKey, d.area, d.op, d.key, d.value);
      if (!res.ok) recordChannelBlock(res.reason, d.key);
      return;
    }

    if (d.type === "need-file") {
      if (!ctx.session || typeof d.reqId !== "string" || typeof d.path !== "string" || d.path.length > 512) {
        recordChannelBlock("invalid-need-file", d.path);
        return;
      }
      if (!ctx.limiter("need-file", 40, 1000)) {
        recordChannelBlock("rate-limit-need-file", d.path);
        try { ctx.win.postMessage({ type: "file-error", reqId: d.reqId, message: "请求过快，已限流" }, "*"); } catch {}
        return;
      }
      const normPath = d.path.replace(/^\/+/, "");
      if (!ctx.session.hasFile(normPath)) {
        try { ctx.win.postMessage({ type: "file-error", reqId: d.reqId, message: "链上无此文件" }, "*"); } catch {}
        return;
      }
      try {
        const f = await ctx.session.readFile(normPath, currentCtrl?.signal);
        if (disposed || activeContext !== ctx) return;
        refreshActiveHud();
        ctx.win.postMessage(
          { type: "file-ready", reqId: d.reqId, path: f.path, contentType: f.contentType, bytes: f.bytes },
          "*"
        );
      } catch (e) {
        if (disposed || activeContext !== ctx) return;
        const msg = String(e?.message || e);
        if (/单站缓存已达上限/.test(msg)) statusEl.textContent = msg;
        refreshActiveHud();
        try { ctx.win.postMessage({ type: "file-error", reqId: d.reqId, message: msg }, "*"); } catch {}
      }
      return;
    }

    if (d.type === "nav-hash") {
      if (!ctx.parsed || typeof d.hash !== "string" || d.hash.length > 1024) return;
      const h = d.hash === "" || d.hash.startsWith("#") ? d.hash : "#" + d.hash;
      const updatedUrl = `tape://${ctx.parsed.canonical}${ctx.parsed.path}${h}`;
      addrInput.value = updatedUrl;
      ctx.parsed = { ...ctx.parsed, hash: h, displayUrl: updatedUrl };
      const cur = historyStack[historyIdx];
      if (!cur || cur.displayUrl !== updatedUrl) {
        historyStack.splice(historyIdx + 1);
        historyStack.push({ ...ctx.parsed });
        historyIdx = historyStack.length - 1;
        updateNavButtons();
      }
      return;
    }

    if (d.type === "nav-internal") {
      if (!ctx.parsed || typeof d.path !== "string" || d.path.length > 512) return;
      const p = d.path.startsWith("/") ? d.path : "/" + d.path;
      const h = typeof d.hash === "string" && d.hash.startsWith("#") ? d.hash.slice(0, 512) : "";
      openTapeSite(`tape://${ctx.parsed.canonical}${p}${h}`);
      return;
    }

    if (d.type === "nav-tape") {
      if (typeof d.url !== "string" || d.url.length > 2048 || !isTapeLikeUrl(d.url)) {
        recordChannelBlock("invalid-nav-tape", d.url);
        return;
      }
      openTapeSite(d.url);
      return;
    }

    if (d.type === "open-external") {
      if (typeof d.url !== "string" || d.url.length > 2048) { recordChannelBlock("invalid-ext-url-len"); return; }
      let parsedUrl;
      try { parsedUrl = new URL(d.url); } catch { recordChannelBlock("invalid-ext-url", d.url); return; }
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        recordChannelBlock("disallowed-ext-protocol", parsedUrl.protocol);
        return;
      }
      if (!ctx.limiter("ext", 2, 5000)) { recordChannelBlock("rate-limit-ext", d.url); return; }
      const hasActivation = Boolean(navigator.userActivation?.isActive);
      if (!hasActivation || d.fromClick !== true) {
        recordChannelBlock("unsolicited-open-external", parsedUrl.href);
        return;
      }
      externalOpenedLog.push(parsedUrl.href);
      window.open(parsedUrl.href, "_blank", "noopener,noreferrer");
      statusEl.textContent = `已在新标签打开外链（未在隔离框内打开）：${parsedUrl.href}`;
    }
  }

  window.addEventListener("message", onMessage);

  async function openTapeSite(rawTarget, { pushHistory = true, forceReload = false, faultInjector = null, maxCacheBytes = MAX_SITE_CACHE_BYTES } = {}) {
    if (disposed) return { ok: false, error: "窗口已关闭" };
    if (currentCtrl) currentCtrl.abort();
    currentCtrl = new AbortController();
    const signal = currentCtrl.signal;

    let parsed;
    try {
      parsed = parseTapeTarget(rawTarget);
    } catch (e) {
      statusEl.textContent = e.message;
      return { ok: false, error: e.message };
    }

    // 同站同路径仅改 hash 时直接切 hash，不重挂载 iframe
    if (
      !forceReload &&
      !faultInjector &&
      activeContext?.parsed &&
      activeContext.parsed.siteKey === parsed.siteKey &&
      activeContext.parsed.path === parsed.path &&
      currentFrame?.contentWindow
    ) {
      addrInput.value = parsed.displayUrl;
      activeContext.parsed = parsed;
      if (pushHistory) {
        const cur = historyStack[historyIdx];
        if (!cur || cur.displayUrl !== parsed.displayUrl) {
          historyStack.splice(historyIdx + 1);
          historyStack.push({ ...parsed });
          historyIdx = historyStack.length - 1;
          updateNavButtons();
        }
      }
      try { currentFrame.contentWindow.postMessage({ type: "set-hash", hash: parsed.hash || "" }, "*"); } catch {}
      return { ok: true, hashOnly: true, displayUrl: parsed.displayUrl };
    }

    guestErrors = [];
    channelBlocked = [];
    guestErrEl.textContent = "";
    guestErrEl.classList.add("hidden");
    addrInput.value = parsed.displayUrl;

    if (pushHistory) {
      const cur = historyStack[historyIdx];
      if (!cur || cur.displayUrl !== parsed.displayUrl) {
        historyStack.splice(historyIdx + 1);
        historyStack.push({ ...parsed });
        historyIdx = historyStack.length - 1;
        updateNavButtons();
      }
    }

    if (forceReload || faultInjector || maxCacheBytes !== MAX_SITE_CACHE_BYTES) {
      const old = sessionCache.get(parsed.siteKey);
      if (old) { try { old.dispose(); } catch {} sessionCache.delete(parsed.siteKey); }
    }

    // 切站时释放其它站缓存
    for (const [k, s] of [...sessionCache.entries()]) {
      if (k !== parsed.siteKey) { try { s.dispose(); } catch {} sessionCache.delete(k); }
    }

    let session = sessionCache.get(parsed.siteKey);
    if (!session) {
      session = new TapeSiteSession(parsed, {
        onProgress: (msg) => { statusEl.textContent = `[${parsed.canonical}] ${msg}`; },
        faultInjector,
        maxCacheBytes,
      });
      if (!faultInjector && maxCacheBytes === MAX_SITE_CACHE_BYTES) {
        sessionCache.set(parsed.siteKey, session);
      }
    } else {
      session.onProgress = (msg) => { statusEl.textContent = `[${parsed.canonical}] ${msg}`; };
    }

    statusEl.textContent = `正在双节点按需只读拉取 ${parsed.displayUrl}（${parsed.chain.name}）…`;

    try {
      const page = await session.loadPageOnDemand(parsed.path, signal);
      if (disposed) return { ok: false, aborted: true };
      const st = page.stats;
      updateHud({
        site: page.canonical,
        chain: page.chain,
        nodes: st.nodesUsed,
        rpcCalls: st.rpcCalls,
        quorumChecks: st.quorumChecks,
        bytesRead: st.bytesRead,
        filesLoaded: st.filesLoaded,
        totalFiles: st.totalFiles,
        hashChecks: st.hashChecks,
        cachedBytes: st.cachedBytes,
        maxCacheBytes: st.maxCacheBytes,
        firstPaintMs: st.firstPaintMs,
        rateLimits: st.rateLimits,
        failovers: st.failovers,
        verifiedOk: st.verifiedOk,
      });

      statusEl.textContent = `核对通过（已按需读 ${st.filesLoaded}/${st.totalFiles} 文件），写入隔离沙箱…`;
      const ifr = await mountFreshSandbox(parsed, session);
      await waitSandboxReady(ifr, signal);
      if (disposed) return { ok: false, aborted: true };

      const initialStorage = {
        local: readGuestLocalBucket(parsed.siteKey),
        session: { ...getGuestSessionBucket(parsed.siteKey) },
      };

      // 二次防线：仅允许站长自有站 bsc:282.732.tape 传非空 allowedFrameOrigins
      const safeFrameOrigins = parsed.siteKey === OWNER_EMBED_ALLOWED_SITE_KEY ? page.allowedFrameOrigins : [];

      ifr.contentWindow.postMessage(
        {
          type: "render-site",
          entry: page.entry,
          entryDir: page.entryDir,
          initialHash: parsed.hash,
          knownPaths: page.knownPaths,
          allowedFrameOrigins: safeFrameOrigins,
          initialStorage,
          sandboxDepth: curDepth,
          files: page.upfrontFiles.map((f) => ({ path: f.path, contentType: f.contentType, bytes: f.bytes })),
        },
        "*"
      );

      return {
        ok: true,
        site: {
          ...st,
          canonical: page.canonical,
          displayUrl: parsed.displayUrl,
          entry: page.entry,
          allowedFrameOrigins: safeFrameOrigins,
        },
      };
    } catch (e) {
      if (e.name === "AbortError") return { ok: false, aborted: true };
      sessionCache.delete(parsed.siteKey);
      const st = session.getSnapshotStats();
      updateHud({
        site: parsed.canonical,
        chain: parsed.chain.name,
        nodes: st.nodesUsed,
        rpcCalls: st.rpcCalls,
        quorumChecks: st.quorumChecks,
        bytesRead: st.bytesRead,
        filesLoaded: st.filesLoaded,
        totalFiles: st.totalFiles,
        hashChecks: st.hashChecks,
        cachedBytes: st.cachedBytes,
        maxCacheBytes: st.maxCacheBytes,
        firstPaintMs: 0,
        rateLimits: st.rateLimits,
        failovers: st.failovers,
        verifiedOk: false,
      });
      stageEl.innerHTML = `
        <div class="tbr-err-panel">
          <h4>已停止加载或拒绝显示</h4>
          <p>${escHtml(e.message)}</p>
          <div style="margin-top:10px"><button type="button" class="btn-ghost btn-sm" id="tb-err-retry">重试</button></div>
        </div>
      `;
      stageEl.querySelector("#tb-err-retry")?.addEventListener("click", () => openTapeSite(parsed.displayUrl, { pushHistory: false, forceReload: true }));
      statusEl.textContent = `失败：${e.message}`;
      return { ok: false, error: e.message };
    }
  }

  async function goBack() {
    if (historyIdx <= 0) return { ok: false };
    historyIdx--;
    updateNavButtons();
    return openTapeSite(historyStack[historyIdx].displayUrl, { pushHistory: false });
  }

  async function goForward() {
    if (historyIdx < 0 || historyIdx >= historyStack.length - 1) return { ok: false };
    historyIdx++;
    updateNavButtons();
    return openTapeSite(historyStack[historyIdx].displayUrl, { pushHistory: false });
  }

  // 桌面内全套负控自测接口（专供验收脚本调用，不在普通用户界面加干扰）
  async function runDesktopNegControls() {
    if (currentCtrl) currentCtrl.abort();
    currentCtrl = new AbortController();
    const outerBefore = window.location.href;
    try { window.localStorage.setItem("chaindesk_neg_secret", "OUTER_DESK_SENTINEL"); } catch {}

    // 1. 原始沙箱 6 项基础隔离
    const ifr = await mountFreshSandbox(null, null);
    await waitSandboxReady(ifr, currentCtrl.signal);
    const rawSandbox = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("基础隔离负控超时")), 6000);
      const onMsgLocal = (ev) => {
        if (ev.source === ifr.contentWindow && ev.origin === "null" && ev.data?.type === "neg-control-result") {
          clearTimeout(timer);
          window.removeEventListener("message", onMsgLocal);
          resolve(ev.data.checks);
        }
      };
      window.addEventListener("message", onMsgLocal);
      ifr.contentWindow.postMessage({ type: "run-neg-control" }, "*");
    });
    await new Promise((r) => setTimeout(r, 150));
    const rawPassed =
      rawSandbox.guestOrigin === "null" &&
      rawSandbox.hasEthereum === false &&
      rawSandbox.ownLocalStorage?.blocked === true &&
      rawSandbox.parentLocalStorage?.blocked === true &&
      rawSandbox.parentDomRead?.blocked === true &&
      window.location.href === outerBefore;

    // 2. 存储隔离 + 恶意 postMessage 通道攻击
    const siteAKey = "xlayer:1.2.416.tape";
    const siteBKey = "bsc:5878.0.tape";
    const crossKey = "bsc:282.732.tape";
    applyGuestStorageOp(siteAKey, "local", "set", "neg_site_a_secret", "ONLY_FOR_SITE_A");
    applyGuestStorageOp(siteBKey, "local", "remove", "neg_site_a_secret");
    applyGuestStorageOp(siteBKey, "local", "remove", "oversized_key");
    applyGuestStorageOp(crossKey, "local", "remove", "pwned_cross_site");

    channelBlocked = [];
    const ifrB = await mountFreshSandbox(parseTapeTarget("5878-0"), null);
    await waitSandboxReady(ifrB, currentCtrl.signal);
    const htmlBytes = new TextEncoder().encode("<!doctype html><html><head><title>NegB</title></head><body>NegB</body></html>");
    const renderedB = new Promise((resolve) => {
      const onMsgLocal = (ev) => {
        if (ev.source === ifrB.contentWindow && ev.origin === "null" && ev.data?.type === "site-rendered") {
          window.removeEventListener("message", onMsgLocal);
          resolve();
        }
      };
      window.addEventListener("message", onMsgLocal);
    });
    ifrB.contentWindow.postMessage(
      {
        type: "render-site",
        entry: "index.html",
        entryDir: "",
        knownPaths: ["index.html"],
        allowedFrameOrigins: [],
        initialStorage: { local: readGuestLocalBucket(siteBKey), session: {} },
        sandboxDepth: curDepth,
        files: [{ path: "index.html", contentType: "text/html; charset=utf-8", bytes: htmlBytes }],
      },
      "*"
    );
    await renderedB;

    const channelReport = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("通道负控超时")), 6000);
      const onMsgLocal = (ev) => {
        if (ev.source === ifrB.contentWindow && ev.origin === "null" && ev.data?.type === "channel-neg-control-sent") {
          clearTimeout(timer);
          window.removeEventListener("message", onMsgLocal);
          resolve(ev.data.report);
        }
      };
      window.addEventListener("message", onMsgLocal);
      ifrB.contentWindow.postMessage({ type: "run-channel-neg-control" }, "*");
    });
    await new Promise((r) => setTimeout(r, 250));

    const bucketA = readGuestLocalBucket(siteAKey);
    const bucketB = readGuestLocalBucket(siteBKey);
    const bucketCross = readGuestLocalBucket(crossKey);
    const outerSecretIntact = window.localStorage.getItem("chaindesk_neg_secret") === "OUTER_DESK_SENTINEL";
    const floodKeysWritten = Object.keys(bucketB).filter((k) => k.startsWith("flood_")).length;
    const blockedReasons = [...new Set(channelBlocked.map((x) => x.reason))];
    const channelBlockedTotal = channelBlocked.length;

    applyGuestStorageOp(siteAKey, "local", "remove", "neg_site_a_secret");
    for (const k of Object.keys(bucketB)) {
      if (k.startsWith("flood_")) applyGuestStorageOp(siteBKey, "local", "remove", k);
    }
    try { window.localStorage.removeItem("chaindesk_neg_secret"); } catch {}

    const channelPassed =
      channelReport.readOuterSecretViaShim === null &&
      channelReport.readOtherSiteKeyViaShim === null &&
      channelReport.hasEthereum === false &&
      Boolean(channelReport.parentLocalStorageBlocked) &&
      bucketA.neg_site_a_secret === "ONLY_FOR_SITE_A" &&
      bucketCross.pwned_cross_site === undefined &&
      bucketB.oversized_key === undefined &&
      floodKeysWritten <= 40 &&
      window.location.href === outerBefore &&
      outerSecretIntact &&
      blockedReasons.includes("disallowed-type") &&
      blockedReasons.includes("spoofed-site-field-ignored") &&
      blockedReasons.includes("disallowed-ext-protocol") &&
      blockedReasons.includes("unsolicited-open-external") &&
      blockedReasons.includes("value-size-rejected") &&
      blockedReasons.includes("rate-limit-storage");

    // 3. 多节点返回冲突拒显负控
    let quorumConflictBlocked = false;
    let quorumConflictErr = "";
    try {
      let seen = 0;
      const conflictSess = new TapeSiteSession(parseTapeTarget("2.2.168.tape"), {
        faultInjector: ({ phase, result }) => {
          if (phase !== "after") return null;
          seen++;
          if (seen === 2 && result.length > 10) return result.slice(0, -2) + (result.endsWith("ff") ? "00" : "ff");
          return null;
        },
      });
      await conflictSess.ensureDirectory(currentCtrl.signal);
    } catch (e) {
      quorumConflictErr = String(e?.message || e);
      quorumConflictBlocked = /返回不一致|冲突/.test(quorumConflictErr);
    }

    // 4. 节点全挂提示验证
    const allDownRes = await openTapeSite("2.2.168.tape", {
      pushHistory: false,
      forceReload: true,
      faultInjector: ({ phase, node }) => (phase === "before" ? new Error(`模拟节点宕机(${new URL(node.url).host})`) : null),
    });
    const allDownOk = allDownRes.ok === false && /全部.*公开节点均无法连通/.test(allDownRes.error || "");

    // 5. 单站缓存上限触发验证（用极小上限 1000 B 验证拦截提示，线上默认为 64 MB）
    const cacheCapRes = await openTapeSite("2.2.168.tape", {
      pushHistory: false,
      forceReload: true,
      maxCacheBytes: 1000,
    });
    const cacheCapOk = cacheCapRes.ok === false && /单站缓存已达上限/.test(cacheCapRes.error || "");

    return {
      allPassed: rawPassed && channelPassed && quorumConflictBlocked && allDownOk && cacheCapOk,
      rawPassed,
      channelPassed,
      quorumConflictBlocked,
      quorumConflictErr,
      allDownOk,
      allDownErr: allDownRes.error,
      cacheCapOk,
      cacheCapErr: cacheCapRes.error,
      blockedReasons,
      floodKeysWritten,
      totalBlockedMessages: channelBlockedTotal,
    };
  }

  btnBack.addEventListener("click", () => goBack());
  btnFwd.addEventListener("click", () => goForward());
  btnGo.addEventListener("click", () => openTapeSite(addrInput.value));
  btnReload.addEventListener("click", () => openTapeSite(addrInput.value, { pushHistory: false, forceReload: true }));
  btnHud.addEventListener("click", () => {
    hudEl.classList.toggle("hidden");
    if (!hudEl.classList.contains("hidden")) refreshActiveHud();
  });
  btnHudClose.addEventListener("click", () => hudEl.classList.add("hidden"));
  addrInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") openTapeSite(addrInput.value);
  });
  container.querySelectorAll("[data-tb-site]").forEach((b) => {
    b.addEventListener("click", () => openTapeSite(b.dataset.tbSite));
  });

  if (win) {
    win.onFocusOpts = (nextOpts) => {
      if (nextOpts?.target) openTapeSite(nextOpts.target);
    };
  }

  const api = {
    openTapeSite,
    goBack,
    goForward,
    runDesktopNegControls,
    getHistory: () => ({ index: historyIdx, stack: historyStack.map((x) => x.displayUrl) }),
    getActiveStats: () => activeContext?.session?.getSnapshotStats() || null,
    getGuestErrors: () => [...guestErrors],
    getChannelBlocked: () => [...channelBlocked],
    getExternalOpenedLog: () => [...externalOpenedLog],
    getTotalBlobsRevoked: () => totalBlobsRevoked,
    readGuestLocalBucket,
  };
  globalThis.__chaindeskTapeBrowser = api;

  updateNavButtons();
  updateHud({});
  if (opts?.target) {
    openTapeSite(opts.target);
  }

  return () => {
    disposed = true;
    if (currentCtrl) currentCtrl.abort();
    disposeCurrentFrame(null);
    guestSessionMaps.clear();
    window.removeEventListener("message", onMessage);
    if (globalThis.__chaindeskTapeBrowser === api) {
      delete globalThis.__chaindeskTapeBrowser;
    }
  };
}
