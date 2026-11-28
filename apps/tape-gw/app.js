// tape:// 网关只读查询小工具软件包（查 .tape 链上名字与站点文件清单）
import { escHtml, probeSite, callMcpTool, renderTapeInspect } from "../../js/net.js";

export function mountApp(container, { manifest, storage }) {
  const ctrl = new AbortController();
  const signal = ctrl.signal;
  const lastTape = storage.get("lastTape", "282.732.tape");

  container.innerHTML = `
    <div class="site-card-wrap">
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

        <div class="status-bar busy" id="tg-probe">
          <span class="status-dot"></span>
          <span id="tg-probe-text">正在探测网关…</span>
        </div>

        <form id="tg-form" class="tool-form">
          <div class="field-row">
            <div class="field" style="flex:2 1 200px">
              <label for="tg-input">查 .tape 链上名字与文件清单</label>
              <input id="tg-input" class="mono" type="text" placeholder="例如 282.732.tape 或 1.2.245.tape">
            </div>
            <div style="display:flex;gap:6px;align-items:flex-end">
              <button type="submit" class="btn" id="tg-go">查链上信息</button>
              <a class="btn-ghost" href="${escHtml(manifest.source)}" target="_blank" rel="noopener noreferrer">打开网关首页 ↗</a>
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
  inpEl.value = lastTape;

  async function doProbe() {
    try {
      const r = await probeSite(manifest.source, { corsReadable: false, signal });
      probeBar.className = "status-bar " + (r.ok ? "ok" : "bad");
      probeTxt.textContent = r.text;
    } catch { /* aborted */ }
  }

  async function inspect(name) {
    const q = (name || "").trim();
    if (!q) return;
    inpEl.value = q;
    storage.set("lastTape", q);
    goBtn.disabled = true;
    outEl.innerHTML = `<div class="dim">正在读取 ${escHtml(q)} 的链上信息与文件列表…</div>`;
    try {
      const [info, files] = await Promise.all([
        callMcpTool("resolve_tape_name", { name: q }, signal),
        callMcpTool("list_site_files", { name: q, limit: 25 }, signal),
      ]);
      renderTapeInspect(outEl, info, files);
    } catch (err) {
      if (err?.name !== "AbortError") outEl.innerHTML = `<div class="bad">查询出错：${escHtml(err?.message || err)}</div>`;
    } finally {
      goBtn.disabled = false;
    }
  }

  $("#tg-form").addEventListener("submit", (e) => { e.preventDefault(); inspect(inpEl.value); });
  container.querySelectorAll("[data-tp]").forEach((b) => {
    b.addEventListener("click", () => inspect(b.dataset.tp));
  });

  doProbe();
  return () => ctrl.abort();
}
