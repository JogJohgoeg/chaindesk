// 终端软件包：命令行操作吟游诗人、链上计算机、软件包装卸、链切换、gas 统计与开机日志
import { CHAINS, rpcState, probeNode } from "../../js/rpc.js";
import { generateOnChain, MODEL_META } from "../../js/chainllm.js";
import { C_EXAMPLES, runCOnChain } from "../../js/chainpc.js";
import { typeLabel } from "../../js/pkg.js";

function splitArgs(line) {
  const out = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && i + 1 < line.length) cur += line[++i];
      else if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = ""; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function mountApp(container, { wm, pm }) {
  let runningCtrl = null;
  const history = [];
  let histIdx = 0;

  container.innerHTML = `
    <div class="term-app">
      <div class="term-quick">
        <button type="button" class="q-chip" data-cmd="help">help</button>
        <button type="button" class="q-chip" data-cmd='bard "Once upon a time" -n 8'>bard 示例</button>
        <button type="button" class="q-chip" data-cmd="runc p1 1000">runc p1 1000</button>
        <button type="button" class="q-chip" data-cmd="sites">sites</button>
        <button type="button" class="q-chip" data-cmd="pkg list">pkg list</button>
        <button type="button" class="q-chip" data-cmd="gas">gas</button>
        <button type="button" class="q-chip" data-cmd="dmesg">dmesg</button>
      </div>
      <div id="term-out" class="term-out mono" aria-live="polite"></div>
      <form id="term-form" class="term-input-row">
        <span class="term-prompt mono">chain$</span>
        <input id="term-in" class="mono" type="text" autocomplete="off" spellcheck="false" placeholder='敲命令，例如 help / sites / pkg list / open physics constants'>
        <button id="term-stop" class="btn-danger hidden" type="button" style="padding:5px 9px;font-size:12px">停</button>
      </form>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const outEl = $("#term-out");
  const formEl = $("#term-form");
  const inEl = $("#term-in");
  const stopBtn = $("#term-stop");

  function printLine(text, cls = "") {
    const div = document.createElement("div");
    div.className = "term-line " + cls;
    div.textContent = text;
    outEl.appendChild(div);
    outEl.scrollTop = outEl.scrollHeight;
    return div;
  }

  printLine("21nand system 终端（只读模式，不连钱包不花钱）。敲 help 看命令。", "dim");

  async function runCommand(raw) {
    const line = raw.trim();
    if (!line) return;
    if (runningCtrl) {
      if (line === "stop") { runningCtrl.abort(); return; }
      printLine("上一条命令还在等节点，先点「停」或等它回来。", "warn");
      return;
    }

    history.push(line);
    histIdx = history.length;
    printLine(`chain$ ${line}`, "cmd");

    const args = splitArgs(line);
    const cmd = args[0].toLowerCase();

    if (cmd === "clear") { outEl.textContent = ""; return; }

    if (cmd === "help" || cmd === "?") {
      printLine([
        "可用命令：",
        '  bard "开头" [-n 8] [--model bard|stories260k] [--chain bsc|xlayer] [--no-w8]  真链续写故事（需已装 bard）',
        "  runc <p0|p1|p2> [输入…] [--chain bsc|xlayer]                                跑内置 C 例子（需已装 chainpc）",
        '  runc -e "int main(){ return 1+2; }" [输入…]                                 直接编并跑一句 C',
        "  sites                                                                       列出当前已装的软件与站点",
        "  open <编号> [章节]                                                          打开已装软件（如 open physics constants）",
        "  pkg <list|install|remove|reset> [编号]                                      查看/安装/卸载目录内软件",
        "  chain [bsc|xlayer]                                                          看当前链或切链重测",
        "  gas [probe]                                                                 看本次累计 gas，加 probe 重测节点上限",
        "  dmesg                                                                       看开机自检日志",
        "  clear                                                                       清屏",
      ].join("\n"));
      return;
    }

    if (cmd === "sites") {
      const installed = pm.listInstalled();
      printLine(`当前已安装 ${installed.length} 个软件（卸载的不再列出；敲 pkg list 看完整目录）：`, "ok");
      for (const p of installed) {
        printLine(`  ${p.id.padEnd(14, " ")} [${typeLabel(p.type)}] ${p.name} — ${p.summary || ""}`);
      }
      return;
    }

    if (cmd === "pkg") {
      const sub = (args[1] || "list").toLowerCase();
      if (sub === "list") {
        printLine(`目录共 ${pm.listPackages().length} 个已审核软件（已装 ${pm.listInstalled().length}）：`, "ok");
        for (const p of pm.listPackages()) {
          const st = pm.isInstalled(p.id) ? "[已装]" : "[未装]";
          printLine(`  ${st} ${p.id.padEnd(14, " ")} v${p.version} ${p.name} — ${p.summary || ""}`, pm.isInstalled(p.id) ? "" : "dim");
        }
        return;
      }
      if (sub === "install") {
        const id = args[2];
        if (!id) { printLine("用法：pkg install <编号>", "warn"); return; }
        const r = pm.install(id);
        printLine(r.ok ? `已安装：${id}（${r.pkg.name}）` : r.reason, r.ok ? "ok" : "bad");
        return;
      }
      if (sub === "remove" || sub === "uninstall") {
        const id = args[2];
        if (!id) { printLine("用法：pkg remove <编号>", "warn"); return; }
        const r = pm.uninstall(id);
        printLine(r.ok ? `已卸载并清理数据：${id}` : r.reason, r.ok ? "ok" : "bad");
        return;
      }
      if (sub === "reset") {
        pm.resetDefaults();
        printLine("已恢复默认安装列表。", "ok");
        return;
      }
      printLine("用法：pkg list | pkg install <编号> | pkg remove <编号> | pkg reset", "warn");
      return;
    }

    if (cmd === "dmesg") {
      for (const item of rpcState.bootLog) {
        printLine(`[${item.sec}s] ${item.msg}`, item.cls || "");
      }
      return;
    }

    if (cmd === "open") {
      const target = args[1];
      if (!target) {
        printLine("用法：open <编号> [章节]（敲 sites 看已装软件编号）", "warn");
        return;
      }
      if (!pm.isInstalled(target)) {
        const exists = pm.getPackage(target);
        printLine(
          exists
            ? `「${target}」当前未安装，敲 pkg install ${target} 或到软件管理里安装。`
            : `没有这个应用：${target}（敲 sites 或 pkg list 查看）`,
          "bad"
        );
        return;
      }
      const opts = target === "physics" && args[2] ? { chapter: args[2] } : {};
      const ok = wm.openApp(target, opts);
      printLine(ok ? `已打开：${target}${opts.chapter ? " (" + opts.chapter + ")" : ""}` : `无法打开：${target}`, ok ? "ok" : "bad");
      return;
    }

    if (cmd === "gas") {
      if (args[1] === "probe") {
        runningCtrl = new AbortController();
        stopBtn.classList.remove("hidden");
        printLine(`已发出：探测 ${CHAINS[rpcState.chainKey].name} 只读 gas 上限与 5,000 正控…`, "dim");
        try {
          await probeNode(rpcState.chainKey, rpcState.rpcUrl, {
            app: "终端",
            onLine: (m, c) => printLine(m, c || ""),
          });
        } catch (err) {
          printLine(`探测失败：${err?.message || err}`, "bad");
        } finally {
          runningCtrl = null;
          stopBtn.classList.add("hidden");
        }
        return;
      }
      printLine([
        `本次会话累计执行 gas：${rpcState.totalExecGas.toLocaleString("en-US")}`,
        `RPC 请求次数：${rpcState.totalRequests} 次 · 发出总流量 ${(rpcState.totalReqBytes / 1024).toFixed(1)} KiB`,
        `当前链实测上限：${rpcState.measuredGasCap ? rpcState.measuredGasCap.toLocaleString("en-US") + " gas" : "未测"} · 正控：${rpcState.posCtlGas ?? "未测"}`,
      ].join("\n"), "ok");
      const recent = rpcState.history.slice(0, 5);
      if (recent.length) {
        printLine("最近 5 次调用：", "dim");
        for (const r of recent) {
          printLine(`  #${r.id} [${r.app}] ${r.action} · ${r.chain} #${r.block ?? "?"} · ${r.execGas != null ? r.execGas.toLocaleString("en-US") + " gas" : "-"} · ${r.ms}ms`);
        }
      }
      return;
    }

    if (cmd === "chain") {
      const want = args[1]?.toLowerCase();
      if (!want) {
        const c = CHAINS[rpcState.chainKey];
        printLine(`当前链：${c.name}（chainId=${c.chainId}）· 节点 ${rpcState.rpcUrl} · 块 #${rpcState.block ?? "?"}`);
        printLine("可切链：chain bsc 或 chain xlayer", "dim");
        return;
      }
      if (!CHAINS[want]) {
        printLine(`只支持 bsc 或 xlayer，不认 ${want}`, "bad");
        return;
      }
      runningCtrl = new AbortController();
      stopBtn.classList.remove("hidden");
      printLine(`已发出：切到 ${CHAINS[want].name}（${CHAINS[want].rpc}）并核链号/块号/上限…`, "dim");
      try {
        await probeNode(want, CHAINS[want].rpc, {
          app: "终端",
          onLine: (m, c) => printLine(m, c || ""),
        });
      } catch (err) {
        printLine(`切链失败：${err?.message || err}`, "bad");
      } finally {
        runningCtrl = null;
        stopBtn.classList.add("hidden");
      }
      return;
    }

    if (cmd === "bard") {
      if (!pm.isInstalled("bard")) {
        printLine("「吟游诗人」已卸载，敲 pkg install bard 装回后再用。", "bad");
        return;
      }
      let modelId = "bard";
      let chainKey = rpcState.chainKey || "bsc";
      let maxTokens = 10;
      let useW8 = true;
      const posArgs = [];
      for (let i = 1; i < args.length; i++) {
        const a = args[i];
        if (a === "-n" && args[i + 1]) maxTokens = Math.max(1, Math.min(48, parseInt(args[++i], 10) || 10));
        else if (a === "--model" && args[i + 1]) modelId = args[++i];
        else if (a === "--chain" && args[i + 1]) chainKey = args[++i];
        else if (a === "--no-w8") useW8 = false;
        else posArgs.push(a);
      }
      if (!MODEL_META[modelId]) { printLine(`未知模型：${modelId}（可选 bard 或 stories260k）`, "bad"); return; }
      if (!CHAINS[chainKey]) { printLine(`未知链：${chainKey}（可选 bsc 或 xlayer）`, "bad"); return; }
      const prompt = posArgs.join(" ") || "Once upon a time";
      runningCtrl = new AbortController();
      stopBtn.classList.remove("hidden");
      const statusLine = printLine(`已发出：${MODEL_META[modelId].short} 在 ${CHAINS[chainKey].name} 准备中…`, "dim");
      const streamLine = printLine(prompt, "ok");

      try {
        const res = await generateOnChain({
          modelId, prompt, maxTokens, chainKey, useW8, app: "终端",
          signal: runningCtrl.signal,
          onStatus: (m) => { statusLine.textContent = m; },
          onToken: (info, allGen) => {
            streamLine.textContent = prompt + allGen;
            outEl.scrollTop = outEl.scrollHeight;
          },
        });
        statusLine.textContent = `完成：${res.steps.length} 词片 · ${res.totalExecGas.toLocaleString("en-US")} gas · ${res.totalSeconds.toFixed(2)}s · ${res.chain} #${res.blocks[0]}`;
      } catch (err) {
        if (err?.name === "AbortError") statusLine.textContent = "已停止。";
        else { statusLine.textContent = `出错：${err?.message || err}`; statusLine.className = "term-line bad"; }
      } finally {
        runningCtrl = null;
        stopBtn.classList.add("hidden");
      }
      return;
    }

    if (cmd === "runc") {
      if (!pm.isInstalled("chainpc")) {
        printLine("「链上计算机」已卸载，敲 pkg install chainpc 装回后再用。", "bad");
        return;
      }
      let chainKey = rpcState.chainKey || "bsc";
      let inlineCode = null;
      const rest = [];
      for (let i = 1; i < args.length; i++) {
        const a = args[i];
        if (a === "--chain" && args[i + 1]) chainKey = args[++i];
        else if (a === "-e" && args[i + 1]) inlineCode = args[++i];
        else rest.push(a);
      }
      if (!CHAINS[chainKey]) { printLine(`未知链：${chainKey}`, "bad"); return; }
      let src, inputsStr, label;
      if (inlineCode !== null) {
        src = inlineCode;
        inputsStr = rest.join(" ");
        label = "inline.c";
      } else {
        const exKey = (rest[0] || "p1").replace(/\.c$/i, "").toLowerCase();
        const ex = C_EXAMPLES[exKey];
        if (!ex) {
          printLine(`内置例子只有 p0、p1、p2；自定义代码请用 runc -e "int main(){ return 7; }"`, "bad");
          return;
        }
        src = ex.src;
        inputsStr = rest.length > 1 ? rest.slice(1).join(" ") : ex.inputs;
        label = ex.name;
      }

      runningCtrl = new AbortController();
      stopBtn.classList.remove("hidden");
      const statusLine = printLine(`已发出：编译 ${label} 并送往 ${CHAINS[chainKey].name}…`, "dim");
      try {
        const r = await runCOnChain({
          src, inputsStr, chainKey, app: "终端",
          signal: runningCtrl.signal,
          onStatus: (m) => { statusLine.textContent = m; },
        });
        statusLine.textContent = `完成：${label} (${r.codeBytes}B, sha256 ${r.codeSha.slice(0, 12)}…, ${r.verifyLine})`;
        printLine(`返回 = ${r.retSigned}（${r.retHex}） · 执行 gas = ${r.execGas.toLocaleString("en-US")} · ${r.chain} #${r.block} · ${r.seconds}s`, "ok");
      } catch (err) {
        if (err?.name === "AbortError") statusLine.textContent = "已停止。";
        else { statusLine.textContent = `出错：${err?.message || err}`; statusLine.className = "term-line bad"; }
      } finally {
        runningCtrl = null;
        stopBtn.classList.add("hidden");
      }
      return;
    }

    printLine(`不认的命令：${cmd}（敲 help 看用法）`, "bad");
  }

  formEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = inEl.value;
    inEl.value = "";
    runCommand(v);
  });

  inEl.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (histIdx > 0) { histIdx -= 1; inEl.value = history[histIdx]; }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (histIdx < history.length - 1) { histIdx += 1; inEl.value = history[histIdx]; }
      else { histIdx = history.length; inEl.value = ""; }
    } else if (e.ctrlKey && e.key.toLowerCase() === "c" && runningCtrl) {
      runningCtrl.abort();
    }
  });

  stopBtn.addEventListener("click", () => {
    if (runningCtrl) runningCtrl.abort();
  });

  container.querySelectorAll(".q-chip").forEach((btn) => {
    btn.addEventListener("click", () => runCommand(btn.dataset.cmd));
  });

  return () => {
    if (runningCtrl) runningCtrl.abort();
  };
}
