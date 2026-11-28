// 链上桌面主入口：真实开机流程 + 全站点应用注册 + 桌面与任务栏初始化
import { CHAINS, rpcState, subscribeRpc, probeNode } from "./rpc.js";
import { loadModel } from "./chainllm.js";
import { WindowManager } from "./wm.js";
import { SITE_CATALOG } from "./sites.js";
import { createBardApp } from "./apps/bard.js";
import { createChainPcApp } from "./apps/chainpc.js";
import { createPhysicsApp } from "./apps/physics.js";
import { createTerminalApp } from "./apps/terminal.js";
import { createMonitorApp } from "./apps/monitor.js";
import { createAboutApp } from "./apps/about.js";
import { createSiteApp } from "./apps/siteapp.js";

const bootScreen = document.getElementById("boot-screen");
const bootLogEl = document.getElementById("boot-log");
const bootStatusEl = document.getElementById("boot-status");
const bootDotEl = document.getElementById("boot-dot");
const bootSkipBtn = document.getElementById("boot-skip");

const trayDot = document.getElementById("tray-dot");
const trayChainText = document.getElementById("tray-chain-text");
const trayGasText = document.getElementById("tray-gas-text");
const trayClock = document.getElementById("tray-clock");
const trayChainBtn = document.getElementById("tray-chain");
const trayGasBtn = document.getElementById("tray-gas");

const bootT0 = performance.now();

function addBootLine(msg, cls = "") {
  const sec = ((performance.now() - bootT0) / 1000).toFixed(2).padStart(5, " ");
  rpcState.bootLog.push({ sec: sec.trim(), msg, cls });
  const row = document.createElement("div");
  row.className = "boot-line";
  const ts = document.createElement("span");
  ts.className = "boot-ts";
  ts.textContent = `[${sec}s]`;
  const txt = document.createElement("span");
  txt.className = "boot-msg " + cls;
  txt.textContent = msg;
  row.append(ts, txt);
  bootLogEl.appendChild(row);
  bootLogEl.scrollTop = bootLogEl.scrollHeight;
}

function dismissBoot() {
  if (bootScreen.classList.contains("fade-out")) return;
  bootScreen.classList.add("fade-out");
  setTimeout(() => bootScreen.classList.add("hidden"), 260);
}
bootSkipBtn.addEventListener("click", dismissBoot);

// 初始化窗口管理器
const wm = new WindowManager({
  iconsEl: document.getElementById("desktop-icons"),
  filterEl: document.getElementById("desktop-filter"),
  layerEl: document.getElementById("window-layer"),
  taskbarWinsEl: document.getElementById("taskbar-wins"),
  startBtnEl: document.getElementById("start-btn"),
  startMenuEl: document.getElementById("start-menu"),
});

// 注册核心应用 + 教科书 + 全部公开站点
wm.registerApp(createBardApp());
wm.registerApp(createChainPcApp());
wm.registerApp(createPhysicsApp());
wm.registerApp(createTerminalApp());
wm.registerApp(createMonitorApp());
wm.registerApp(createAboutApp());

for (const site of SITE_CATALOG) {
  wm.registerApp(createSiteApp(site));
}

wm.renderLauncher();

// 同步任务栏状态
function renderTray(st) {
  const cname = CHAINS[st.chainKey]?.name || st.chainKey;
  if (st.busyCount > 0) {
    trayDot.className = "tray-dot busy";
  } else if (st.connected) {
    trayDot.className = "tray-dot ok";
  } else {
    trayDot.className = "tray-dot bad";
  }
  trayChainText.textContent = st.block ? `${cname} #${st.block.toLocaleString("en-US")}` : `${cname}（未连）`;
  trayGasText.textContent = `${st.totalExecGas.toLocaleString("en-US")} gas`;
}
subscribeRpc(renderTray);
renderTray(rpcState);

function updateClock() {
  const d = new Date();
  trayClock.textContent = d.toTimeString().slice(0, 5);
}
updateClock();
setInterval(updateClock, 15_000);

// 点击任务栏链状态可在 BSC / X Layer 间切换并重测
trayChainBtn.addEventListener("click", async () => {
  const nextKey = rpcState.chainKey === "bsc" ? "xlayer" : "bsc";
  trayChainText.textContent = `切到 ${CHAINS[nextKey].name}…`;
  try {
    await probeNode(nextKey, CHAINS[nextKey].rpc, { app: "任务栏切链" });
  } catch {
    trayChainText.textContent = `${CHAINS[nextKey].name} 连不上`;
  }
});

// 点击任务栏 gas 数打开资源监视器
trayGasBtn.addEventListener("click", () => wm.openApp("monitor"));

// 真实开机自检（对各站点保持客气：开机不并发扫描所有站，点开再按需探活）
async function boot() {
  addBootLine("链上桌面启动：纯静态零依赖 · 只读 eth_call + 全站点总入口（不连钱包、不花钱）");
  addBootLine(`已登记 ${wm.apps.size} 个应用与公开站点（按需点开加载与探活，不自动发大请求）`, "dim");
  addBootLine(`正在连接默认节点：${CHAINS.bsc.name}（${CHAINS.bsc.rpc}）…`, "dim");

  const modelPromise = Promise.all([loadModel("bard"), loadModel("stories260k")])
    .then(([b, s]) => {
      addBootLine(`模型就绪：吟游诗人 ${(b.codeBytesLen / 1024).toFixed(1)} KiB（${b.loadMs} ms，sha256 ${b.codeSha.slice(0, 12)}…）`, "ok");
      addBootLine(`模型就绪：stories260K ${(s.codeBytesLen / 1024).toFixed(1)} KiB（${s.loadMs} ms，sha256 ${s.codeSha.slice(0, 12)}…）`, "ok");
      return true;
    })
    .catch((err) => {
      addBootLine(`模型装载失败：${err?.message || err}`, "bad");
      return false;
    });

  let nodeOk = false;
  try {
    await probeNode("bsc", CHAINS.bsc.rpc, {
      app: "开机自检",
      onLine: (msg, cls) => addBootLine(msg, cls),
    });
    nodeOk = true;
  } catch (err) {
    addBootLine(`BSC 节点探测失败：${err?.message || err}`, "warn");
    addBootLine(`尝试备用链：${CHAINS.xlayer.name}（${CHAINS.xlayer.rpc}）…`, "dim");
    try {
      await probeNode("xlayer", CHAINS.xlayer.rpc, {
        app: "开机自检",
        onLine: (msg, cls) => addBootLine(msg, cls),
      });
      nodeOk = true;
    } catch (err2) {
      addBootLine(`X Layer 也未连通：${err2?.message || err2}（仍可进桌面稍后重试）`, "bad");
    }
  }

  await modelPromise;

  bootDotEl.classList.add(nodeOk ? "ok" : "bad");
  bootStatusEl.textContent = nodeOk
    ? `开机完成（${((performance.now() - bootT0) / 1000).toFixed(2)}s），正在进入桌面…`
    : "节点未连通，点击右上角进入桌面";

  // 宽屏默认打开吟游诗人；手机窄屏直接展示分组站点入口便于单手点选
  if (window.innerWidth > 640) {
    wm.openApp("bard");
  }

  if (nodeOk) {
    setTimeout(dismissBoot, 650);
  }
}

boot();
