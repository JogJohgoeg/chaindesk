// 《链上硬件物理》教科书阅读器：15 页完整目录 + 跨应用跳转 + iframe 内嵌阅读
import { PHYSICS_CHAPTERS, physicsUrl } from "../sites.js";

export function createPhysicsApp() {
  return {
    id: "physics",
    group: "core",
    title: "链上物理学",
    shortTitle: "物理学",
    subtitle: "链上计算机说明书（15 页 + 常数表）",
    glyph: "书",
    width: 960,
    height: 620,
    mount(container, { wm, win, opts }) {
      let currentId = (opts && opts.chapter) || "index";
      if (!PHYSICS_CHAPTERS.some((c) => c.id === currentId)) currentId = "index";

      container.innerHTML = `
        <div class="book-app">
          <div class="book-toolbar">
            <button type="button" class="btn-ghost btn-sm" id="bk-toggle-toc" title="显示或收起目录">目录</button>
            <select id="bk-select" class="book-select" aria-label="选择章节"></select>
            <div class="book-nav-btns">
              <button type="button" class="btn-ghost btn-sm" id="bk-prev" title="上一页">‹ 上一页</button>
              <button type="button" class="btn-ghost btn-sm" id="bk-next" title="下一页">下一页 ›</button>
            </div>
            <div class="book-jump-btns">
              <button type="button" class="q-chip" id="bk-go-cpc" title="打开链上计算机动手试">链上计算机</button>
              <button type="button" class="q-chip" id="bk-go-bard" title="打开吟游诗人动手试">吟游诗人</button>
              <a id="bk-ext" class="btn-ghost btn-sm" target="_blank" rel="noopener noreferrer">新标签打开 ↗</a>
            </div>
          </div>
          <div class="book-status">
            <span class="status-dot" id="bk-dot"></span>
            <span id="bk-status-text">正在打开…</span>
            <span id="bk-url-text" class="mono book-url"></span>
          </div>
          <div class="book-split">
            <aside class="book-toc" id="bk-toc" aria-label="章节目录"></aside>
            <div class="book-frame-wrap">
              <iframe id="bk-frame" class="site-iframe" title="链上硬件物理" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
            </div>
          </div>
        </div>
      `;

      const $ = (s) => container.querySelector(s);
      const selEl = $("#bk-select");
      const tocEl = $("#bk-toc");
      const prevBtn = $("#bk-prev");
      const nextBtn = $("#bk-next");
      const toggleBtn = $("#bk-toggle-toc");
      const extLink = $("#bk-ext");
      const dotEl = $("#bk-dot");
      const statusTxt = $("#bk-status-text");
      const urlTxt = $("#bk-url-text");
      const frameEl = $("#bk-frame");

      // 填充下拉框与左侧目录
      for (const ch of PHYSICS_CHAPTERS) {
        const opt = document.createElement("option");
        opt.value = ch.id;
        opt.textContent = `${ch.num} · ${ch.title}`;
        selEl.appendChild(opt);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "book-toc-item";
        btn.dataset.ch = ch.id;
        btn.innerHTML = `<span class="book-toc-num">${ch.num}</span><span class="book-toc-title">${ch.title}</span>`;
        btn.addEventListener("click", () => {
          loadChapter(ch.id);
          if (window.innerWidth <= 760) tocEl.classList.add("collapsed");
        });
        tocEl.appendChild(btn);
      }

      if (window.innerWidth <= 760) {
        tocEl.classList.add("collapsed");
      }

      let loadT0 = 0;

      function loadChapter(id) {
        const idx = PHYSICS_CHAPTERS.findIndex((c) => c.id === id);
        const ch = PHYSICS_CHAPTERS[idx >= 0 ? idx : 0];
        currentId = ch.id;
        const url = physicsUrl(ch.id);

        selEl.value = ch.id;
        extLink.href = url;
        urlTxt.textContent = url.replace(/^https:\/\//, "");
        prevBtn.disabled = idx <= 0;
        nextBtn.disabled = idx >= PHYSICS_CHAPTERS.length - 1;

        tocEl.querySelectorAll(".book-toc-item").forEach((el) => {
          el.classList.toggle("active", el.dataset.ch === ch.id);
        });

        loadT0 = performance.now();
        dotEl.className = "status-dot busy";
        statusTxt.textContent = `正在加载《${ch.num} ${ch.title}》…`;
        frameEl.src = url;
      }

      frameEl.addEventListener("load", () => {
        const ms = Math.round(performance.now() - loadT0);
        const ch = PHYSICS_CHAPTERS.find((c) => c.id === currentId);
        dotEl.className = "status-dot ok";
        statusTxt.textContent = `已加载《${ch ? ch.num + " " + ch.title : "教科书"}》（${ms} ms）`;
      });

      selEl.addEventListener("change", () => loadChapter(selEl.value));
      prevBtn.addEventListener("click", () => {
        const idx = PHYSICS_CHAPTERS.findIndex((c) => c.id === currentId);
        if (idx > 0) loadChapter(PHYSICS_CHAPTERS[idx - 1].id);
      });
      nextBtn.addEventListener("click", () => {
        const idx = PHYSICS_CHAPTERS.findIndex((c) => c.id === currentId);
        if (idx >= 0 && idx < PHYSICS_CHAPTERS.length - 1) loadChapter(PHYSICS_CHAPTERS[idx + 1].id);
      });
      toggleBtn.addEventListener("click", () => tocEl.classList.toggle("collapsed"));
      $("#bk-go-cpc").addEventListener("click", () => wm.openApp("chainpc"));
      $("#bk-go-bard").addEventListener("click", () => wm.openApp("bard"));

      // 已打开状态下再次从其他应用跳章
      win.onFocusOpts = (nextOpts) => {
        if (nextOpts && nextOpts.chapter) {
          loadChapter(nextOpts.chapter);
        }
      };

      loadChapter(currentId);
    },
  };
}
