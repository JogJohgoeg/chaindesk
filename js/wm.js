// 桌面与窗口管理器：支持动态安装/卸载软件包、分组筛选、可搜索站点目录、窗口生命周期与轻提示

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export class WindowManager {
  constructor({ iconsEl, filterEl, layerEl, taskbarWinsEl, startBtnEl, startMenuEl }) {
    this.iconsEl = iconsEl;
    this.filterEl = filterEl;
    this.layerEl = layerEl;
    this.taskbarWinsEl = taskbarWinsEl;
    this.startBtnEl = startBtnEl;
    this.startMenuEl = startMenuEl;
    this.groups = [];
    this.apps = new Map();
    this.wins = new Map();
    this.zTop = 20;
    this.focusedId = null;
    this.cascade = 0;
    this.activeGroup = "all";
    this._toastTimer = null;

    this._bindGlobal();
  }

  setGroups(groups) {
    this.groups = Array.isArray(groups) ? groups : [];
  }

  _bindGlobal() {
    this.startBtnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const hidden = this.startMenuEl.classList.toggle("hidden");
      this.startBtnEl.setAttribute("aria-expanded", String(!hidden));
      if (!hidden) {
        const inp = this.startMenuEl.querySelector("#sm-search");
        if (inp) setTimeout(() => inp.focus(), 10);
      }
    });
    document.addEventListener("click", (e) => {
      if (!this.startMenuEl.contains(e.target) && !this.startBtnEl.contains(e.target)) {
        this.startMenuEl.classList.add("hidden");
        this.startBtnEl.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !this.startMenuEl.classList.contains("hidden")) {
        this.startMenuEl.classList.add("hidden");
        this.startBtnEl.setAttribute("aria-expanded", "false");
      }
    });
  }

  showToast(msg) {
    let el = document.getElementById("desk-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "desk-toast";
      el.className = "desk-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  registerApp(app, { silent = false } = {}) {
    const normalized = {
      group: "core",
      modeTag: "内置应用",
      shortTitle: app.title,
      ...app,
    };
    this.apps.set(normalized.id, normalized);
    if (!silent) this.renderLauncher();
  }

  unregisterApp(appId) {
    if (this.wins.has(appId)) {
      this.close(appId);
    }
    this.apps.delete(appId);
    // 若当前筛选分组已空，回到「全部」
    if (this.activeGroup !== "all") {
      const hasAny = [...this.apps.values()].some((a) => a.group === this.activeGroup);
      if (!hasAny) this.activeGroup = "all";
    }
    this.renderLauncher();
  }

  renderLauncher() {
    this._renderFilterBar();
    this._renderDesktopIcons();
    this._renderStartMenu();
  }

  _orderedGroups() {
    const known = [...this.groups];
    const seen = new Set(known.map((g) => g.id));
    for (const app of this.apps.values()) {
      if (!seen.has(app.group)) {
        seen.add(app.group);
        known.push({ id: app.group, label: app.group });
      }
    }
    return known;
  }

  _renderFilterBar() {
    if (!this.filterEl) return;
    this.filterEl.textContent = "";

    const counts = new Map();
    for (const app of this.apps.values()) {
      counts.set(app.group, (counts.get(app.group) || 0) + 1);
    }

    const tabs = [{ id: "all", label: `全部 (${this.apps.size})` }];
    for (const g of this._orderedGroups()) {
      const n = counts.get(g.id) || 0;
      if (n > 0) tabs.push({ id: g.id, label: `${g.label} (${n})` });
    }

    for (const tab of tabs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "desk-tab" + (this.activeGroup === tab.id ? " active" : "");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(this.activeGroup === tab.id));
      btn.textContent = tab.label;
      btn.addEventListener("click", () => {
        this.activeGroup = tab.id;
        this._renderFilterBar();
        this._renderDesktopIcons();
      });
      this.filterEl.appendChild(btn);
    }
  }

  _renderDesktopIcons() {
    this.iconsEl.textContent = "";
    const ordered = this._orderedGroups();
    const groupsToShow = this.activeGroup === "all"
      ? ordered
      : ordered.filter((g) => g.id === this.activeGroup);

    for (const g of groupsToShow) {
      const list = [...this.apps.values()].filter((a) => a.group === g.id);
      if (!list.length) continue;

      const sec = document.createElement("section");
      sec.className = "desk-group";
      sec.dataset.group = g.id;

      const head = document.createElement("div");
      head.className = "desk-group-head";
      head.textContent = g.label;
      sec.appendChild(head);

      if (g.note) {
        const note = document.createElement("div");
        note.className = "desk-group-note";
        note.textContent = g.note;
        sec.appendChild(note);
      }

      const grid = document.createElement("div");
      grid.className = "desk-group-grid";

      for (const app of list) {
        const iconBtn = document.createElement("button");
        iconBtn.type = "button";
        iconBtn.className = "desk-icon";
        iconBtn.setAttribute("role", "listitem");
        iconBtn.dataset.appId = app.id;
        iconBtn.title = `${app.title} — ${app.subtitle || ""}`;
        iconBtn.innerHTML = `
          <span class="desk-glyph desk-g-${esc(app.group)}">${esc(app.glyph)}</span>
          <span class="desk-label">${esc(app.shortTitle || app.title)}</span>
        `;
        iconBtn.addEventListener("click", () => this.openApp(app.id));
        grid.appendChild(iconBtn);
      }

      sec.appendChild(grid);
      this.iconsEl.appendChild(sec);
    }
  }

  _renderStartMenu() {
    const prevQ = this.startMenuEl.querySelector("#sm-search")?.value || "";
    this.startMenuEl.innerHTML = `
      <div class="sm-head">
        <input id="sm-search" type="text" placeholder="搜已装应用或站点…" autocomplete="off" spellcheck="false">
      </div>
      <div id="sm-list" class="sm-list"></div>
    `;
    const inp = this.startMenuEl.querySelector("#sm-search");
    inp.value = prevQ;
    const listEl = this.startMenuEl.querySelector("#sm-list");

    const draw = () => {
      const q = (inp.value || "").trim().toLowerCase();
      listEl.textContent = "";
      let matched = 0;

      for (const g of this._orderedGroups()) {
        const items = [...this.apps.values()].filter((a) => {
          if (a.group !== g.id) return false;
          if (!q) return true;
          const hay = `${a.id} ${a.title} ${a.shortTitle || ""} ${a.subtitle || ""}`.toLowerCase();
          return hay.includes(q);
        });
        if (!items.length) continue;

        const gTitle = document.createElement("div");
        gTitle.className = "sm-group-title";
        gTitle.textContent = g.id === "thirdparty" ? `${g.label}（站长收录的外站链接）` : g.label;
        listEl.appendChild(gTitle);

        for (const app of items) {
          matched += 1;
          const mBtn = document.createElement("button");
          mBtn.type = "button";
          mBtn.className = "start-item";
          mBtn.setAttribute("role", "menuitem");
          mBtn.dataset.appId = app.id;
          mBtn.innerHTML = `
            <span class="start-item-icon">${esc(app.glyph)}</span>
            <span class="start-item-text">
              <strong>${esc(app.title)}</strong>
              <small>${esc(app.subtitle || "")}</small>
            </span>
            <span class="sm-tag">${esc(app.modeTag || "")}</span>
          `;
          mBtn.addEventListener("click", () => {
            this.startMenuEl.classList.add("hidden");
            this.startBtnEl.setAttribute("aria-expanded", "false");
            this.openApp(app.id);
          });
          listEl.appendChild(mBtn);
        }
      }

      if (matched === 0) {
        listEl.innerHTML = `<div class="sm-empty">已装软件里没有匹配「${esc(inp.value)}」（可去「软件管理」安装）</div>`;
      }
    };

    inp.addEventListener("input", draw);
    inp.addEventListener("click", (e) => e.stopPropagation());
    draw();
  }

  openApp(appId, opts = {}) {
    const app = this.apps.get(appId);
    if (!app) {
      if (opts && opts.missingHint) this.showToast(opts.missingHint);
      return null;
    }

    if (this.wins.has(appId)) {
      const w = this.wins.get(appId);
      w.minimized = false;
      w.el.classList.remove("minimized");
      if (typeof w.onFocusOpts === "function" && opts && Object.keys(opts).length > 0) {
        try { w.onFocusOpts(opts); } catch { /* ignore */ }
      }
      this.focus(appId);
      this._renderTaskbar();
      return w;
    }

    const layerRect = this.layerEl.getBoundingClientRect();
    const isMobile = window.innerWidth <= 640;
    const width = Math.min(app.width || 620, Math.max(300, layerRect.width - 28));
    const height = Math.min(app.height || 480, Math.max(260, layerRect.height - 28));
    const offset = (this.cascade % 6) * 24;
    this.cascade += 1;
    const preferRight = !isMobile && layerRect.width >= 960 && this.wins.size === 0;
    const baseLeft = preferRight ? Math.max(24, layerRect.width - width - 20) : 84 + offset;
    const left = isMobile ? 4 : Math.max(20, Math.min(baseLeft, Math.max(20, layerRect.width - width - 16)));
    const top = isMobile ? 4 : Math.max(50, Math.min(54 + offset, Math.max(50, layerRect.height - height - 16)));

    const el = document.createElement("section");
    el.className = "win";
    el.dataset.winId = appId;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;

    el.innerHTML = `
      <div class="win-bar">
        <div class="win-title">
          <span class="win-badge">${esc(app.glyph)}</span>
          <span class="win-title-text">${esc(app.title)}</span>
        </div>
        <div class="win-controls">
          <button type="button" class="win-btn min" title="最小化" aria-label="最小化">_</button>
          <button type="button" class="win-btn max" title="最大化/还原" aria-label="最大化">□</button>
          <button type="button" class="win-btn close" title="关闭" aria-label="关闭">×</button>
        </div>
      </div>
      <div class="win-body"></div>
      <div class="win-resize" aria-hidden="true"></div>
    `;

    const bodyEl = el.querySelector(".win-body");
    const barEl = el.querySelector(".win-bar");
    const resizeEl = el.querySelector(".win-resize");

    const winObj = {
      id: appId,
      app,
      el,
      bodyEl,
      minimized: false,
      maximized: false,
      onClose: null,
      onFocusOpts: null,
    };

    el.addEventListener("pointerdown", () => this.focus(appId));

    el.querySelector(".win-btn.min").addEventListener("click", (e) => {
      e.stopPropagation();
      this.minimize(appId);
    });
    el.querySelector(".win-btn.max").addEventListener("click", (e) => {
      e.stopPropagation();
      winObj.maximized = !winObj.maximized;
      el.classList.toggle("maximized", winObj.maximized);
    });
    el.querySelector(".win-btn.close").addEventListener("click", (e) => {
      e.stopPropagation();
      this.close(appId);
    });
    barEl.addEventListener("dblclick", () => {
      if (window.innerWidth <= 640) return;
      winObj.maximized = !winObj.maximized;
      el.classList.toggle("maximized", winObj.maximized);
    });

    this._makeDraggable(el, barEl, winObj);
    this._makeResizable(el, resizeEl, winObj);

    this.layerEl.appendChild(el);
    this.wins.set(appId, winObj);

    const cleanup = app.mount(bodyEl, { wm: this, win: winObj, opts });
    if (typeof cleanup === "function") winObj.onClose = cleanup;

    this.focus(appId);
    this._renderTaskbar();
    return winObj;
  }

  focus(appId) {
    const w = this.wins.get(appId);
    if (!w) return;
    this.zTop += 1;
    w.el.style.zIndex = String(this.zTop);
    for (const [id, item] of this.wins) {
      item.el.classList.toggle("focused", id === appId);
    }
    this.focusedId = appId;
    this._renderTaskbar();
  }

  minimize(appId) {
    const w = this.wins.get(appId);
    if (!w) return;
    w.minimized = true;
    w.el.classList.add("minimized");
    if (this.focusedId === appId) this.focusedId = null;
    this._renderTaskbar();
  }

  close(appId) {
    const w = this.wins.get(appId);
    if (!w) return;
    if (w.onClose) {
      try { w.onClose(); } catch { /* ignore */ }
    }
    w.el.remove();
    this.wins.delete(appId);
    if (this.focusedId === appId) this.focusedId = null;
    this._renderTaskbar();
  }

  _renderTaskbar() {
    this.taskbarWinsEl.textContent = "";
    for (const [id, w] of this.wins) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tb-win" + (id === this.focusedId && !w.minimized ? " active" : "") + (w.minimized ? " minimized" : "");
      b.textContent = `${w.app.glyph} ${w.app.shortTitle || w.app.title}`;
      b.addEventListener("click", () => {
        if (w.minimized) {
          w.minimized = false;
          w.el.classList.remove("minimized");
          this.focus(id);
        } else if (this.focusedId === id) {
          this.minimize(id);
        } else {
          this.focus(id);
        }
      });
      this.taskbarWinsEl.appendChild(b);
    }
  }

  _makeDraggable(el, handle, winObj) {
    let dragging = false;
    let sx = 0, sy = 0, ol = 0, ot = 0;

    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".win-controls") || window.innerWidth <= 640 || winObj.maximized) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      ol = parseFloat(el.style.left) || 0;
      ot = parseFloat(el.style.top) || 0;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const lr = this.layerEl.getBoundingClientRect();
      const nl = Math.max(-el.offsetWidth + 90, Math.min(lr.width - 90, ol + (e.clientX - sx)));
      const nt = Math.max(0, Math.min(lr.height - 40, ot + (e.clientY - sy)));
      el.style.left = `${nl}px`;
      el.style.top = `${nt}px`;
    });
    const end = () => { dragging = false; };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  _makeResizable(el, handle, winObj) {
    let resizing = false;
    let sx = 0, sy = 0, ow = 0, oh = 0;

    handle.addEventListener("pointerdown", (e) => {
      if (window.innerWidth <= 640 || winObj.maximized) return;
      e.stopPropagation();
      resizing = true;
      sx = e.clientX;
      sy = e.clientY;
      ow = el.offsetWidth;
      oh = el.offsetHeight;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener("pointermove", (e) => {
      if (!resizing) return;
      const lr = this.layerEl.getBoundingClientRect();
      const nw = Math.max(300, Math.min(lr.width - (parseFloat(el.style.left) || 0) - 4, ow + (e.clientX - sx)));
      const nh = Math.max(220, Math.min(lr.height - (parseFloat(el.style.top) || 0) - 4, oh + (e.clientY - sy)));
      el.style.width = `${nw}px`;
      el.style.height = `${nh}px`;
    });
    const end = () => { resizing = false; };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
}
