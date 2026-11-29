// 软件包管理器：从 apps/catalog.json 加载目录、按访客 localStorage 管理安装与卸载、按需动态加载脚本
// 安全规则：只允许安装目录内经主人审核的软件包，不提供从任意网址安装
import { fetchBytesWithRetry } from "./retry.js";

const STORAGE_INSTALLED = "chaindesk:installed";
const APP_DATA_PREFIX = "chaindesk:app:";

function safeReadJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeWriteJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch { /* 隐私模式或存储受限时退回内存 */ }
}

function safeRemoveKey(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

export function clearAppStorage(appId) {
  const prefix = `${APP_DATA_PREFIX}${appId}:`;
  try {
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) toRemove.push(k);
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch { /* ignore */ }
}

export function createAppStorage(appId) {
  const prefix = `${APP_DATA_PREFIX}${appId}:`;
  return {
    get(key, fallback = null) {
      const v = safeReadJson(prefix + key);
      return v === null ? fallback : v;
    },
    set(key, val) {
      safeWriteJson(prefix + key, val);
    },
    remove(key) {
      safeRemoveKey(prefix + key);
    },
    clear() {
      clearAppStorage(appId);
    },
  };
}

export function typeLabel(type) {
  if (type === "builtin") return "内置应用";
  if (type === "tool") return "小工具";
  return "网站应用";
}

export class PackageManager {
  constructor() {
    this.catalog = null;
    this.groups = [];
    this.packages = new Map();       // id -> manifest summary (from catalog.json)
    this.manifests = new Map();      // id -> full apps/<id>/manifest.json (按需加载)
    this.loadedModules = new Map();  // id -> imported ES module (卸载时清引用)
    this.installed = new Set();
    this.listeners = new Set();
    this.wm = null;
  }

  attachWindowManager(wm) {
    this.wm = wm;
    wm.setGroups(this.groups);
    for (const id of this.installed) {
      const pkg = this.packages.get(id);
      if (pkg) wm.registerApp(this._toWmApp(pkg), { silent: true });
    }
    wm.renderLauncher();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(change) {
    for (const fn of this.listeners) {
      try { fn(change, this); } catch { /* ignore */ }
    }
  }

  async init({ onRetry = null, signal = null } = {}) {
    const pack = globalThis.__CHAINDESK_PACK__;
    let cat;
    if (pack?.catalog) {
      cat = pack.catalog;
    } else {
      const { bytes } = await fetchBytesWithRetry("./apps/catalog.json", {
        label: "软件目录（apps/catalog.json）",
        fetchInit: { cache: "no-cache" },
        onRetry,
        signal,
      });
      cat = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    }
    this.catalog = cat;
    this.groups = Array.isArray(cat.groups) ? cat.groups : [];
    this.packages.clear();
    for (const pkg of (cat.packages || [])) {
      if (pkg && pkg.id) this.packages.set(pkg.id, pkg);
    }

    const saved = safeReadJson(STORAGE_INSTALLED);
    if (Array.isArray(saved)) {
      this.installed = new Set(saved.filter((id) => this.packages.has(id)));
    } else {
      this.installed = new Set(
        [...this.packages.values()]
          .filter((p) => p.defaultInstalled)
          .map((p) => p.id)
      );
    }
    // 保证不可卸载的系统核心（软件管理）始终在列，防访客把自己锁死
    for (const p of this.packages.values()) {
      if (p.removable === false) this.installed.add(p.id);
    }
    return this;
  }

  _saveInstalled() {
    safeWriteJson(STORAGE_INSTALLED, [...this.installed]);
  }

  isInstalled(id) {
    return this.installed.has(id);
  }

  getPackage(id) {
    return this.packages.get(id) || null;
  }

  listPackages() {
    return [...this.packages.values()];
  }

  listInstalled() {
    return [...this.packages.values()].filter((p) => this.installed.has(p.id));
  }

  listAvailable() {
    return [...this.packages.values()].filter((p) => !this.installed.has(p.id));
  }

  async loadManifest(id, { onRetry = null, signal = null } = {}) {
    if (!this.packages.has(id)) throw new Error(`目录里没有这个软件：${id}`);
    if (this.manifests.has(id)) return this.manifests.get(id);
    const pack = globalThis.__CHAINDESK_PACK__;
    if (pack?.manifests?.[id]) {
      const manifest = pack.manifests[id];
      this.manifests.set(id, manifest);
      return manifest;
    }
    const pkg = this.packages.get(id);
    const url = pkg.manifest ? `./${pkg.manifest.replace(/^\.\//, "")}` : `./apps/${id}/manifest.json`;
    const { bytes } = await fetchBytesWithRetry(url, {
      label: `软件包清单（${id}）`,
      fetchInit: { cache: "no-cache" },
      onRetry,
      signal,
    });
    const manifest = JSON.parse(new TextDecoder("utf-8").decode(bytes));
    this.manifests.set(id, manifest);
    return manifest;
  }

  async loadModule(manifest) {
    if (!this.isInstalled(manifest.id)) {
      throw new Error(`软件未安装：${manifest.id}`);
    }
    if (this.loadedModules.has(manifest.id)) {
      return this.loadedModules.get(manifest.id);
    }
    const entry = manifest.entry || "./js/site-runtime.js";
    const pack = globalThis.__CHAINDESK_PACK__;
    // 链上打包模式经 __CHAINDESK_PACK__ 按需加载模块；静态模式相对网页根目录解析
    const mod = pack?.importEntry
      ? await pack.importEntry(entry)
      : await import(new URL(entry, window.location.href).href);
    if (!this.isInstalled(manifest.id)) {
      throw new Error(`软件已卸载：${manifest.id}`);
    }
    this.loadedModules.set(manifest.id, mod);
    return mod;
  }

  install(id) {
    const pkg = this.packages.get(id);
    if (!pkg) return { ok: false, reason: "目录里没有这个软件（只允许安装经审核的目录软件）" };
    if (this.installed.has(id)) return { ok: true, already: true, pkg };

    this.installed.add(id);
    this._saveInstalled();
    if (this.wm) {
      this.wm.registerApp(this._toWmApp(pkg));
    }
    this._emit({ action: "install", id, pkg });
    return { ok: true, pkg };
  }

  uninstall(id) {
    const pkg = this.packages.get(id);
    if (!pkg) return { ok: false, reason: "目录里没有这个软件" };
    if (pkg.removable === false) return { ok: false, reason: "软件管理为系统必需，不能卸载" };
    if (!this.installed.has(id)) return { ok: true, already: true, pkg };

    // 1. 立即关闭窗口并中止所有进行中的请求/计时器
    if (this.wm) {
      this.wm.unregisterApp(id);
    }
    // 2. 清除该软件在浏览器里保存的数据与运行引用
    clearAppStorage(id);
    const oldMan = this.manifests.get(id);
    if (oldMan?.entry && globalThis.__CHAINDESK_PACK__?.revokeEntry) {
      globalThis.__CHAINDESK_PACK__.revokeEntry(oldMan.entry);
    }
    this.loadedModules.delete(id);
    this.manifests.delete(id);
    // 3. 更新已装清单
    this.installed.delete(id);
    this._saveInstalled();
    this._emit({ action: "uninstall", id, pkg });
    return { ok: true, pkg };
  }

  resetDefaults() {
    const defaults = new Set(
      [...this.packages.values()]
        .filter((p) => p.defaultInstalled || p.removable === false)
        .map((p) => p.id)
    );
    for (const id of [...this.installed]) {
      if (!defaults.has(id)) this.uninstall(id);
    }
    for (const id of defaults) {
      if (!this.installed.has(id)) this.install(id);
    }
    safeRemoveKey(STORAGE_INSTALLED);
    this._emit({ action: "reset" });
  }

  _toWmApp(pkg) {
    const pm = this;
    return {
      id: pkg.id,
      group: pkg.group || "sites",
      owner: pkg.owner || "21nand",
      author: pkg.author || "21nand",
      title: pkg.name,
      shortTitle: pkg.shortName || pkg.name,
      subtitle: pkg.summary || "",
      glyph: pkg.icon || "口",
      modeTag: typeLabel(pkg.type),
      width: pkg.window?.width || 720,
      height: pkg.window?.height || 540,
      mount(container, ctx) {
        let disposed = false;
        let innerCleanup = null;

        container.innerHTML = `<div class="pkg-loading"><span class="status-dot busy"></span><span>正在打开 ${pkg.name}…</span></div>`;

        (async () => {
          try {
            const manifest = await pm.loadManifest(pkg.id);
            const mod = await pm.loadModule(manifest);
            if (disposed || !pm.isInstalled(pkg.id)) return;
            const mountFn = mod.mountApp || mod.default;
            if (typeof mountFn !== "function") {
              throw new Error(`软件包入口缺少 mountApp：${pkg.id}`);
            }
            container.textContent = "";
            const res = mountFn(container, {
              ...ctx,
              pm,
              manifest,
              storage: createAppStorage(pkg.id),
            });
            if (typeof res === "function") {
              if (disposed) {
                try { res(); } catch { /* ignore */ }
              } else {
                innerCleanup = res;
              }
            }
          } catch (err) {
            if (!disposed) {
              container.innerHTML = `<div class="site-card-wrap"><div class="site-card"><p class="bad">无法打开 ${pkg.name}：${String(err?.message || err)}</p></div></div>`;
            }
          }
        })();

        return () => {
          disposed = true;
          if (innerCleanup) {
            try { innerCleanup(); } catch { /* ignore */ }
            innerCleanup = null;
          }
        };
      },
    };
  }
}
