// 软件管理软件包：按 21nand / 别人的作品 / 系统分类浏览，支持一键安装/卸载（访客各自存于本机浏览器）
import { escHtml } from "../../js/net.js";
import { typeLabel } from "../../js/pkg.js";

function ownerLabel(owner) {
  if (owner === "community") return "别人的作品";
  if (owner === "system") return "系统";
  return "21nand";
}

export function mountApp(container, { wm, pm }) {
  let tab = "all"; // all | 21nand | community | system | installed | available
  let query = "";

  container.innerHTML = `
    <div class="store-app">
      <div class="store-head">
        <div class="store-tabs" id="pm-tabs" role="tablist"></div>
        <div class="store-head-right">
          <input id="pm-search" type="text" placeholder="搜软件名、作者、编号或域名…" autocomplete="off" spellcheck="false">
          <button type="button" class="btn-ghost btn-sm" id="pm-reset" title="清空自定义装卸记录，恢复目录默认">恢复默认</button>
        </div>
      </div>

      <div class="store-security-note">
        <strong>说明：</strong>21nand system 只允许安装目录（<code>apps/catalog.json</code>）内经站长收录的软件，不开放从任意网址安装。站长自己的作品收在桌面「<strong>21nand</strong>」文件夹内，别人的作品直接摆在桌面并在新标签打开。装卸记录仅保存在你自己的浏览器（<code>localStorage</code>），卸载即清理数据。
      </div>

      <div id="pm-list" class="store-list"></div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const tabsEl = $("#pm-tabs");
  const searchEl = $("#pm-search");
  const listEl = $("#pm-list");

  const groupNames = new Map(pm.groups.map((g) => [g.id, g.label]));

  function render() {
    const all = pm.listPackages();
    const instCnt = pm.listInstalled().length;
    const availCnt = all.length - instCnt;
    const ownCnt = all.filter((p) => (p.owner || "21nand") === "21nand").length;
    const comCnt = all.filter((p) => p.owner === "community").length;
    const sysCnt = all.filter((p) => p.owner === "system").length;

    const tabs = [
      { id: "all",       label: `全部 (${all.length})` },
      { id: "21nand",    label: `21nand (${ownCnt})` },
      { id: "community", label: `别人的作品 (${comCnt})` },
      { id: "system",    label: `系统 (${sysCnt})` },
      { id: "installed", label: `已安装 (${instCnt})` },
      { id: "available", label: `可安装 (${availCnt})` },
    ];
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

    const q = query.trim().toLowerCase();
    const filtered = all.filter((p) => {
      const isInst = pm.isInstalled(p.id);
      const ow = p.owner || "21nand";
      if (tab === "21nand" && ow !== "21nand") return false;
      if (tab === "community" && ow !== "community") return false;
      if (tab === "system" && ow !== "system") return false;
      if (tab === "installed" && !isInst) return false;
      if (tab === "available" && isInst) return false;
      if (!q) return true;
      const domains = (p.network?.domains || []).join(" ");
      const hay = `${p.id} ${p.name} ${p.shortName || ""} ${p.author || ""} ${p.summary || ""} ${p.source || ""} ${domains}`.toLowerCase();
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
      const ow = p.owner || "21nand";
      const isCommunity = ow === "community";
      const authorText = isCommunity
        ? `${p.author || "第三方"}（不是本站作品）`
        : (p.author || (ow === "system" ? "21nand system" : "21nand"));
      const netReq = Boolean(p.network?.required);
      const domains = p.network?.domains || [];
      const netText = netReq
        ? (domains.length ? domains.join("、") : "按需联网")
        : "不联网（仅本机）";
      const srcHtml = p.source && p.source.startsWith("https://")
        ? `<a href="${escHtml(p.source)}" target="_blank" rel="noopener noreferrer" class="mono">${escHtml(p.source.replace(/^https:\/\//, ""))} ↗</a>`
        : `<span class="mono">${escHtml(p.source || "桌面内置")}</span>`;
      const glyphCls = isCommunity ? "community" : p.group;
      const subGroupPill = (ow === "21nand" && groupNames.has(p.group))
        ? `<span class="pill">${escHtml(groupNames.get(p.group))}</span>`
        : "";

      const card = document.createElement("article");
      card.className = "pkg-card" + (isInst ? " installed" : "");
      card.dataset.pkgId = p.id;
      card.innerHTML = `
        <div class="pkg-card-top">
          <span class="desk-glyph desk-g-${escHtml(glyphCls)}">${escHtml(p.icon)}</span>
          <div class="pkg-card-main">
            <div class="pkg-card-title">
              <strong>${escHtml(p.name)}</strong>
              <span class="mono pkg-ver">v${escHtml(p.version || "1.0.0")}</span>
              <span class="pill">${escHtml(ownerLabel(ow))}</span>
              ${subGroupPill}
              <span class="pill">${escHtml(typeLabel(p.type))}</span>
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
        <div class="pkg-card-meta">
          <span><strong>作者：</strong>${escHtml(authorText)}</span>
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
