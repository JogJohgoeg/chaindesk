// 21nand system 主入口：开机自检 + 从 apps/catalog.json 动态挂载已装软件包（不写死站点列表）
import { CHAINS, rpcState, subscribeRpc, probeNode } from "./rpc.js";
import { loadModel } from "./chainllm.js";
import { WindowManager } from "./wm.js";
import { PackageManager } from "./pkg.js";
import { renderBootRecovery } from "./retry.js";

const bootScreen = document.getElementById("boot-screen");
const bootLogEl = document.getElementById("boot-log");
const bootRecoverEl = document.getElementById("boot-recover");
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

const wm = new WindowManager({
  iconsEl: document.getElementById("desktop-icons"),
  filterEl: document.getElementById("desktop-filter"),
  layerEl: document.getElementById("window-layer"),
  taskbarWinsEl: document.getElementById("taskbar-wins"),
  startBtnEl: document.getElementById("start-btn"),
  startMenuEl: document.getElementById("start-menu"),
});

const pm = new PackageManager();

// 同步任务栏状态
function renderTray(st) {
  const cname = CHAINS[st.chainKey]?.name || st.chainKey;
  if (st.busyCount > 0) trayDot.className = "tray-dot busy";
  else if (st.connected) trayDot.className = "tray-dot ok";
  else trayDot.className = "tray-dot bad";
  trayChainText.textContent = st.block ? `${cname} #${st.block.toLocaleString("en-US")}` : `${cname}（未连）`;
  trayGasText.textContent = `${st.totalExecGas.toLocaleString("en-US")} gas`;
}
subscribeRpc(renderTray);
renderTray(rpcState);

function updateClock() {
  trayClock.textContent = new Date().toTimeString().slice(0, 5);
}
updateClock();
setInterval(updateClock, 15_000);

trayChainBtn.addEventListener("click", async () => {
  const nextKey = rpcState.chainKey === "bsc" ? "xlayer" : "bsc";
  trayChainText.textContent = `切到 ${CHAINS[nextKey].name}…`;
  try {
    await probeNode(nextKey, CHAINS[nextKey].rpc, { app: "任务栏切链" });
  } catch {
    trayChainText.textContent = `${CHAINS[nextKey].name} 连不上`;
  }
});

trayGasBtn.addEventListener("click", () => {
  if (!wm.openApp("monitor")) {
    wm.showToast("「资源监视」未安装，可在软件管理里重新安装");
  }
});

// 真实开机自检
async function boot() {
  if (bootRecoverEl) {
    bootRecoverEl.classList.add("hidden");
    bootRecoverEl.textContent = "";
  }
  bootDotEl.classList.remove("ok", "bad");
  bootStatusEl.textContent = "正在启动…";
  addBootLine("21nand system 启动：纯静态零依赖 · 只读 eth_call · 软件包按需装卸（不连钱包、不花钱）");

  try {
    await pm.init({ onRetry: (msg) => addBootLine(msg, "warn") });
    pm.attachWindowManager(wm);
    addBootLine(`软件目录就绪：共 ${pm.listPackages().length} 个已审核软件包，当前已装 ${pm.listInstalled().length} 个（未装的脚本不加载、不探活）`, "ok");
  } catch (err) {
    addBootLine(`软件目录加载失败：${err?.message || err}`, "bad");
    bootDotEl.classList.add("bad");
    bootStatusEl.textContent = "启动失败";
    renderBootRecovery(bootRecoverEl, {
      message: "软件目录多次重试仍未读到。可以点下方「重试」，或换一个入口打开：",
      onRetry: () => {
        addBootLine("手动重试启动 21nand system…", "dim");
        boot();
      },
    });
    return;
  }

  // 仅当吟游诗人已安装时预载模型字节码（卸载后不额外拉取大模型）
  const onModelRetry = (msg) => addBootLine(msg, "warn");
  const modelPromise = pm.isInstalled("bard")
    ? Promise.all([
        loadModel("bard", { onRetry: onModelRetry }),
        loadModel("stories260k", { onRetry: onModelRetry }),
      ])
        .then(([b, s]) => {
          const tagB = b.verified ? " 已核 sha256 ✓" : "";
          const tagS = s.verified ? " 已核 sha256 ✓" : "";
          addBootLine(`模型就绪：吟游诗人 ${(b.codeBytesLen / 1024).toFixed(1)} KiB（${b.loadMs} ms，sha256 ${b.codeSha.slice(0, 12)}…${tagB}）`, "ok");
          addBootLine(`模型就绪：stories260K ${(s.codeBytesLen / 1024).toFixed(1)} KiB（${s.loadMs} ms，sha256 ${s.codeSha.slice(0, 12)}…${tagS}）`, "ok");
          return true;
        })
        .catch((err) => {
          addBootLine(`模型装载失败：${err?.message || err}`, "bad");
          return false;
        })
    : Promise.resolve(true);

  addBootLine(`正在连接默认节点：${CHAINS.bsc.name}（${CHAINS.bsc.rpc}）…`, "dim");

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

  // 宽屏优先打开已装的吟游诗人（若已卸载则打开软件管理）；手机窄屏直接展示桌面图标
  if (window.innerWidth > 640) {
    if (pm.isInstalled("bard")) wm.openApp("bard");
    else wm.openApp("appstore");
  }

  if (nodeOk) {
    setTimeout(dismissBoot, 650);
  }
}

boot();
