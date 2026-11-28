// 资源监视应用：每次真链只读调用一行，一眼看清 gas 与流量花在哪
import { rpcState, subscribeRpc } from "../rpc.js";

function fmtBytes(n) {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

function shortHost(url) {
  try { return new URL(url).host; } catch { return url; }
}

export function createMonitorApp() {
  return {
    id: "monitor",
    group: "core",
    title: "资源监视",
    shortTitle: "资源监视",
    subtitle: "每次链上调用的 gas、块号、体积、耗时",
    glyph: "表",
    width: 760,
    height: 460,
    mount(container) {
      container.innerHTML = `
        <div class="mon-app">
          <div class="bard-metrics">
            <div class="metric-box"><span>会话累计执行 gas</span><b id="mon-gas" class="acc">0</b></div>
            <div class="metric-box"><span>只读请求次数</span><b id="mon-cnt">0</b></div>
            <div class="metric-box"><span>请求发出总流量</span><b id="mon-bytes">0 B</b></div>
            <div class="metric-box"><span>实测单次 gas 上限</span><b id="mon-cap">—</b></div>
          </div>

          <div id="mon-breakdown" class="mon-breakdown"></div>

          <div class="tok-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>时间</th>
                  <th>应用</th>
                  <th>动作</th>
                  <th>链 / 节点</th>
                  <th>块号</th>
                  <th>请求大小</th>
                  <th>执行 gas</th>
                  <th>用时</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody id="mon-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      const $ = (s) => container.querySelector(s);
      const gasEl = $("#mon-gas");
      const cntEl = $("#mon-cnt");
      const bytesEl = $("#mon-bytes");
      const capEl = $("#mon-cap");
      const bdEl = $("#mon-breakdown");
      const tbody = $("#mon-tbody");

      function render(st) {
        gasEl.textContent = st.totalExecGas.toLocaleString("en-US");
        cntEl.textContent = String(st.totalRequests);
        bytesEl.textContent = fmtBytes(st.totalReqBytes);
        capEl.textContent = st.measuredGasCap ? st.measuredGasCap.toLocaleString("en-US") : "—";

        // 按应用汇总 gas 占比
        const byApp = new Map();
        for (const r of st.history) {
          if (typeof r.execGas === "number" && r.execGas > 0) {
            byApp.set(r.app, (byApp.get(r.app) || 0) + r.execGas);
          }
        }
        bdEl.textContent = "";
        if (byApp.size === 0) {
          bdEl.innerHTML = `<span class="dim" style="font-size:12px">尚无执行 gas 记录</span>`;
        } else {
          const total = st.totalExecGas || 1;
          for (const [app, g] of [...byApp.entries()].sort((a, b) => b[1] - a[1])) {
            const pct = ((g / total) * 100).toFixed(1);
            const item = document.createElement("span");
            item.className = "mon-chip mono";
            item.textContent = `${app}：${g.toLocaleString("en-US")} gas（${pct}%）`;
            bdEl.appendChild(item);
          }
        }

        tbody.textContent = "";
        for (const r of st.history) {
          const tr = document.createElement("tr");
          const tStr = new Date(r.ts).toTimeString().slice(0, 8);
          tr.innerHTML = `
            <td>${r.id}</td>
            <td>${tStr}</td>
            <td></td>
            <td></td>
            <td></td>
            <td>${r.block != null ? "#" + r.block : "—"}</td>
            <td>${fmtBytes(r.reqBytes)}</td>
            <td>${r.execGas != null ? r.execGas.toLocaleString("en-US") : "—"}</td>
            <td>${r.ms} ms</td>
            <td><span class="pill ${r.ok ? "ok" : "bad"}">${r.ok ? "成功" : "失败"}</span></td>
          `;
          tr.children[2].textContent = r.app;
          tr.children[3].textContent = r.action;
          tr.children[4].textContent = `${r.chain} · ${shortHost(r.rpc)}`;
          if (r.note) tr.children[9].title = r.note;
          tbody.appendChild(tr);
        }
      }

      render(rpcState);
      return subscribeRpc(render);
    },
  };
}
