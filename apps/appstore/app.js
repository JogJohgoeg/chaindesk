// 软件管理软件包：浏览已装与可装软件、一键安装/卸载（访客各自存于本机浏览器）、查看版本/来源/联网域名
import { escHtml } from "../../js/net.js";
import { typeLabel } from "../../js/pkg.js";

export function mountApp(container, { wm, pm }) {
  let tab = "all"; // all | installed | available | thirdparty
  let query = "";

  container.innerHTML = `
    <div class="store-app">
      <div class="store-head">
        <div class="store-tabs" id="pm-tabs" role="tablist"></div>
        <div class="store-head-right">
          <input id="pm-search" type="text" placeholder="搜软件名、编号或域名…" autocomplete="off" spellcheck="false">
          <button type="button" class="btn-ghost btn-sm" id="pm-reset" title="清空自定义装卸记录，恢复目录默认">恢复默认</button>
        </div>
      </div>

      <div class="store-security-note">
        <strong>安全说明：</strong>21nand system 只能安装目录（<code>apps/catalog.json</code>）内经站长审核收录的软件，不开放从任意网址安装。「别人的软件」分组里的项目不是本站作者的作品，默认不预装，一律在新标签打开、不嵌入桌面窗口。装卸记录仅保存在你自己的浏览器（<code>localStorage</code>），卸载即清理数据。
      </div>

      <div id="pm-group-note" class="about-warn hidden"></div>
      <div id="pm-list" class="store-list"></div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const tabsEl = $("#pm-tabs");
  const searchEl = $("#pm-search");
  const groupNoteEl = $("#pm-group-note");
  const listEl = $("#pm-list");

  const groupMap = new Map(pm.groups.map((g) => [g.id, g]));
  const groupNames = new Map(pm.groups.map((g) => [g.id, g.label]));

  function render() {
    const all = pm.listPackages();
    const instCnt = pm.listInstalled().length;
    const availCnt = all.length - instCnt;
    const thirdCnt = all.filter((p) => p.group === "thirdparty" || p.thirdParty).length;

    const tabs = [
      { id: "all",        label: `全部 (${all.length})` },
      { id: "installed",  label: `已安装 (${instCnt})` },
      { id: "available",  label: `可安装 (${availCnt})` },
    ];
    if (thirdCnt > 0) {
      tabs.push({ id: "thirdparty", label: `别人的软件 (${thirdCnt})` });
    }
    tabsEl.textContent = "";
    for (const t of tabs) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "desk-tab" + (tab === t.id ? " active" : "");
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(tab === t.id));
      b.textContent = t.label;
      b.addEventListener("click", () => { tab = t.id; render(); });
      tabsEl.appendChild(b);
    }

    const thirdNote = groupMap.get("thirdparty")?.note ||
      "以下不是本站作者的作品，是站长看过后收录的链接，内容由对方负责，一律在新标签打开。";
    if (tab === "thirdparty") {
      groupNoteEl.classList.remove("hidden");
      groupNoteEl.innerHTML = `<strong>「别人的软件」分组说明：</strong>${escHtml(thirdNote)} 21nand system 自己从不连钱包，点开以后是对方的网站。`;
    } else {
      groupNoteEl.classList.add("hidden");
      groupNoteEl.textContent = "";
    }

    const q = query.trim().toLowerCase();
    const filtered = all.filter((p) => {
      const isInst = pm.isInstalled(p.id);
      const isThird = Boolean(p.group === "thirdparty" || p.thirdParty);
      if (tab === "installed" && !isInst) return false;
      if (tab === "available" && isInst) return false;
      if (tab === "thirdparty" && !isThird) return false;
      if (!q) return true;
      const domains = (p.network?.domains || []).join(" ");
      const hay = `${p.id} ${p.name} ${p.shortName || ""} ${p.summary || ""} ${p.source || ""} ${domains}`.toLowerCase();
      return hay.includes(q);
    });

    listEl.textContent = "";
    if (!filtered.length) {
      listEl.innerHTML = `<div class="sm-empty">没有符合条件的软件包</div>`;
      return;
    }

    for (const p of filtered) {
      const isInst = pm.isInstalled(p.id);
      const locked = p.removable === false;
      const netReq = Boolean(p.network?.required);
      const domains = p.network?.domains || [];
      const netText = netReq
        ? (domains.length ? domains.join("、") : "按需联网")
        : "不联网（仅本机）";
      const srcHtml = p.source && p.source.startsWith("https://")
        ? `<a href="${escHtml(p.source)}" target="_blank" rel="noopener noreferrer" class="mono">${escHtml(p.source.replace(/^https:\/\//, ""))} ↗</a>`
        : `<span class="mono">${escHtml(p.source || "桌面内置")}</span>`;

      const isThird = Boolean(p.group === "thirdparty" || p.thirdParty);
      const card = document.createElement("article");
      card.className = "pkg-card" + (isInst ? " installed" : "");
      card.dataset.pkgId = p.id;
      card.innerHTML = `
        <div class="pkg-card-top">
          <span class="desk-glyph desk-g-${escHtml(p.group)}">${escHtml(p.icon)}</span>
          <div class="pkg-card-main">
            <div class="pkg-card-title">
              <strong>${escHtml(p.name)}</strong>
              <span class="mono pkg-ver">v${escHtml(p.version || "1.0.0")}</span>
              <span class="pill">${escHtml(typeLabel(p.type))}</span>
              <span class="pill${isThird ? " warn" : ""}">${escHtml(groupNames.get(p.group) || p.group)}</span>
              ${isThird ? `<span class="pill warn">非本站作品</span>` : ""}
              ${p.defaultInstalled ? `<span class="pill ok">默认</span>` : `<span class="pill">可选</span>`}
            </div>
            <div class="pkg-card-summary">${escHtml(p.summary || "")}</div>
          </div>
          <div class="pkg-card-actions">
            ${isInst ? `<button type="button" class="btn-ghost btn-sm" data-act="open">打开</button>` : ""}
            ${isInst
              ? (locked
                  ? `<span class="pill">系统必需</span>`
                  : `<button type="button" class="btn-danger btn-sm" data-act="uninstall">卸载</button>`)
              : `<button type="button" class="btn btn-sm" data-act="install">安装</button>`
            }
          </div>
        </div>
        ${isThird ? `<div class="pkg-thirdparty-note">这不是本站作者的作品，是站长看过后收录的链接，内容由对方负责；21nand system 自己从不连钱包，点开以后是对方的网站（一律新标签打开）。</div>` : ""}
        <div class="pkg-card-meta">
          <span><strong>编号：</strong><code class="mono">${escHtml(p.id)}</code></span>
          <span><strong>来源：</strong>${srcHtml}</span>
          <span><strong>联网域名：</strong><span class="mono">${escHtml(netText)}</span></span>
        </div>
      `;

      const openBtn = card.querySelector('[data-act="open"]');
      if (openBtn) openBtn.addEventListener("click", () => wm.openApp(p.id));

      const instBtn = card.querySelector('[data-act="install"]');
      if (instBtn) {
        instBtn.addEventListener("click", () => {
          const r = pm.install(p.id);
          if (r.ok) wm.showToast(`已安装「${p.name}」`);
          else wm.showToast(r.reason || "安装失败");
        });
      }

      const uninstBtn = card.querySelector('[data-act="uninstall"]');
      if (uninstBtn) {
        uninstBtn.addEventListener("click", () => {
          const r = pm.uninstall(p.id);
          if (r.ok) wm.showToast(`已卸载「${p.name}」并清理其数据`);
          else wm.showToast(r.reason || "卸载失败");
        });
      }

      listEl.appendChild(card);
    }
  }

  searchEl.addEventListener("input", () => { query = searchEl.value; render(); });
  $("#pm-reset").addEventListener("click", () => {
    pm.resetDefaults();
    wm.showToast("已恢复目录默认安装清单");
  });

  render();
  return pm.subscribe(render);
}
