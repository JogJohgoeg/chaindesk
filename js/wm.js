// 桌面与窗口管理器：图标、可拖动/叠放/最小化/最大化/调大小/关闭窗口、任务栏、开始菜单

export class WindowManager {
  constructor({ iconsEl, layerEl, taskbarWinsEl, startBtnEl, startMenuEl }) {
    this.iconsEl = iconsEl;
    this.layerEl = layerEl;
    this.taskbarWinsEl = taskbarWinsEl;
    this.startBtnEl = startBtnEl;
    this.startMenuEl = startMenuEl;
    this.apps = new Map();
    this.wins = new Map();
    this.zTop = 20;
    this.focusedId = null;
    this.cascade = 0;

    this._bindGlobal();
  }

  _bindGlobal() {
    this.startBtnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = this.startMenuEl.classList.toggle("hidden");
      this.startBtnEl.setAttribute("aria-expanded", String(!open));
    });
    document.addEventListener("click", (e) => {
      if (!this.startMenuEl.contains(e.target) && e.target !== this.startBtnEl) {
        this.startMenuEl.classList.add("hidden");
        this.startBtnEl.setAttribute("aria-expanded", "false");
      }
    });
  }

  registerApp(app) {
    this.apps.set(app.id, app);

    // 桌面图标
    const iconBtn = document.createElement("button");
    iconBtn.type = "button";
    iconBtn.className = "desk-icon";
    iconBtn.setAttribute("role", "listitem");
    iconBtn.dataset.appId = app.id;
    iconBtn.innerHTML = `<span class="desk-glyph">${app.glyph}</span><span class="desk-label">${app.title}</span>`;
    iconBtn.addEventListener("click", () => this.openApp(app.id));
    this.iconsEl.appendChild(iconBtn);

    // 开始菜单项
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "start-item";
    mBtn.setAttribute("role", "menuitem");
    mBtn.innerHTML = `<span class="start-item-icon">${app.glyph}</span><span><strong>${app.title}</strong><small>${app.subtitle || ""}</small></span>`;
    mBtn.addEventListener("click", () => {
      this.startMenuEl.classList.add("hidden");
      this.startBtnEl.setAttribute("aria-expanded", "false");
      this.openApp(app.id);
    });
    this.startMenuEl.appendChild(mBtn);
  }

  openApp(appId, opts = {}) {
    const app = this.apps.get(appId);
    if (!app) return null;

    if (this.wins.has(appId)) {
      const w = this.wins.get(appId);
      w.minimized = false;
      w.el.classList.remove("minimized");
      this.focus(appId);
      this._renderTaskbar();
      return w;
    }

    const layerRect = this.layerEl.getBoundingClientRect();
    const isMobile = window.innerWidth <= 640;
    const width = Math.min(app.width || 620, Math.max(300, layerRect.width - 24));
    const height = Math.min(app.height || 480, Math.max(260, layerRect.height - 24));
    const offset = (this.cascade % 6) * 26;
    this.cascade += 1;
    const left = isMobile ? 4 : Math.max(112, Math.min(130 + offset, Math.max(112, layerRect.width - width - 16)));
    const top = isMobile ? 4 : Math.max(14, Math.min(24 + offset, Math.max(14, layerRect.height - height - 16)));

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
          <span class="win-badge">${app.glyph}</span>
          <span class="win-title-text">${app.title}</span>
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
      b.textContent = `${w.app.glyph} ${w.app.title}`;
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
