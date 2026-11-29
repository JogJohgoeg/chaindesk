// TapeOut MCP 只读工具软件包：查全部工具、站点总表、任意链上电路（已过滤持有人钱包地址）
import { escHtml, probeSite, callMcp, callMcpTool, MCP_ENDPOINT } from "../../js/net.js";

export function mountApp(container, { manifest, storage }) {
  const ctrl = new AbortController();
  const signal = ctrl.signal;
  const lastCircuit = storage.get("lastCircuit", "279.732");

  container.innerHTML = `
    <div class="site-win">
      <div class="site-subbar" role="tablist" aria-label="TapeOut MCP 视图切换">
        <button type="button" class="q-chip active" id="mcp-tab-tool" role="tab" aria-selected="true">只读查询工具</button>
        <button type="button" class="q-chip" id="mcp-tab-web" role="tab" aria-selected="false">官网说明页（内嵌）</button>
        <a class="btn-ghost btn-sm" style="margin-left:auto" href="${escHtml(manifest.source)}" target="_blank" rel="noopener noreferrer">新标签打开 ↗</a>
      </div>

      <div id="mcp-pane-tool" class="site-card-wrap" style="flex:1;min-height:0">
        <div class="site-card">
          <div class="site-card-head">
            <span class="site-card-glyph">${escHtml(manifest.icon)}</span>
            <div>
              <h3>${escHtml(manifest.name)}</h3>
              <div class="mono site-card-url">${escHtml(MCP_ENDPOINT)}</div>
            </div>
          </div>
          <p class="site-card-desc">${escHtml(manifest.tool?.desc || manifest.summary)}</p>
          <p class="site-card-reason">${escHtml(manifest.tool?.embedReason || "")}</p>

          <div class="status-bar busy" id="mcp-probe">
            <span class="status-dot"></span>
            <span id="mcp-probe-text">正在探测 /mcp 接口…</span>
          </div>

          <div class="term-quick" style="margin:4px 0">
            <button type="button" class="btn-ghost btn-sm" id="mcp-btn-tools">列出全部工具</button>
            <button type="button" class="btn-ghost btn-sm" id="mcp-btn-sites">读取站点总表</button>
            <button type="button" class="btn-ghost btn-sm" id="mcp-btn-c279">查电路 279.732（21门开车）</button>
            <button type="button" class="btn-ghost btn-sm" id="mcp-btn-c283">查电路 283.732</button>
            <button type="button" class="btn-ghost btn-sm" id="mcp-btn-open-web">窗内看官网说明页</button>
          </div>

          <form id="mcp-circuit-form" class="field-row" style="margin-bottom:4px">
            <div class="field" style="flex:2 1 160px">
              <label for="mcp-c-in">查任意链上电路（circuit_info，只读）</label>
              <input id="mcp-c-in" class="mono" type="text" placeholder="例如 279.732 或 1.2.245">
            </div>
            <div style="display:flex;gap:6px;align-items:flex-end">
              <button type="submit" class="btn" id="mcp-c-go">查询电路</button>
            </div>
          </form>

          <div id="mcp-out" class="site-tool-out">
            <div class="dim">点上方任意按钮直接向公开只读 MCP 发起查询（仅开放只读工具，已过滤持有人钱包地址）。</div>
          </div>
        </div>
      </div>

      <div id="mcp-pane-web" class="site-win hidden" style="flex:1;min-height:0">
        <div class="site-bar">
          <span class="status-dot busy" id="mcp-web-dot"></span>
          <span class="site-bar-url mono">${escHtml(manifest.source.replace(/^https:\/\//, ""))}</span>
          <span class="site-bar-msg" id="mcp-web-msg">点击切换到此页签时加载…</span>
          <div class="site-bar-actions">
            <button type="button" class="btn-ghost btn-sm" id="mcp-web-reload">刷新</button>
          </div>
        </div>
        <div class="site-frame-wrap">
          <iframe id="mcp-web-frame" class="site-iframe" title="TapeOut MCP 官网说明页" referrerpolicy="no-referrer" sandbox="allow-popups"></iframe>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const probeBar = $("#mcp-probe");
  const probeTxt = $("#mcp-probe-text");
  const outEl = $("#mcp-out");
  const cInp = $("#mcp-c-in");
  cInp.value = lastCircuit;

  async function doProbe() {
    try {
      const r = await probeSite(MCP_ENDPOINT, { isMcp: true, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.ok ? `MCP 接口在线：${r.text}` : r.text;
    } catch { /* aborted */ }
  }

  async function runToolsList() {
    outEl.innerHTML = `<div class="dim">正在读取 tools/list…</div>`;
    try {
      const { status, ms, result } = await callMcp("tools/list", {}, signal);
      const tools = result?.tools || [];
      const rows = tools.map((t) => {
        const isWrite = t.name === "create_short_link" || t.name === "update_short_link";
        return `<tr><td class="mono">${escHtml(t.name)}</td><td>${escHtml(t.title || "")}</td><td><span class="pill ${isWrite ? "w8" : "ok"}">${isWrite ? "写（桌内禁用）" : "只读"}</span></td></tr>`;
      }).join("");
      outEl.innerHTML = `
        <div class="tool-subhead">共 ${tools.length} 个 MCP 工具（HTTP ${status} · ${ms} ms）</div>
        <div class="tok-table-wrap" style="max-height:220px">
          <table class="data-table">
            <thead><tr><th>工具名</th><th>说明</th><th>读写</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    } catch (err) {
      if (err?.name !== "AbortError") outEl.innerHTML = `<div class="bad">出错：${escHtml(err?.message || err)}</div>`;
    }
  }

  async function runListSites() {
    outEl.innerHTML = `<div class="dim">正在读取 list_sites…</div>`;
    try {
      const r = await callMcpTool("list_sites", { lang: "zh" }, signal);
      const places = r.data?.places || [];
      const items = [];
      for (const sec of (r.data?.sections || [])) {
        for (const it of (sec.items || [])) items.push({ sec: sec.title, ...it });
      }
      const pHtml = places.map((p) => `<li><strong>${escHtml(p.name)}</strong>：<a href="${escHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="mono">${escHtml(p.url)}</a> — ${escHtml(p.about)}</li>`).join("");
      const iHtml = items.slice(0, 12).map((it) => `<tr><td>${escHtml(it.title)}</td><td>${escHtml(it.sec)}</td><td><a href="${escHtml(it.url)}" target="_blank" rel="noopener noreferrer">打开 ↗</a></td></tr>`).join("");
      outEl.innerHTML = `
        <div class="tool-subhead">MCP 返回站点集群（HTTP ${r.status} · ${r.ms} ms）</div>
        <ul class="tool-list">${pHtml}</ul>
        <div class="tok-table-wrap" style="max-height:170px">
          <table class="data-table">
            <thead><tr><th>页面</th><th>分组</th><th>链接</th></tr></thead>
            <tbody>${iHtml}</tbody>
          </table>
        </div>
      `;
    } catch (err) {
      if (err?.name !== "AbortError") outEl.innerHTML = `<div class="bad">出错：${escHtml(err?.message || err)}</div>`;
    }
  }

  async function runCircuitInfo(code) {
    const q = (code || "").trim();
    if (!q) return;
    cInp.value = q;
    storage.set("lastCircuit", q);
    outEl.innerHTML = `<div class="dim">正在查链上电路 ${escHtml(q)}…</div>`;
    try {
      const r = await callMcpTool("circuit_info", { circuit: q }, signal);
      if (r.isError || !r.data) {
        outEl.innerHTML = `<div class="bad">${escHtml(r.rawText || "未查到")}</div>`;
        return;
      }
      const d = r.data;
      outEl.innerHTML = `
        <div class="tool-kv">
          <div><span>电路</span><b class="mono">${escHtml(d.label || d.circuit || q)}</b></div>
          <div><span>所属链</span><b>${escHtml(d.chain?.name || "—")}</b></div>
          <div><span>输入 / 输出</span><b class="mono">${escHtml(d.nIn)} in / ${escHtml(d.nOut)} out</b></div>
          <div><span>门数 / 锁存 / 深度</span><b class="mono">${escHtml(d.nNand)} NAND · ${escHtml(d.nLatch)} 锁存 · 深 ${escHtml(d.logicDepth)}</b></div>
          <div><span>网表字节</span><b class="mono">${escHtml(d.netlistBytes)} B</b></div>
          <div><span>网表 SHA-256</span><b class="mono">${escHtml(d.netlistSha256 ? String(d.netlistSha256).slice(0, 18) + "…" : "—")}</b></div>
        </div>
        <div class="dim mono" style="font-size:11.5px;margin-top:6px">HTTP ${r.status} · ${r.ms} ms（已按隐私规则隐藏持有人地址）</div>
      `;
    } catch (err) {
      if (err?.name !== "AbortError") outEl.innerHTML = `<div class="bad">出错：${escHtml(err?.message || err)}</div>`;
    }
  }

  const tabTool = $("#mcp-tab-tool");
  const tabWeb = $("#mcp-tab-web");
  const paneTool = $("#mcp-pane-tool");
  const paneWeb = $("#mcp-pane-web");
  const webDot = $("#mcp-web-dot");
  const webMsg = $("#mcp-web-msg");
  const webFrame = $("#mcp-web-frame");
  let webLoaded = false;
  let webT0 = 0;

  function loadWebFrame() {
    webT0 = performance.now();
    webDot.className = "status-dot busy";
    webMsg.textContent = "正在加载官网说明页…";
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
  $("#mcp-btn-open-web").addEventListener("click", () => switchTab("web"));
  $("#mcp-web-reload").addEventListener("click", loadWebFrame);

  $("#mcp-btn-tools").addEventListener("click", runToolsList);
  $("#mcp-btn-sites").addEventListener("click", runListSites);
  $("#mcp-btn-c279").addEventListener("click", () => runCircuitInfo("279.732"));
  $("#mcp-btn-c283").addEventListener("click", () => runCircuitInfo("283.732"));
  $("#mcp-circuit-form").addEventListener("submit", (e) => {
    e.preventDefault();
    runCircuitInfo(cInp.value);
  });

  doProbe();
  return () => ctrl.abort();
}
