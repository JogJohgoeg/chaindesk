// 网站应用统一运行时（type === "web"）：支持直接内嵌 iframe、确认后内嵌、状态卡 + 链上文件核查
// 所有内嵌 iframe 一律带 sandbox 最小权限，不自动并发探测或自动拉大文件
import { escHtml, probeSite, callMcpTool, renderTapeInspect } from "./net.js";

const DEFAULT_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups";

export function mountApp(container, { manifest, wm }) {
  const ctrl = new AbortController();
  const web = manifest.web || {};
  const isCommunity = manifest.owner === "community";
  // 别人的作品一律只显示卡片并在新标签打开，不嵌进桌面窗口（链上作品另提供在「链上浏览器」打开）
  const mode = isCommunity ? "card" : (web.mode || "card");
  const sandbox = manifest.sandbox || DEFAULT_SANDBOX;

  if (mode === "iframe") {
    mountIframe(container, manifest, web, sandbox);
  } else if (mode === "iframe-confirm") {
    mountConfirmIframe(container, manifest, web, sandbox, ctrl.signal);
  } else {
    mountCard(container, manifest, web, ctrl.signal, wm);
  }

  return () => ctrl.abort();
}

function mountIframe(container, manifest, web, sandbox) {
  let curUrl = web.url || manifest.source;
  const subpagesHtml = (web.subpages || [])
    .map((p, i) => `<button type="button" class="q-chip ${i === 0 ? "active" : ""}" data-sub-url="${escHtml(p.url)}">${escHtml(p.label)}</button>`)
    .join("");
  const extraHtml = (web.extraLinks || [])
    .map((l) => `<a class="btn-ghost btn-sm" href="${escHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escHtml(l.label)} ↗</a>`)
    .join("");

  container.innerHTML = `
    <div class="site-win">
      <div class="site-bar">
        <span class="status-dot busy" id="st-dot"></span>
        <span class="site-bar-url mono" id="st-url">${escHtml(curUrl.replace(/^https:\/\//, ""))}</span>
        <span class="site-bar-msg" id="st-msg">正在加载…</span>
        <div class="site-bar-actions">
          <button type="button" class="btn-ghost btn-sm" id="st-reload">刷新</button>
          <a class="btn-ghost btn-sm" id="st-ext" href="${escHtml(curUrl)}" target="_blank" rel="noopener noreferrer">新标签打开 ↗</a>
          ${extraHtml}
        </div>
      </div>
      ${subpagesHtml ? `<div class="site-subbar">${subpagesHtml}</div>` : ""}
      ${web.note ? `<div class="site-hint">${escHtml(web.note)}</div>` : ""}
      <div class="site-frame-wrap">
        <iframe id="st-frame" class="site-iframe" title="${escHtml(manifest.name)}" referrerpolicy="no-referrer" sandbox="${escHtml(sandbox)}"></iframe>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const dotEl = $("#st-dot");
  const urlEl = $("#st-url");
  const msgEl = $("#st-msg");
  const extEl = $("#st-ext");
  const frameEl = $("#st-frame");
  let t0 = 0;

  function go(url) {
    curUrl = url;
    t0 = performance.now();
    dotEl.className = "status-dot busy";
    urlEl.textContent = /^https?:\/\//i.test(url) ? url.replace(/^https?:\/\//i, "") : new URL(url, window.location.href).pathname;
    extEl.href = url;
    msgEl.textContent = "正在加载页面…";
    frameEl.src = url;
    container.querySelectorAll("[data-sub-url]").forEach((b) => {
      b.classList.toggle("active", b.dataset.subUrl === url);
    });
  }

  frameEl.addEventListener("load", () => {
    const ms = Math.round(performance.now() - t0);
    dotEl.className = "status-dot ok";
    msgEl.textContent = `已加载（${ms} ms）`;
  });

  $("#st-reload").addEventListener("click", () => go(curUrl));
  container.querySelectorAll("[data-sub-url]").forEach((btn) => {
    btn.addEventListener("click", () => go(btn.dataset.subUrl));
  });

  go(curUrl);
}

function mountConfirmIframe(container, manifest, web, sandbox, signal) {
  const url = web.url || manifest.source;
  const extraHtml = (web.extraLinks || [])
    .map((l) => `<a class="btn-ghost" href="${escHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escHtml(l.label)} ↗</a>`)
    .join("");

  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(manifest.icon)}</span>
          <div>
            <h3>${escHtml(manifest.name)}</h3>
            <div class="mono site-card-url">${escHtml(url)}</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(web.desc || manifest.summary)}</p>
        <div class="about-warn">${escHtml(web.confirmHint || "点击下方按钮后再加载该网页。")}</div>
        <div class="status-bar busy" id="cf-probe">
          <span class="status-dot"></span>
          <span id="cf-probe-text">正在探测站点在线状态…</span>
        </div>
        <div class="site-card-actions">
          <a class="btn" href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">在新标签打开（推荐） ↗</a>
          <button type="button" class="btn-ghost" id="cf-embed">仍在此窗口内加载</button>
          <button type="button" class="btn-ghost" id="cf-reprobe">重新探测</button>
          ${extraHtml}
        </div>
      </div>
    </div>
  `;

  const probeBar = container.querySelector("#cf-probe");
  const probeTxt = container.querySelector("#cf-probe-text");

  async function doProbe() {
    probeBar.className = "status-bar busy";
    probeTxt.textContent = "正在探测…";
    try {
      const r = await probeSite(url, { corsReadable: Boolean(web.corsReadable), signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  container.querySelector("#cf-reprobe").addEventListener("click", doProbe);
  container.querySelector("#cf-embed").addEventListener("click", () => {
    mountIframe(container, manifest, web, sandbox);
  });
  doProbe();
}

function mountCard(container, manifest, web, signal, wm) {
  const url = web.url || manifest.source;
  const isCommunity = manifest.owner === "community";
  const authorName = manifest.author || "";
  const walletNote = web.walletNote || "";
  const extraHtml = (web.extraLinks || [])
    .map((l) => `<a class="btn-ghost" href="${escHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escHtml(l.label)} ↗</a>`)
    .join("");

  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(manifest.icon)}</span>
          <div>
            <h3>${escHtml(manifest.name)}</h3>
            <div class="mono site-card-url">${escHtml(url)}</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(web.desc || manifest.summary)}</p>
        ${isCommunity ? `<p class="site-card-reason"><strong>作者：</strong>${escHtml(authorName || "第三方")}（不是本站作品）</p>` : ""}
        ${walletNote ? `<p class="site-card-reason"><strong>提示：</strong>${escHtml(walletNote)}</p>` : ""}
        ${web.embedReason ? `<p class="site-card-reason"><strong>打开方式：</strong>${escHtml(web.embedReason)}</p>` : ""}
        <div class="status-bar busy" id="cd-probe">
          <span class="status-dot"></span>
          <span id="cd-probe-text">正在探测在线状态…</span>
        </div>
        <div class="site-card-actions">
          <a class="btn" href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">在新标签打开 ↗</a>
          ${web.tapeName ? `<button type="button" class="btn-ghost" id="cd-open-tape">在链上浏览器里打开</button>` : ""}
          <button type="button" class="btn-ghost" id="cd-reprobe">重新探测</button>
          ${web.tapeName ? `<button type="button" class="btn-ghost" id="cd-chain">查链上状态与文件（${escHtml(web.tapeName)}）</button>` : ""}
          ${extraHtml}
        </div>
        <div id="cd-extra" class="site-tool-out hidden"></div>
      </div>
    </div>
  `;

  const probeBar = container.querySelector("#cd-probe");
  const probeTxt = container.querySelector("#cd-probe-text");
  const extraBox = container.querySelector("#cd-extra");

  async function doProbe() {
    probeBar.className = "status-bar busy";
    probeTxt.textContent = "正在探测…";
    try {
      const r = await probeSite(url, { corsReadable: Boolean(web.corsReadable), signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  container.querySelector("#cd-reprobe").addEventListener("click", doProbe);

  const openTapeBtn = container.querySelector("#cd-open-tape");
  if (openTapeBtn && web.tapeName && wm) {
    openTapeBtn.addEventListener("click", () => {
      wm.openApp("tapebrowser", {
        target: web.tapeName,
        missingHint: "「链上浏览器」已卸载，请先到软件管理重新安装",
      });
    });
  }

  const chainBtn = container.querySelector("#cd-chain");
  if (chainBtn) {
    chainBtn.addEventListener("click", async () => {
      extraBox.classList.remove("hidden");
      extraBox.innerHTML = `<div class="dim">正在通过只读 MCP 查询 ${escHtml(web.tapeName)} 的链上信息与文件列表…</div>`;
      chainBtn.disabled = true;
      try {
        const [info, files] = await Promise.all([
          callMcpTool("resolve_tape_name", { name: web.tapeName }, signal),
          callMcpTool("list_site_files", { name: web.tapeName, limit: 25 }, signal),
        ]);
        renderTapeInspect(extraBox, info, files);
      } catch (err) {
        if (err?.name !== "AbortError") {
          extraBox.innerHTML = `<div class="bad">查询失败：${escHtml(err?.message || err)}</div>`;
        }
      } finally {
        chainBtn.disabled = false;
      }
    });
  }

  doProbe();
}
