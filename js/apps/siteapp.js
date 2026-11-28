// 通用站点应用工厂：可嵌 iframe、确认后再嵌、MCP 只读工具、短链解析、tape 网关、状态卡
import { probeSite, callMcp, callMcpTool } from "../sites.js";

function escHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtSize(n) {
  if (typeof n !== "number") return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

export function createSiteApp(site) {
  return {
    id: site.id,
    group: site.group,
    title: site.title,
    shortTitle: site.shortTitle || site.title,
    subtitle: site.subtitle,
    glyph: site.glyph,
    modeTag: site.mode === "iframe" || site.mode === "iframe-confirm"
      ? "内嵌"
      : (site.mode === "card" ? "卡片" : "工具"),
    width: site.width || 760,
    height: site.height || 540,
    mount(container, { wm }) {
      const ctrl = new AbortController();
      if (site.mode === "iframe") {
        mountIframeApp(container, site, ctrl.signal);
      } else if (site.mode === "iframe-confirm") {
        mountConfirmIframeApp(container, site, ctrl.signal);
      } else if (site.mode === "mcp") {
        mountMcpApp(container, site, ctrl.signal, wm);
      } else if (site.mode === "shortlink") {
        mountShortlinkApp(container, site, ctrl.signal);
      } else if (site.mode === "tape-gw") {
        mountTapeGatewayApp(container, site, ctrl.signal);
      } else {
        mountCardApp(container, site, ctrl.signal);
      }
      return () => ctrl.abort();
    },
  };
}

// 1) 直接内嵌 iframe 站点
function mountIframeApp(container, site, signal) {
  let curUrl = site.url;
  const subpagesHtml = (site.subpages || [])
    .map((p, i) => `<button type="button" class="q-chip ${i === 0 ? "active" : ""}" data-sub-url="${escHtml(p.url)}">${escHtml(p.label)}</button>`)
    .join("");
  const extraHtml = (site.extraLinks || [])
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
      ${site.note ? `<div class="site-hint">${escHtml(site.note)}</div>` : ""}
      <div class="site-frame-wrap">
        <iframe id="st-frame" class="site-iframe" title="${escHtml(site.title)}" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"></iframe>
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
    urlEl.textContent = url.replace(/^https:\/\//, "");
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

// 2) 重资源页面：先展示状态卡与提示，用户点击才嵌入（不自动发大下载请求）
function mountConfirmIframeApp(container, site, signal) {
  const extraHtml = (site.extraLinks || [])
    .map((l) => `<a class="btn-ghost" href="${escHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escHtml(l.label)} ↗</a>`)
    .join("");

  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(site.glyph)}</span>
          <div>
            <h3>${escHtml(site.title)}</h3>
            <div class="mono site-card-url">${escHtml(site.url)}</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(site.desc)}</p>
        <div class="about-warn">${escHtml(site.confirmHint)}</div>
        <div class="status-bar" id="cf-probe">
          <span class="status-dot busy"></span>
          <span id="cf-probe-text">正在探测站点在线状态…</span>
        </div>
        <div class="site-card-actions">
          <a class="btn" href="${escHtml(site.url)}" target="_blank" rel="noopener noreferrer">在新标签打开（推荐） ↗</a>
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
      const r = await probeSite(site.url, { corsReadable: site.corsReadable, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  container.querySelector("#cf-reprobe").addEventListener("click", doProbe);
  container.querySelector("#cf-embed").addEventListener("click", () => {
    mountIframeApp(container, site, signal);
  });
  doProbe();
}

// 3) 通用状态卡（支持 .tape 链上状态与文件清单查询）
function mountCardApp(container, site, signal) {
  const extraHtml = (site.extraLinks || [])
    .map((l) => `<a class="btn-ghost" href="${escHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escHtml(l.label)} ↗</a>`)
    .join("");

  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(site.glyph)}</span>
          <div>
            <h3>${escHtml(site.title)}</h3>
            <div class="mono site-card-url">${escHtml(site.url)}</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(site.desc)}</p>
        ${site.embedReason ? `<p class="site-card-reason"><strong>为什么以卡片显示：</strong>${escHtml(site.embedReason)}</p>` : ""}
        <div class="status-bar busy" id="cd-probe">
          <span class="status-dot"></span>
          <span id="cd-probe-text">正在探测在线状态…</span>
        </div>
        <div class="site-card-actions">
          <a class="btn" href="${escHtml(site.url)}" target="_blank" rel="noopener noreferrer">在新标签打开 ↗</a>
          <button type="button" class="btn-ghost" id="cd-reprobe">重新探测</button>
          ${site.tapeName ? `<button type="button" class="btn-ghost" id="cd-chain">查链上状态与文件（${escHtml(site.tapeName)}）</button>` : ""}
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
      const r = await probeSite(site.url, { corsReadable: site.corsReadable, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  container.querySelector("#cd-reprobe").addEventListener("click", doProbe);

  const chainBtn = container.querySelector("#cd-chain");
  if (chainBtn) {
    chainBtn.addEventListener("click", async () => {
      extraBox.classList.remove("hidden");
      extraBox.innerHTML = `<div class="dim">正在通过只读 MCP 查询 ${escHtml(site.tapeName)} 的链上信息与文件列表…</div>`;
      chainBtn.disabled = true;
      try {
        const [info, files] = await Promise.all([
          callMcpTool("resolve_tape_name", { name: site.tapeName }, signal),
          callMcpTool("list_site_files", { name: site.tapeName, limit: 25 }, signal),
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

// 4) 短链接只读工具（s.aihashrate.stream）
function mountShortlinkApp(container, site, signal) {
  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(site.glyph)}</span>
          <div>
            <h3>${escHtml(site.title)}</h3>
            <div class="mono site-card-url">${escHtml(site.url)}</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(site.desc)}</p>
        <p class="site-card-reason">${escHtml(site.embedReason)}</p>

        <div class="status-bar busy" id="sl-probe">
          <span class="status-dot"></span>
          <span id="sl-probe-text">正在探测短链服务…</span>
        </div>

        <form id="sl-form" class="tool-form">
          <div class="field-row">
            <div class="field" style="flex:2 1 200px">
              <label for="sl-input">只读查询短链接指向（不跳转）</label>
              <input id="sl-input" class="mono" type="text" value="tapeid" placeholder="例如 tapeid 或完整 https://s.aihashrate.stream/...">
            </div>
            <div style="display:flex;gap:6px;align-items:flex-end">
              <button type="submit" class="btn" id="sl-go">查询指向</button>
              <a class="btn-ghost" href="${escHtml(site.url)}" target="_blank" rel="noopener noreferrer">新标签打开 ↗</a>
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
  `;

  const $ = (s) => container.querySelector(s);
  const probeBar = $("#sl-probe");
  const probeTxt = $("#sl-probe-text");
  const inpEl = $("#sl-input");
  const goBtn = $("#sl-go");
  const outEl = $("#sl-out");

  async function doProbe() {
    try {
      const r = await probeSite(site.url, { corsReadable: false, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  async function lookup(val) {
    const q = (val || "").trim();
    if (!q) return;
    inpEl.value = q;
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
      if (err?.name !== "AbortError") {
        outEl.innerHTML = `<div class="bad">查询出错：${escHtml(err?.message || err)}</div>`;
      }
    } finally {
      goBtn.disabled = false;
    }
  }

  $("#sl-form").addEventListener("submit", (e) => {
    e.preventDefault();
    lookup(inpEl.value);
  });
  container.querySelectorAll("[data-sl]").forEach((b) => {
    b.addEventListener("click", () => lookup(b.dataset.sl));
  });
  doProbe();
}

// 5) tape:// 网关工具（查 .tape 名字与链上站点文件列表）
function mountTapeGatewayApp(container, site, signal) {
  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(site.glyph)}</span>
          <div>
            <h3>${escHtml(site.title)}</h3>
            <div class="mono site-card-url">${escHtml(site.url)}</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(site.desc)}</p>
        <p class="site-card-reason">${escHtml(site.embedReason)}</p>

        <div class="status-bar busy" id="tg-probe">
          <span class="status-dot"></span>
          <span id="tg-probe-text">正在探测网关…</span>
        </div>

        <form id="tg-form" class="tool-form">
          <div class="field-row">
            <div class="field" style="flex:2 1 200px">
              <label for="tg-input">查 .tape 链上名字与文件清单</label>
              <input id="tg-input" class="mono" type="text" value="282.732.tape" placeholder="例如 282.732.tape 或 1.2.245.tape">
            </div>
            <div style="display:flex;gap:6px;align-items:flex-end">
              <button type="submit" class="btn" id="tg-go">查链上信息</button>
              <a class="btn-ghost" href="${escHtml(site.url)}" target="_blank" rel="noopener noreferrer">打开网关首页 ↗</a>
            </div>
          </div>
          <div class="term-quick" style="margin-top:6px">
            <span class="dim" style="font-size:12px">常用：</span>
            <button type="button" class="q-chip" data-tp="282.732.tape">282.732.tape (21 NAND)</button>
            <button type="button" class="q-chip" data-tp="1.2.245.tape">1.2.245.tape (TapeID)</button>
            <button type="button" class="q-chip" data-tp="288.732.tape">288.732.tape (验证器)</button>
          </div>
        </form>

        <div id="tg-out" class="site-tool-out">
          <div class="dim">点「查链上信息」读取该 .tape 名字的链上开通状态与已上传文件列表。</div>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const probeBar = $("#tg-probe");
  const probeTxt = $("#tg-probe-text");
  const inpEl = $("#tg-input");
  const goBtn = $("#tg-go");
  const outEl = $("#tg-out");

  async function doProbe() {
    try {
      const r = await probeSite(site.url, { corsReadable: false, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  async function inspect(name) {
    const q = (name || "").trim();
    if (!q) return;
    inpEl.value = q;
    goBtn.disabled = true;
    outEl.innerHTML = `<div class="dim">正在读取 ${escHtml(q)} 的链上信息与文件列表…</div>`;
    try {
      const [info, files] = await Promise.all([
        callMcpTool("resolve_tape_name", { name: q }, signal),
        callMcpTool("list_site_files", { name: q, limit: 25 }, signal),
      ]);
      renderTapeInspect(outEl, info, files);
    } catch (err) {
      if (err?.name !== "AbortError") {
        outEl.innerHTML = `<div class="bad">查询出错：${escHtml(err?.message || err)}</div>`;
      }
    } finally {
      goBtn.disabled = false;
    }
  }

  $("#tg-form").addEventListener("submit", (e) => {
    e.preventDefault();
    inspect(inpEl.value);
  });
  container.querySelectorAll("[data-tp]").forEach((b) => {
    b.addEventListener("click", () => inspect(b.dataset.tp));
  });
  doProbe();
}

function renderTapeInspect(el, infoRes, filesRes) {
  const d = infoRes.data;
  if (!d || infoRes.isError) {
    el.innerHTML = `<div class="bad">${escHtml(infoRes.rawText || "查询失败")}</div>`;
    return;
  }
  const gwUrl = d.gateways?.[0] || d.gatewayUrl || "";
  const files = filesRes?.data?.files || filesRes?.data?.paths || [];
  let filesHtml = "";
  if (Array.isArray(files) && files.length) {
    const rows = files.slice(0, 20).map((f) => {
      if (typeof f === "string") return `<tr><td class="mono">${escHtml(f)}</td><td>—</td><td>—</td></tr>`;
      const sha = f.sha256 ? String(f.sha256).slice(0, 12) + "…" : "—";
      return `<tr><td class="mono">${escHtml(f.path || f.name || "")}</td><td>${fmtSize(f.size)}</td><td class="mono">${escHtml(sha)}</td></tr>`;
    }).join("");
    filesHtml = `
      <div class="tool-subhead">链上文件清单（前 ${Math.min(files.length, 20)} 项，共 ${filesRes.data.total ?? files.length} 项）</div>
      <div class="tok-table-wrap" style="max-height:170px">
        <table class="data-table">
          <thead><tr><th>路径</th><th>大小</th><th>SHA-256</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }
  el.innerHTML = `
    <div class="tool-kv">
      <div><span>链上名字</span><b class="mono">${escHtml(d.name || "—")}</b></div>
      <div><span>状态</span><b class="${d.status === "ok" ? "ok" : "warn"}">${escHtml(d.meaning?.zh || d.status || "—")}</b></div>
      <div><span>所属链</span><b>${escHtml(d.chain?.name || "—")}</b></div>
      <div><span>电路编号</span><b class="mono">${escHtml(d.label || d.circuitId || "—")}</b></div>
      <div><span>有效期至</span><b class="mono">${escHtml(d.paidUntil ? String(d.paidUntil).slice(0, 10) : "—")}</b></div>
      <div><span>查询耗时</span><b class="mono">HTTP ${infoRes.status} · ${infoRes.ms} ms</b></div>
    </div>
    ${gwUrl ? `<div style="margin-top:8px"><a class="btn-ghost btn-sm" href="${escHtml(gwUrl)}" target="_blank" rel="noopener noreferrer">经网关打开 ${escHtml(gwUrl.replace(/^https:\/\//, ""))} ↗</a></div>` : ""}
    ${filesHtml}
  `;
}

// 6) TapeOut MCP 交互只读客户端
function mountMcpApp(container, site, signal) {
  container.innerHTML = `
    <div class="site-card-wrap">
      <div class="site-card">
        <div class="site-card-head">
          <span class="site-card-glyph">${escHtml(site.glyph)}</span>
          <div>
            <h3>${escHtml(site.title)}</h3>
            <div class="mono site-card-url">https://mcp.aihashrate.stream/mcp</div>
          </div>
        </div>
        <p class="site-card-desc">${escHtml(site.desc)}</p>
        <p class="site-card-reason">${escHtml(site.embedReason)}</p>

        <div class="status-bar busy" id="mcp-probe">
          <span class="status-dot"></span>
          <span id="mcp-probe-text">正在探测 /mcp 接口…</span>
        </div>

        <div class="term-quick" style="margin:8px 0">
          <button type="button" class="btn-ghost btn-sm" id="mcp-btn-tools">列出全部工具</button>
          <button type="button" class="btn-ghost btn-sm" id="mcp-btn-sites">读取站点总表</button>
          <button type="button" class="btn-ghost btn-sm" id="mcp-btn-c279">查电路 279.732（21门开车）</button>
          <button type="button" class="btn-ghost btn-sm" id="mcp-btn-c283">查电路 283.732</button>
          <a class="btn-ghost btn-sm" href="${escHtml(site.url)}" target="_blank" rel="noopener noreferrer">MCP 说明页 ↗</a>
        </div>

        <form id="mcp-circuit-form" class="field-row" style="margin-bottom:8px">
          <div class="field" style="flex:2 1 160px">
            <label for="mcp-c-in">查任意链上电路（circuit_info，只读）</label>
            <input id="mcp-c-in" class="mono" type="text" value="279.732" placeholder="例如 279.732 或 1.2.245">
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
  `;

  const $ = (s) => container.querySelector(s);
  const probeBar = $("#mcp-probe");
  const probeTxt = $("#mcp-probe-text");
  const outEl = $("#mcp-out");
  const cInp = $("#mcp-c-in");

  async function doProbe() {
    try {
      const r = await probeSite(site.probeUrl, { isMcp: true, signal });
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

  $("#mcp-btn-tools").addEventListener("click", runToolsList);
  $("#mcp-btn-sites").addEventListener("click", runListSites);
  $("#mcp-btn-c279").addEventListener("click", () => runCircuitInfo("279.732"));
  $("#mcp-btn-c283").addEventListener("click", () => runCircuitInfo("283.732"));
  $("#mcp-circuit-form").addEventListener("submit", (e) => {
    e.preventDefault();
    runCircuitInfo(cInp.value);
  });

  doProbe();
}
