// 关于应用：照实说明原理、模型来源与许可、限制、实测可复核范围与已接入站点清单
import { rpcState } from "../rpc.js";
import { SITE_CATALOG, PHYSICS_CHAPTERS } from "../sites.js";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function modeLabel(mode) {
  if (mode === "iframe") return "窗口内嵌";
  if (mode === "iframe-confirm") return "确认后内嵌";
  if (mode === "mcp" || mode === "shortlink" || mode === "tape-gw") return "只读工具";
  return "状态卡片";
}

export function createAboutApp() {
  return {
    id: "about",
    group: "core",
    title: "关于",
    shortTitle: "关于",
    subtitle: "原理、模型、站点清单与限制",
    glyph: "？",
    width: 680,
    height: 560,
    mount(container, { wm }) {
      const bootSummary = rpcState.connected
        ? `当前已连 ${rpcState.chainKey.toUpperCase()}（chainId=${rpcState.chainId}），块 #${rpcState.block}，实测只读上限 ${rpcState.measuredGasCap?.toLocaleString("en-US") || "—"} gas，5,000 正控 ${rpcState.posCtlGas === 5000 ? "通过" : rpcState.posCtlGas}。`
        : "当前尚未连通节点。";

      const siteRows = [
        `<tr>
          <td><button type="button" class="about-open-link" data-open-id="physics">链上物理学（${PHYSICS_CHAPTERS.length} 页）</button></td>
          <td>窗口内嵌</td>
          <td><code>nand.aihashrate.stream/physics/</code>：教科书《链上硬件物理》（第 0–11 章、常数表、实验索引、术语表），支持从吟游诗人 / 链上计算机跳章。</td>
        </tr>`,
        ...SITE_CATALOG.map((s) => `<tr>
          <td><button type="button" class="about-open-link" data-open-id="${esc(s.id)}">${esc(s.title)}</button></td>
          <td>${modeLabel(s.mode)}</td>
          <td><code>${esc(s.url.replace(/^https:\/\//, ""))}</code>：${esc(s.desc)}</td>
        </tr>`),
      ].join("");

      container.innerHTML = `
        <div class="about-app">
          <h3>链上桌面（ChainDesk · 试做原型，未经他人复核）</h3>
          <p class="about-warn"><strong>照实说明：</strong>区块链上并没有存着这台桌面、这台计算机或这两个语言模型。每次运行都是浏览器向公开节点发出只读 <code>eth_call</code> 并附带状态覆盖（state override），把字节码临时放进空地址跑一遍，不部署、不连钱包、不签名、不发交易、不花钱。</p>

          <h4>里面跑的是什么（模型来历与许可）</h4>
          <ul>
            <li><strong>吟游诗人（Bard · TC16I001）</strong>：自研 972,800 三值权重 + E8 嵌入全整数语言模型，与 15 mm² 开源工艺（SKY130）芯片设计同款。打包为 2,023 KiB EVM 字节码（SWAR 16×16 乘加），客户端采用整数 Viterbi 分词与 W8 防重复规则。</li>
            <li><strong>stories260K</strong>：源自 Andrej Karpathy 开源项目 <code>llama2.c</code>（TinyStories 26 万参数模型，<strong>MIT License</strong>，Copyright (c) 2023 Andrej Karpathy），量化为 per-row INT8 并打包为 823 KiB EVM 字节码（SWAR 11×23 乘加）。</li>
            <li><strong>链上计算机（minc 第四版）</strong>：浏览器内嵌小 C 子集编译器，把 C 源码直接编成 EVM 字节码（256 位有符号 <code>int</code>，局部变量优先放栈上），随只读调用交给节点执行并返回 <code>main()</code> 的值与执行 gas。</li>
          </ul>

          <h4>桌面已接入的公开站点（共 ${SITE_CATALOG.length + 1} 项，均已核实）</h4>
          <p class="dim" style="font-size:12.5px">桌面本身不带任何统计脚本，CSP 的 <code>frame-src</code> 仅放开白名单内可嵌站点；其余禁止嵌入或依赖 Service Worker 的站点以只读工具或状态卡接入，点击即实时探活，不并发猛打。未挂自定义域名的芯片图库 Worker 通过同源公开页面 <code>nand.aihashrate.stream/gallery/</code> 访问；私有仓库不收录。</p>
          <div class="tok-table-wrap" style="max-height:240px;margin-bottom:10px">
            <table class="data-table about-sites-table">
              <thead>
                <tr><th>站点 / 应用</th><th>接入方式</th><th>说明（均取自各站页面或仓库公开介绍）</th></tr>
              </thead>
              <tbody>${siteRows}</tbody>
            </table>
          </div>

          <h4>限制（说在前头）</h4>
          <ul>
            <li>两个模型都很小，<strong>只会续写简短英文儿童故事</strong>，不能对话、不懂中文、也不具备通用知识；受节点只读上限限制（BSC 官方约 5.5 亿 gas / 5 MiB；X Layer 约 5,000 万 gas / 10 MiB；publicnode 约 1 MiB 放不下大请求）。</li>
            <li><code>minc</code> 只是 C 的极小子集：只有 256 位有符号 <code>int</code> 与定长数组，不支持浮点、<code>char</code>、字符串、指针、结构体、递归和标准库。</li>
            <li>纯静态零依赖（无 CDN、无 npm、无外部字体、无统计脚本）；页面打开后仅做极轻量的链号/块号/5,000 正控探测，用户点击后才发大模型推理或外部站点探活请求。</li>
          </ul>

          <h4>本版实测可复核范围（仅列已实测对上的）</h4>
          <ul class="about-list-sm">
            <li><strong>语言模型真链逐字对拍（浏览器版 vs <code>chainllm.py</code>，4/4 逐字、逐 ID、逐 gas 一致）</strong>：
              BSC 吟游诗人 <code>"Once upon a time"</code>（6 词片，143,469,392 gas）、BSC 吟游诗人 <code>"One day, a little dog"</code>（6 词片，188,292,536 gas）、BSC stories260K <code>"Once upon a time"</code>（6 词片，36,717,223 gas）、X Layer stories260K <code>"One day"</code>（4 词片，21,193,954 gas）。未测过的开头不作保证。</li>
            <li><strong>编译器逐字节对拍（浏览器 <code>minc.js</code> vs <code>minc.py</code> 第四版）</strong>：
              13 段合法 C 程序（含 <code>p0.c</code>、<code>p1.c</code>、<code>p2.c</code> 及算术/位运算/短路/循环/遮蔽/数组复合赋值/256 位字面量/18 局部变量退回内存等）字节码与 SHA-256 全部逐字节一致；19 段非法程序同样报错拒绝。<code>p1.c</code> 输入 1000 在 BSC 实测返回 500,500、执行 gas 46,101。</li>
          </ul>

          <h4>本次开机实测状态</h4>
          <p class="about-note mono">${esc(bootSummary)}</p>
          <p class="dim" style="font-size:12px;margin-top:8px">桌面源码仓库：<a href="https://github.com/JogJohgoeg/chaindesk" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">github.com/JogJohgoeg/chaindesk</a></p>
        </div>
      `;

      container.querySelectorAll("[data-open-id]").forEach((btn) => {
        btn.addEventListener("click", () => wm.openApp(btn.dataset.openId));
      });
    },
  };
}
