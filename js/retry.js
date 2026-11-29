// 统一读取重试与开机恢复模块（静态入口与链上完整版共用同一份实现）
// 严格只读：仅做带递增退避的 GET 重试与界面提示，不连钱包、不签名、不发交易

export const PUBLIC_ENTRANCES = [
  { label: "desk.aihashrate.stream", desc: "Cloudflare Pages 静态入口", url: "https://desk.aihashrate.stream/" },
  { label: "21nand.bem.city", desc: "链上完整版（bem.city 网关）", url: "https://21nand.bem.city/" },
  { label: "282-732.tapekit.org", desc: "链上完整版（TapeKit 网关）", url: "https://282-732.tapekit.org/" },
];

// 首次失败后递增等待 2s / 3s / 5s / 8s（共最多尝试 5 次，避免猛打网关）
export const DEFAULT_RETRY_DELAYS = [2000, 3000, 5000, 8000];

export function isGzipBytes(bytes) {
  return Boolean(bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b);
}

export function isWasmBytes(bytes) {
  return Boolean(bytes && bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d);
}

export function describeFetchFailure(status, err) {
  if (status >= 500 && status <= 599) {
    return `网关回 ${status}，可能是刚更新过、节点还在同步`;
  }
  if (status === 404) {
    return "网关回 404，可能是刚更新过、节点还在同步";
  }
  if (status === 429) {
    return "网关暂时限流（HTTP 429）";
  }
  if (status) {
    return `HTTP ${status}`;
  }
  if (err && err.isValidate) {
    return `${err.message}，可能是节点还在同步`;
  }
  return `连接中断（${err?.message || err}）`;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("已取消", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException("已取消", "AbortError"));
    }
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function fetchBytesWithRetry(url, opts = {}) {
  const {
    label = "文件",
    fetchInit = {},
    delaysMs = DEFAULT_RETRY_DELAYS,
    validate = null,
    onRetry = null,
    signal = null,
  } = opts;
  const maxAttempts = delaysMs.length + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException("已取消", "AbortError");
    }
    try {
      const init = signal ? { ...fetchInit, signal } : fetchInit;
      const resp = await fetch(url, init);
      if (!resp.ok) {
        const e = new Error(`HTTP ${resp.status}`);
        e.status = resp.status;
        throw e;
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (validate) {
        const badMsg = validate(bytes);
        if (badMsg) {
          const e = new Error(badMsg);
          e.isValidate = true;
          throw e;
        }
      }
      return { bytes, status: resp.status, attempts: attempt + 1 };
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) {
        throw err;
      }
      const reason = describeFetchFailure(err?.status || 0, err);
      if (attempt < delaysMs.length) {
        const waitMs = delaysMs[attempt];
        const waitText = waitMs >= 1000
          ? `${Number((waitMs / 1000).toFixed(1))} 秒`
          : `${waitMs} 毫秒`;
        const nextTry = attempt + 2;
        const msg = `没读到${label}（${reason}），${waitText}后重试（第 ${nextTry} 次）`;
        if (onRetry) {
          onRetry(msg, {
            attempt: attempt + 1,
            nextAttempt: nextTry,
            totalAttempts: maxAttempts,
            waitMs,
            status: err?.status || null,
            reason,
          });
        }
        await sleepAbortable(waitMs, signal);
      } else {
        throw new Error(`读不到${label}（${reason}，已尝试 ${maxAttempts} 次）`);
      }
    }
  }
  throw new Error(`读不到${label}`);
}

export function renderBootRecovery(boxEl, opts = {}) {
  if (!boxEl) return;
  const {
    onRetry = null,
    message = "多次重试后仍未读到启动文件。你可以点下面重试，或换一个入口打开：",
  } = opts;

  boxEl.textContent = "";

  const msgEl = document.createElement("div");
  msgEl.className = "boot-recover-msg";
  msgEl.textContent = message;
  boxEl.appendChild(msgEl);

  const actRow = document.createElement("div");
  actRow.className = "boot-recover-actions";

  const retryBtn = document.createElement("button");
  retryBtn.id = "boot-retry";
  retryBtn.type = "button";
  retryBtn.className = "btn boot-retry-btn";
  retryBtn.textContent = "重试";
  retryBtn.addEventListener("click", () => {
    if (typeof onRetry === "function") onRetry();
    else window.location.reload();
  });
  actRow.appendChild(retryBtn);
  boxEl.appendChild(actRow);

  const listEl = document.createElement("div");
  listEl.className = "boot-entrances";
  const curHost = (typeof location !== "undefined" && location.hostname) ? location.hostname.toLowerCase() : "";

  for (const ent of PUBLIC_ENTRANCES) {
    const a = document.createElement("a");
    a.className = "boot-entrance-link";
    a.href = ent.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    let isCur = false;
    try { isCur = new URL(ent.url).hostname.toLowerCase() === curHost; } catch { /* ignore */ }
    const hostSpan = document.createElement("span");
    hostSpan.className = "mono";
    hostSpan.textContent = ent.label;
    const descSpan = document.createElement("span");
    descSpan.className = "boot-entrance-desc";
    descSpan.textContent = isCur ? `${ent.desc}（当前）` : `${ent.desc} ↗`;
    a.append(hostSpan, descSpan);
    listEl.appendChild(a);
  }

  boxEl.appendChild(listEl);
  boxEl.classList.remove("hidden");
}
