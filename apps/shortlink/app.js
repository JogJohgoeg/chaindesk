// 链上短链接只读解析小工具软件包（s.aihashrate.stream）
import { escHtml, probeSite, callMcpTool } from "../../js/net.js";

export function mountApp(container, { manifest, storage }) {
  const ctrl = new AbortController();
  const signal = ctrl.signal;
  const lastLink = storage.get("lastLink", "tapeid");

  container.innerHTML = `
    <div class="site-win">
      <div class="site-subbar" role="tablist" aria-label="链上短链接视图切换">
        <button type="button" class="q-chip active" id="sl-tab-tool" role="tab" aria-selected="true">只读查询工具</button>
        <button type="button" class="q-chip" id="sl-tab-web" role="tab" aria-selected="false">官网页面（内嵌）</button>
        <a class="btn-ghost btn-sm" style="margin-left:auto" href="${escHtml(manifest.source)}" target="_blank" rel="noopener noreferrer">新标签打开 ↗</a>
      </div>

      <div id="sl-pane-tool" class="site-card-wrap" style="flex:1;min-height:0">
        <div class="site-card">
          <div class="site-card-head">
            <span class="site-card-glyph">${escHtml(manifest.icon)}</span>
            <div>
              <h3>${escHtml(manifest.name)}</h3>
              <div class="mono site-card-url">${escHtml(manifest.source)}</div>
            </div>
          </div>
          <p class="site-card-desc">${escHtml(manifest.tool?.desc || manifest.summary)}</p>
          <p class="site-card-reason">${escHtml(manifest.tool?.embedReason || "")}</p>

          <div class="status-bar busy" id="sl-probe">
            <span class="status-dot"></span>
            <span id="sl-probe-text">正在探测短链服务…</span>
          </div>

          <form id="sl-form" class="tool-form">
            <div class="field-row">
              <div class="field" style="flex:2 1 200px">
                <label for="sl-input">只读查询短链接指向（不跳转）</label>
                <input id="sl-input" class="mono" type="text" placeholder="例如 tapeid 或完整 https://s.aihashrate.stream/...">
              </div>
              <div style="display:flex;gap:6px;align-items:flex-end">
                <button type="submit" class="btn" id="sl-go">查询指向</button>
                <button type="button" class="btn-ghost" id="sl-btn-open-web">窗内开官网</button>
              </div>
            </div>
            <div class="term-quick" style="margin-top:6px">
              <span class="dim" style="font-size:12px">试试：</span>
              <button type="button" class="q-chip" data-sl="tapeid">tapeid</button>
              <button type="button" class="q-chip" data-sl="282.732">282.732</button>
            </div>
          </form>

          <div id="sl-out" class="site-tool-out">
            <div class="dim">输入短链名字点「查询指向」，只读查它会跳去哪个链上站及当前状态。</div>
          </div>
        </div>
      </div>

      <div id="sl-pane-web" class="site-win hidden" style="flex:1;min-height:0">
        <div class="site-bar">
          <span class="status-dot busy" id="sl-web-dot"></span>
          <span class="site-bar-url mono">${escHtml(manifest.source.replace(/^https:\/\//, ""))}</span>
          <span class="site-bar-msg" id="sl-web-msg">点击切换到此页签时加载…</span>
          <div class="site-bar-actions">
            <button type="button" class="btn-ghost btn-sm" id="sl-web-reload">刷新</button>
          </div>
        </div>
        <div class="site-frame-wrap">
          <iframe id="sl-web-frame" class="site-iframe" title="链上短链接官网" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const probeBar = $("#sl-probe");
  const probeTxt = $("#sl-probe-text");
  const inpEl = $("#sl-input");
  const goBtn = $("#sl-go");
  const outEl = $("#sl-out");
  inpEl.value = lastLink;

  async function doProbe() {
    try {
      const r = await probeSite(manifest.source, { corsReadable: false, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  async function lookup(val) {
    const q = (val || "").trim();
    if (!q) return;
    inpEl.value = q;
    storage.set("lastLink", q);
    goBtn.disabled = true;
    outEl.innerHTML = `<div class="dim">正在只读查询「${escHtml(q)}」…</div>`;
    try {
      const r = await callMcpTool("resolve_short_link", { link: q, check: true }, signal);
      if (r.isError || !r.data) {
        outEl.innerHTML = `<div class="bad">${escHtml(r.rawText || "未查到")}</div>`;
        return;
      }
      const d = r.data;
      if (!d.exists) {
        outEl.innerHTML = `<div class="warn">未找到短链：<code>${escHtml(q)}</code>（HTTP ${r.status} · ${r.ms} ms）</div>`;
        return;
      }
      const liveTxt = d.live?.meaning?.zh || d.live?.status || "—";
      outEl.innerHTML = `
        <div class="tool-kv">
          <div><span>短链</span><b class="mono">${escHtml(d.link || q)}</b></div>
          <div><span>对应链上名</span><b class="mono">${escHtml(d.name || "—")}</b></div>
          <div><span>所属链</span><b>${escHtml(d.chain?.name || "—")}</b></div>
          <div><span>链上状态</span><b class="${d.live?.status === "ok" ? "ok" : "warn"}">${escHtml(liveTxt)}</b></div>
          <div><span>目标地址</span><b class="mono">${escHtml(d.redirectsTo || "—")}</b></div>
          <div><span>查询耗时</span><b class="mono">HTTP ${r.status} · ${r.ms} ms</b></div>
        </div>
        ${d.redirectsTo ? `<div style="margin-top:8px"><a class="btn-ghost btn-sm" href="${escHtml(d.redirectsTo)}" target="_blank" rel="noopener noreferrer">在新标签打开目标站 ↗</a></div>` : ""}
      `;
    } catch (err) {
      if (err?.name !== "AbortError") outEl.innerHTML = `<div class="bad">查询出错：${escHtml(err?.message || err)}</div>`;
    } finally {
      goBtn.disabled = false;
    }
  }

  const tabTool = $("#sl-tab-tool");
  const tabWeb = $("#sl-tab-web");
  const paneTool = $("#sl-pane-tool");
  const paneWeb = $("#sl-pane-web");
  const webDot = $("#sl-web-dot");
  const webMsg = $("#sl-web-msg");
  const webFrame = $("#sl-web-frame");
  let webLoaded = false;
  let webT0 = 0;

  function loadWebFrame() {
    webT0 = performance.now();
    webDot.className = "status-dot busy";
    webMsg.textContent = "正在加载短链官网…";
    webFrame.src = manifest.source;
    webLoaded = true;
  }

  webFrame.addEventListener("load", () => {
    if (!webLoaded) return;
    const ms = Math.round(performance.now() - webT0);
    webDot.className = "status-dot ok";
    webMsg.textContent = `已加载（${ms} ms）`;
  });

  function switchTab(mode) {
    const isWeb = mode === "web";
    tabTool.classList.toggle("active", !isWeb);
    tabTool.setAttribute("aria-selected", String(!isWeb));
    tabWeb.classList.toggle("active", isWeb);
    tabWeb.setAttribute("aria-selected", String(isWeb));
    paneTool.classList.toggle("hidden", isWeb);
    paneWeb.classList.toggle("hidden", !isWeb);
    if (isWeb && !webLoaded) loadWebFrame();
  }

  tabTool.addEventListener("click", () => switchTab("tool"));
  tabWeb.addEventListener("click", () => switchTab("web"));
  $("#sl-btn-open-web").addEventListener("click", () => switchTab("web"));
  $("#sl-web-reload").addEventListener("click", loadWebFrame);

  $("#sl-form").addEventListener("submit", (e) => { e.preventDefault(); lookup(inpEl.value); });
  container.querySelectorAll("[data-sl]").forEach((b) => {
    b.addEventListener("click", () => lookup(b.dataset.sl));
  });

  doProbe();
  return () => ctrl.abort();
}
