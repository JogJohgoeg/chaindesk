// 吟游诗人应用：在真链上只读逐字续写英文故事
import { CHAINS, rpcState } from "../rpc.js";
import { MODEL_META, generateOnChain } from "../chainllm.js";

export function createBardApp() {
  return {
    id: "bard",
    group: "core",
    title: "吟游诗人",
    shortTitle: "吟游诗人",
    subtitle: "真链只读逐字续写故事",
    glyph: "诗",
    width: 680,
    height: 555,
    mount(container, { wm }) {
      let abortCtrl = null;
      let timerId = null;

      container.innerHTML = `
        <div class="bard-app">
          <div class="field-row">
            <div class="field" style="flex:2 1 200px">
              <label for="bard-model">模型</label>
              <select id="bard-model">
                <option value="bard">${MODEL_META.bard.label}</option>
                <option value="stories260k">${MODEL_META.stories260k.label}</option>
              </select>
            </div>
            <div class="field" style="flex:1 1 110px">
              <label for="bard-chain">链</label>
              <select id="bard-chain">
                <option value="bsc">BSC（5.5 亿 gas）</option>
                <option value="xlayer">X Layer（5,000 万 gas）</option>
              </select>
            </div>
            <div class="field" style="flex:0 1 88px">
              <label for="bard-max">最多词片</label>
              <input id="bard-max" type="number" min="1" max="48" value="12">
            </div>
          </div>

          <div class="field-row" style="align-items:stretch">
            <div class="field" style="flex:1 1 220px">
              <label for="bard-prompt">故事开头（英文）</label>
              <input id="bard-prompt" type="text" value="Once upon a time" placeholder="例如：Once upon a time">
            </div>
            <div style="display:flex;gap:6px;align-items:flex-end;flex:none">
              <button id="bard-run" class="btn" type="button">链上续写</button>
              <button id="bard-stop" class="btn-danger hidden" type="button">停止</button>
            </div>
          </div>

          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--muted)">
            <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer">
              <input id="bard-w8" type="checkbox" checked style="width:auto">
              <span>W8 防重复规则（仅吟游诗人）</span>
            </label>
            <span id="bard-model-desc">${MODEL_META.bard.desc}</span>
          </div>

          <div class="doc-jump-bar">
            <span>教科书参考：</span>
            <button type="button" class="q-chip" data-book="power">第 4 章 上限</button>
            <button type="button" class="q-chip" data-book="ceiling">第 10 章 算力天花板</button>
            <button type="button" class="q-chip" data-book="chain">第 11 章 链本身算力</button>
            <button type="button" class="q-chip" data-book="constants">常数表</button>
          </div>

          <div id="bard-status" class="status-bar">
            <span class="status-dot"></span>
            <span id="bard-status-text">就绪：点「链上续写」把模型字节码随只读 eth_call 送进节点算。</span>
          </div>

          <div id="bard-output" class="bard-output" aria-live="polite">
            <span class="bard-prompt-part">Once upon a time</span><span class="bard-gen-part"></span>
          </div>

          <div class="bard-metrics">
            <div class="metric-box"><span>已出词片</span><b id="bm-toks">0</b></div>
            <div class="metric-box"><span>本次执行 gas</span><b id="bm-gas" class="acc">0</b></div>
            <div class="metric-box"><span>单字均 gas</span><b id="bm-avg">—</b></div>
            <div class="metric-box"><span>区块 / 用时</span><b id="bm-blk">—</b></div>
          </div>

          <div class="tok-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>词片</th>
                  <th>ID</th>
                  <th>执行 gas</th>
                  <th>用时</th>
                  <th>块号</th>
                  <th>备注</th>
                </tr>
              </thead>
              <tbody id="bard-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      const $ = (sel) => container.querySelector(sel);
      const modelSel = $("#bard-model");
      const chainSel = $("#bard-chain");
      const maxInp = $("#bard-max");
      const promptInp = $("#bard-prompt");
      const w8Chk = $("#bard-w8");
      const descEl = $("#bard-model-desc");
      const runBtn = $("#bard-run");
      const stopBtn = $("#bard-stop");
      const stBar = $("#bard-status");
      const stTxt = $("#bard-status-text");
      const outBox = $("#bard-output");
      const tbody = $("#bard-tbody");

      chainSel.value = rpcState.chainKey || "bsc";

      modelSel.addEventListener("change", () => {
        const m = MODEL_META[modelSel.value];
        descEl.textContent = m.desc;
        w8Chk.disabled = modelSel.value !== "bard";
      });

      function setStatus(cls, text) {
        stBar.className = "status-bar " + cls;
        stTxt.textContent = text;
      }

      function clearTimer() {
        if (timerId) { clearInterval(timerId); timerId = null; }
      }

      async function startRun() {
        if (abortCtrl) return;
        const prompt = promptInp.value;
        const modelId = modelSel.value;
        const chainKey = chainSel.value;
        const maxTokens = Math.max(1, Math.min(48, parseInt(maxInp.value, 10) || 12));
        const useW8 = w8Chk.checked;

        abortCtrl = new AbortController();
        runBtn.disabled = true;
        stopBtn.classList.remove("hidden");
        tbody.textContent = "";

        // 400ms 内立刻给出可见反馈与计时
        const tStart = performance.now();
        let lastPhase = "已发出请求，正在准备模型与节点…";
        setStatus("busy", `${lastPhase}（0.0s）`);
        timerId = setInterval(() => {
          const sec = ((performance.now() - tStart) / 1000).toFixed(1);
          stTxt.textContent = `${lastPhase}（已等 ${sec}s）`;
        }, 120);

        outBox.innerHTML = "";
        const pSpan = document.createElement("span");
        pSpan.className = "bard-prompt-part";
        pSpan.textContent = prompt;
        const gSpan = document.createElement("span");
        gSpan.className = "bard-gen-part";
        const curSpan = document.createElement("span");
        curSpan.className = "bard-cursor";
        outBox.append(pSpan, gSpan, curSpan);

        $("#bm-toks").textContent = "0";
        $("#bm-gas").textContent = "0";
        $("#bm-avg").textContent = "—";
        $("#bm-blk").textContent = "等待节点…";

        let sumGas = 0;
        let decGas = 0;
        let decCnt = 0;

        try {
          const res = await generateOnChain({
            modelId,
            prompt,
            maxTokens,
            chainKey,
            useW8,
            app: "吟游诗人",
            signal: abortCtrl.signal,
            onStatus: (msg) => {
              lastPhase = msg;
              const sec = ((performance.now() - tStart) / 1000).toFixed(1);
              stTxt.textContent = `${msg}（已等 ${sec}s）`;
            },
            onToken: (info, allGen) => {
              gSpan.textContent = allGen;
              outBox.scrollTop = outBox.scrollHeight;
              sumGas += info.execGas;
              if (info.kind === "decode") {
                decGas += info.execGas;
                decCnt += 1;
              }
              $("#bm-toks").textContent = String(info.step);
              $("#bm-gas").textContent = sumGas.toLocaleString("en-US");
              $("#bm-avg").textContent = decCnt ? Math.round(decGas / decCnt).toLocaleString("en-US") : "预填";
              $("#bm-blk").textContent = `${info.chain} #${info.block}`;

              const tr = document.createElement("tr");
              const tags = [];
              if (info.kind === "prefill") tags.push(`<span class="pill">预填</span>`);
              if (info.droppedHere) tags.push(`<span class="pill w8">滑窗重填</span>`);
              if (info.w8Intervened) tags.push(`<span class="pill w8">W8改词</span>`);
              if (info.w8Waived) tags.push(`<span class="pill">W8放行</span>`);
              tr.innerHTML = `
                <td>${info.step}</td>
                <td></td>
                <td>${info.tok}</td>
                <td>${info.execGas.toLocaleString("en-US")}</td>
                <td>${info.seconds.toFixed(2)}s</td>
                <td>#${info.block}</td>
                <td>${tags.join(" ") || "解码"}</td>
              `;
              tr.children[1].textContent = JSON.stringify(info.piece);
              tbody.appendChild(tr);
            },
          });

          clearTimer();
          curSpan.remove();
          $("#bm-blk").textContent = `${res.chain} · ${res.totalSeconds.toFixed(1)}s`;
          setStatus(
            "ok",
            `完成：${MODEL_META[modelId].short} 在 ${res.chain} 产出 ${res.steps.length} 词片，总计 ${res.totalExecGas.toLocaleString("en-US")} gas，用时 ${res.totalSeconds.toFixed(2)}s。`
          );
        } catch (err) {
          clearTimer();
          curSpan.remove();
          if (err?.name === "AbortError") {
            setStatus("", `已手动停止（已生成 ${gSpan.textContent.length} 字符）。`);
          } else {
            setStatus("bad", `出错：${err?.message || err}`);
          }
        } finally {
          abortCtrl = null;
          runBtn.disabled = false;
          stopBtn.classList.add("hidden");
        }
      }

      runBtn.addEventListener("click", startRun);
      promptInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !runBtn.disabled) startRun();
      });
      stopBtn.addEventListener("click", () => {
        if (abortCtrl) abortCtrl.abort();
      });
      container.querySelectorAll("[data-book]").forEach((btn) => {
        btn.addEventListener("click", () => wm.openApp("physics", { chapter: btn.dataset.book }));
      });

      return () => {
        clearTimer();
        if (abortCtrl) abortCtrl.abort();
      };
    },
  };
}
