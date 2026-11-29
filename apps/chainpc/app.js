// 链上计算机软件包：写 C 子集源码 → 本机 Rust-wasm 编译并与 JS 版逐字节对照 → 真链只读执行
import { rpcState } from "../../js/rpc.js";
import { C_EXAMPLES, compileOnly, runCOnChain, DualCompileMismatchError, unloadRustMinc } from "../../js/chainpc.js";

export function mountApp(container, { wm, storage }) {
  let abortCtrl = null;
  let timerId = null;

  container.innerHTML = `
    <div class="cpc-app">
      <div class="field-row">
        <div class="field" style="flex:2 1 180px">
          <label for="cpc-ex">现成例子</label>
          <select id="cpc-ex">
            <option value="p1">${C_EXAMPLES.p1.title}</option>
            <option value="p0">${C_EXAMPLES.p0.title}</option>
            <option value="p2">${C_EXAMPLES.p2.title}</option>
            <option value="">（自己写）</option>
          </select>
        </div>
        <div class="field" style="flex:1 1 110px">
          <label for="cpc-chain">链</label>
          <select id="cpc-chain">
            <option value="bsc">BSC（5.5 亿 gas）</option>
            <option value="xlayer">X Layer（5,000 万 gas）</option>
          </select>
        </div>
        <div class="field" style="flex:1.4 1 140px">
          <label for="cpc-inputs">输入 input(0) input(1)…</label>
          <input id="cpc-inputs" class="mono" type="text" value="${C_EXAMPLES.p1.inputs}" placeholder="空格隔开，支持 0x 十六进制">
        </div>
      </div>

      <div class="field" style="flex:1;min-height:150px">
        <label for="cpc-src">C 源码（minc 第四版 Rust-wasm 编译 + JS 逐字节对照：256 位有符号 int，不支持浮点/char/指针/递归）</label>
        <textarea id="cpc-src" class="mono cpc-editor" spellcheck="false"></textarea>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button id="cpc-run" class="btn" type="button">编译并在真链运行</button>
        <button id="cpc-check" class="btn-ghost" type="button">仅本机编译检查</button>
        <button id="cpc-stop" class="btn-danger hidden" type="button">停止</button>
        <span id="cpc-compile-tag" class="mono" style="font-size:12px;color:var(--muted)"></span>
      </div>

      <div id="cpc-verify" class="mono" style="font-size:12px;color:var(--muted);padding:4px 8px;border-radius:6px;background:rgba(255,255,255,0.03);border:1px solid var(--border)">
        双编译器对照：每次编译均同时跑 Rust (wasm) 与 JS 两份实现，逐字节一致才允许上链执行。
      </div>

      <div class="doc-jump-bar">
        <span>教科书参考：</span>
        <button type="button" class="q-chip" data-book="representation">第 2 章 表示与编译</button>
        <button type="button" class="q-chip" data-book="memory">第 3 章 内存与大电路</button>
        <button type="button" class="q-chip" data-book="energy">第 1 章 能量</button>
        <button type="button" class="q-chip" data-book="constants">常数表</button>
      </div>

      <div id="cpc-status" class="status-bar">
        <span class="status-dot"></span>
        <span id="cpc-status-text">就绪：点击「编译并在真链运行」，只读调用不花钱。</span>
      </div>

      <div class="bard-metrics">
        <div class="metric-box"><span>main 返回值（有符号）</span><b id="cpc-ret" class="acc">—</b></div>
        <div class="metric-box"><span>执行 gas</span><b id="cpc-gas">—</b></div>
        <div class="metric-box"><span>EVM 字节码</span><b id="cpc-bytes">—</b></div>
        <div class="metric-box"><span>区块 / 用时</span><b id="cpc-blk">—</b></div>
      </div>

      <div id="cpc-detail" class="cpc-detail mono">等待运行…</div>
    </div>
  `;

  const $ = (s) => container.querySelector(s);
  const exSel = $("#cpc-ex");
  const chainSel = $("#cpc-chain");
  const inpEl = $("#cpc-inputs");
  const srcEl = $("#cpc-src");
  const runBtn = $("#cpc-run");
  const chkBtn = $("#cpc-check");
  const stopBtn = $("#cpc-stop");
  const tagEl = $("#cpc-compile-tag");
  const verifyEl = $("#cpc-verify");
  const stBar = $("#cpc-status");
  const stTxt = $("#cpc-status-text");
  const detailEl = $("#cpc-detail");

  chainSel.value = rpcState.chainKey || "bsc";
  const savedSrc = storage.get("draft", null);
  if (typeof savedSrc === "string" && savedSrc.trim()) {
    srcEl.value = savedSrc;
    exSel.value = "";
  } else {
    srcEl.value = C_EXAMPLES.p1.src;
  }

  function setStatus(cls, text) {
    stBar.className = "status-bar " + cls;
    stTxt.textContent = text;
  }

  function setVerify(state, text) {
    verifyEl.textContent = text;
    if (state === "ok") {
      verifyEl.style.color = "var(--ok, #4ade80)";
      verifyEl.style.borderColor = "rgba(74,222,128,0.35)";
    } else if (state === "bad") {
      verifyEl.style.color = "var(--bad, #f87171)";
      verifyEl.style.borderColor = "rgba(248,113,113,0.45)";
    } else {
      verifyEl.style.color = "var(--muted)";
      verifyEl.style.borderColor = "var(--border)";
    }
  }

  function clearTimer() {
    if (timerId) { clearInterval(timerId); timerId = null; }
  }

  exSel.addEventListener("change", () => {
    const ex = C_EXAMPLES[exSel.value];
    if (!ex) return;
    srcEl.value = ex.src;
    inpEl.value = ex.inputs;
    tagEl.textContent = "";
    storage.remove("draft");
  });

  srcEl.addEventListener("input", () => {
    if (exSel.value && C_EXAMPLES[exSel.value]?.src !== srcEl.value) {
      exSel.value = "";
    }
    storage.set("draft", srcEl.value);
  });

  chkBtn.addEventListener("click", async () => {
    try {
      const c = await compileOnly(srcEl.value, {
        onStatus: (msg) => setStatus("busy", msg),
      });
      tagEl.textContent = `编译通过：${c.codeBytes} B · sha256 ${c.codeSha.slice(0, 16)}…`;
      setVerify("ok", `${c.verifyLine}（${c.codeBytes} B · Rust ${c.rustMs} ms / JS ${c.jsMs} ms）`);
      $("#cpc-bytes").textContent = `${c.codeBytes} B`;
      setStatus("ok", `本机编译通过（${c.codeBytes} 字节 EVM，${c.verifyLine}，未连链）。`);
      detailEl.textContent = `${c.verifyLine}\nbytecode (${c.codeBytes}B, sha256=${c.codeSha}):\n0x${c.codeHex}`;
    } catch (err) {
      if (err instanceof DualCompileMismatchError) {
        tagEl.textContent = "两份编译不一致（已拒）";
        setVerify("bad", "Rust 版与 JS 版编译结果不一致，已拒绝运行");
        setStatus("bad", err.message);
        detailEl.textContent = err.detail;
      } else {
        tagEl.textContent = "编译报错";
        setVerify("", "两份编译器均拒绝该源码（语法或语义不合法）。");
        setStatus("bad", `编译失败：${err?.message || err}`);
        detailEl.textContent = String(err?.message || err);
      }
    }
  });

  async function startRun() {
    if (abortCtrl) return;
    abortCtrl = new AbortController();
    runBtn.disabled = true;
    stopBtn.classList.remove("hidden");

    const tStart = performance.now();
    let lastPhase = "正在编译并发出只读请求…";
    setStatus("busy", `${lastPhase}（0.0s）`);
    timerId = setInterval(() => {
      const sec = ((performance.now() - tStart) / 1000).toFixed(1);
      stTxt.textContent = `${lastPhase}（已等 ${sec}s）`;
    }, 120);

    try {
      const r = await runCOnChain({
        src: srcEl.value,
        inputsStr: inpEl.value,
        chainKey: chainSel.value,
        app: "链上计算机",
        signal: abortCtrl.signal,
        onStatus: (msg) => {
          lastPhase = msg;
          const sec = ((performance.now() - tStart) / 1000).toFixed(1);
          stTxt.textContent = `${msg}（已等 ${sec}s）`;
        },
      });
      clearTimer();
      $("#cpc-ret").textContent = r.retSigned.toString();
      $("#cpc-gas").textContent = r.execGas.toLocaleString("en-US");
      $("#cpc-bytes").textContent = `${r.codeBytes} B`;
      $("#cpc-blk").textContent = `${r.chain} #${r.block}`;
      tagEl.textContent = `sha256 ${r.codeSha.slice(0, 16)}…`;
      setVerify("ok", `${r.verifyLine}（${r.codeBytes} B · Rust ${r.rustMs} ms / JS ${r.jsMs} ms）`);
      setStatus("ok", `完成：返回值 ${r.retSigned}，执行 gas ${r.execGas.toLocaleString("en-US")}，用时 ${r.seconds.toFixed(2)}s。`);
      detailEl.textContent = [
        `编译校验：${r.verifyLine}（Rust ${r.rustMs} ms / JS ${r.jsMs} ms）`,
        `结果（有符号）：${r.retSigned.toString()}`,
        `结果（无符号）：${r.retUnsigned.toString()}`,
        `结果（32B Hex）：${r.retHex}`,
        `执行 gas：${r.execGas.toLocaleString("en-US")}（不含 21,000 基础费和 calldata 费；calldata 0字节=${r.calldataZero}，非0字节=${r.calldataNonZero}）`,
        `链与节点：${r.chain}（chainId=${r.chainId}）· ${r.rpc} · 块 #${r.block}`,
        `字节码：${r.codeBytes} 字节 · sha256 ${r.codeSha}`,
      ].join("\n");
    } catch (err) {
      clearTimer();
      if (err?.name === "AbortError") {
        setStatus("", "已手动停止。");
      } else if (err instanceof DualCompileMismatchError) {
        setVerify("bad", "Rust 版与 JS 版编译结果不一致，已拒绝运行");
        setStatus("bad", err.message);
        detailEl.textContent = err.detail;
      } else {
        setStatus("bad", `出错：${err?.message || err}`);
        detailEl.textContent = String(err?.message || err);
      }
    } finally {
      abortCtrl = null;
      runBtn.disabled = false;
      stopBtn.classList.add("hidden");
    }
  }

  runBtn.addEventListener("click", startRun);
  stopBtn.addEventListener("click", () => {
    if (abortCtrl) abortCtrl.abort();
  });
  container.querySelectorAll("[data-book]").forEach((btn) => {
    btn.addEventListener("click", () => {
      wm.openApp("physics", {
        chapter: btn.dataset.book,
        missingHint: "「链上物理学」已卸载，请先在软件管理里重新安装",
      });
    });
  });

  return () => {
    clearTimer();
    if (abortCtrl) abortCtrl.abort();
    unloadRustMinc();
  };
}
