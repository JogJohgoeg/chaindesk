// 关于软件包：原理、模型来源与许可、目录软件包一览、限制与实测可复核范围
import { rpcState } from "../../js/rpc.js";
import { escHtml } from "../../js/net.js";
import { typeLabel } from "../../js/pkg.js";

export function mountApp(container, { wm, pm }) {
  function render() {
    const bootSummary = rpcState.connected
      ? `当前已连 ${rpcState.chainKey.toUpperCase()}（chainId=${rpcState.chainId}），块 #${rpcState.block}，实测只读上限 ${rpcState.measuredGasCap?.toLocaleString("en-US") || "—"} gas，5,000 正控 ${rpcState.posCtlGas === 5000 ? "通过" : rpcState.posCtlGas}。`
      : "当前尚未连通节点。";

    const pkgs = pm.listPackages();
    const rows = pkgs.map((p) => {
      const isInst = pm.isInstalled(p.id);
      const src = p.source && p.source.startsWith("https://")
        ? `<code>${escHtml(p.source.replace(/^https:\/\//, ""))}</code>：`
        : "";
      return `<tr>
        <td><button type="button" class="about-open-link" data-open-id="${escHtml(p.id)}">${escHtml(p.name)}</button></td>
        <td>${escHtml(typeLabel(p.type))}</td>
        <td><span class="pill ${isInst ? "ok" : ""}">${isInst ? "已装" : "未装"}</span></td>
        <td>${src}${escHtml(p.summary || "")}</td>
      </tr>`;
    }).join("");

    const packMode = globalThis.__CHAINDESK_PACK__?.mode || "";
    const packVer = globalThis.__CHAINDESK_PACK__?.packVersion ? ` ${globalThis.__CHAINDESK_PACK__.packVersion}` : "";
    const honestWarnHtml = packMode === "full"
      ? `<p class="about-warn"><strong>照实说明（链上完整版${escHtml(packVer)}）：</strong>21nand system 外壳、代码、Rust-wasm 编译器与压缩后的两个模型字节码均存在 BNB Chain 合约容器 <code>282.732.tape</code> 中，由网关 Service Worker 逐字节核对后解压，运行前再次核对原始 SHA-256。推理与 C 程序执行仍走公开节点只读 <code>eth_call</code> + 状态覆盖，不连钱包、不签名、不花钱。</p>`
      : `<p class="about-warn"><strong>照实说明：</strong>区块链上并没有存着 21nand system、这台计算机或这两个语言模型。每次运行都是浏览器向公开节点发出只读 <code>eth_call</code> 并附带状态覆盖（state override），把字节码临时放进空地址跑一遍，不部署、不连钱包、不签名、不发交易、不花钱。</p>`;

    container.innerHTML = `
      <div class="about-app">
        <h3>21nand system（试做原型，未经他人复核）</h3>
        ${honestWarnHtml}

        <h4>三个对外入口（<code>tape://282.732.tape/</code> 与 21nand system）</h4>
        <ul>
          <li><a href="https://desk.aihashrate.stream/" target="_blank" rel="noopener noreferrer" style="color:var(--accent)"><code>https://desk.aihashrate.stream/</code></a>：Cloudflare Pages 静态入口（21nand system）。</li>
          <li><a href="https://21nand.bem.city/" target="_blank" rel="noopener noreferrer" style="color:var(--accent)"><code>https://21nand.bem.city/</code></a>：链上完整版，经 bem.city 网关实时从 BNB Chain 读出并核对。</li>
          <li><a href="https://282-732.tapekit.org/" target="_blank" rel="noopener noreferrer" style="color:var(--accent)"><code>https://282-732.tapekit.org/</code></a>：链上完整版，经 TapeKit 官方网关实时从 BNB Chain 读出并核对。</li>
        </ul>

        <h4>里面跑的是什么（模型来历与许可）</h4>
        <ul>
          <li><strong>吟游诗人（Bard · TC16I001）</strong>：自研 972,800 三值权重 + E8 嵌入全整数语言模型，与 15 mm² 开源工艺（SKY130）芯片设计同款。打包为 2,023 KiB EVM 字节码（SWAR 16×16 乘加），客户端采用整数 Viterbi 分词与 W8 防重复规则。</li>
          <li><strong>stories260K</strong>：源自 Andrej Karpathy 开源项目 <code>llama2.c</code>（TinyStories 26 万参数模型，<strong>MIT License</strong>，Copyright (c) 2023 Andrej Karpathy），量化为 per-row INT8 并打包为 823 KiB EVM 字节码（SWAR 11×23 乘加）。</li>
          <li><strong>链上计算机（minc 第四版 · Rust-wasm + JS 双重校验）</strong>：核心编译器用零依赖 safe Rust 重写并编成 WebAssembly（<code>apps/chainpc/minc_wasm.wasm</code>，约 133 KiB，未装不加载），同时保留 JS 版 <code>minc.js</code> 做实时对照；每次编译两份都跑，逐字节一致才送往真链只读执行，不一致则拒绝运行并亮出两份结果。</li>
        </ul>

        <h4>软件目录（共 ${pkgs.length} 个已审核软件包，可在「软件管理」按需装卸）</h4>
        <p class="dim" style="font-size:12.5px">每个应用与站点均为 <code>apps/&lt;id&gt;/</code> 软件包，受 <code>apps/catalog.json</code> 统一管理；桌面 CSP 的 <code>frame-src</code> 仅放开目录内可嵌源，不提供从任意网址安装。未挂自定义域名的芯片图库 Worker 经公开页面 <code>nand.aihashrate.stream/gallery/</code> 访问；私有仓库不收录。</p>
        <div class="tok-table-wrap" style="max-height:240px;margin-bottom:10px">
          <table class="data-table about-sites-table">
            <thead>
              <tr><th>软件 / 站点</th><th>类型</th><th>状态</th><th>说明</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <h4>限制（说在前头）</h4>
        <ul>
          <li>两个模型都很小，<strong>只会续写简短英文儿童故事</strong>，不能对话、不懂中文、也不具备通用知识；受节点只读上限限制（BSC 官方约 5.5 亿 gas / 5 MiB；X Layer 约 5,000 万 gas / 10 MiB；publicnode 约 1 MiB 放不下大请求）。</li>
          <li><code>minc</code> 只是 C 的极小子集：只有 256 位有符号 <code>int</code> 与定长数组，不支持浮点、<code>char</code>、字符串、指针、结构体、递归和标准库。</li>
          <li>纯静态零依赖（无 CDN、无 npm、无外部字体、无统计脚本）；页面打开后仅做极轻量的链号/块号/5,000 正控探测，用户点击后才发大模型推理或外部站点探活请求；卸载后的软件不加载脚本、不探活。</li>
        </ul>

        <h4>本版实测可复核范围（仅列已实测对上的）</h4>
        <ul class="about-list-sm">
          <li><strong>语言模型真链逐字对拍（浏览器版 vs <code>chainllm.py</code>，4/4 逐字、逐 ID、逐 gas 一致）</strong>：
            BSC 吟游诗人 <code>"Once upon a time"</code>（6 词片，143,469,392 gas）、BSC 吟游诗人 <code>"One day, a little dog"</code>（6 词片，188,292,536 gas）、BSC stories260K <code>"Once upon a time"</code>（6 词片，36,717,223 gas）、X Layer stories260K <code>"One day"</code>（4 词片，21,193,954 gas）。未测过的开头不作保证。</li>
          <li><strong>编译器三方逐字节对拍（Rust-wasm / <code>minc.py</code> / <code>minc.js</code> 第四版）</strong>：
            共 2,796 段（3 个内置例子 + H 55 段 + RED 157 段 + RED v4 47 段 + 长链 2 段 + 桌面边界 32 段 + 2,500 段随机程序）全部逐字节一致（其中 <code>v4_tiny600</code> 需抬高 Python 默认递归上限；Rust 与 JS 直接通过）。另做 120,000 段模糊测试，Rust-wasm 0 崩溃、0 超时。<code>p1.c</code> 输入 1000 在 BSC 实测返回 500,500、执行 gas 46,101。</li>
        </ul>

        <h4>本次开机实测状态</h4>
        <p class="about-note mono">${escHtml(bootSummary)}</p>
        <p class="dim" style="font-size:12px;margin-top:8px">21nand system 源码仓库：<a href="https://github.com/JogJohgoeg/chaindesk" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">github.com/JogJohgoeg/chaindesk</a></p>
      </div>
    `;

    container.querySelectorAll("[data-open-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.openId;
        if (pm.isInstalled(id)) wm.openApp(id);
        else {
          wm.showToast(`「${id}」未安装，已打开软件管理`);
          wm.openApp("appstore");
        }
      });
    });
  }

  render();
  return pm.subscribe(render);
}
