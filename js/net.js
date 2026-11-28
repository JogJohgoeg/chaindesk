// 网络只读辅助：教科书章节表、礼貌探活、只读 MCP 客户端与隐私过滤
// 严格只读：不连钱包、不签名、不发交易、不调用写接口

export const MCP_ENDPOINT = "https://mcp.aihashrate.stream/mcp";
export const PHYSICS_BASE = "https://nand.aihashrate.stream/physics/";

export const PHYSICS_CHAPTERS = [
  { id: "index",          path: "",                num: "第 0 章", title: "为什么链也有物理" },
  { id: "energy",         path: "energy/",         num: "第 1 章", title: "能量" },
  { id: "representation", path: "representation/", num: "第 2 章", title: "表示与编译" },
  { id: "memory",         path: "memory/",         num: "第 3 章", title: "内存与大电路" },
  { id: "power",          path: "power/",          num: "第 4 章", title: "上限" },
  { id: "area",           path: "area/",           num: "第 5 章", title: "面积与存储" },
  { id: "clock",          path: "clock/",          num: "第 6 章", title: "时钟与不可逆" },
  { id: "price",          path: "price/",          num: "第 7 章", title: "价格" },
  { id: "precompiles",    path: "precompiles/",    num: "第 8 章", title: "加速器" },
  { id: "noise",          path: "noise/",          num: "第 9 章", title: "噪声与测量" },
  { id: "ceiling",        path: "ceiling/",        num: "第 10 章", title: "算力的天花板" },
  { id: "chain",          path: "chain/",          num: "第 11 章", title: "链本身的算力" },
  { id: "constants",      path: "constants/",      num: "附录",    title: "常数表" },
  { id: "experiments",    path: "experiments/",    num: "附录",    title: "实验索引" },
  { id: "glossary",       path: "glossary/",       num: "附录",    title: "术语表" },
];

export function physicsUrl(chapterId) {
  const ch = PHYSICS_CHAPTERS.find((c) => c.id === chapterId) || PHYSICS_CHAPTERS[0];
  return PHYSICS_BASE + ch.path;
}

export function escHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function fmtSize(n) {
  if (typeof n !== "number") return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}

// 过滤动态接口里可能返回的持有人钱包地址，避免页面出现主人钱包地址
export function sanitizePublicData(val) {
  if (Array.isArray(val)) return val.map(sanitizePublicData);
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === "holder" || k === "owner" || k === "deployer") continue;
      out[k] = sanitizePublicData(v);
    }
    return out;
  }
  return val;
}

// 礼貌探活：按需单次发起，不并发轰炸，照实区分 CORS 可读状态码与 opaque 可达
export async function probeSite(url, { corsReadable = false, isMcp = false, timeoutMs = 10_000, signal } = {}) {
  const t0 = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("探测超时")), timeoutMs);
  const onAbort = () => ctrl.abort(new DOMException("已取消", "AbortError"));
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (isMcp) {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        cache: "no-store",
        signal: ctrl.signal,
      });
      const ms = Math.round(performance.now() - t0);
      return { ok: resp.ok, status: resp.status, ms, mode: "cors", text: `HTTP ${resp.status} · ${ms} ms` };
    }
    if (corsReadable) {
      const resp = await fetch(url, { method: "GET", mode: "cors", cache: "no-store", signal: ctrl.signal });
      const ms = Math.round(performance.now() - t0);
      return { ok: resp.ok, status: resp.status, ms, mode: "cors", text: `HTTP ${resp.status} · ${ms} ms` };
    }
    await fetch(url, { method: "GET", mode: "no-cors", cache: "no-store", signal: ctrl.signal });
    const ms = Math.round(performance.now() - t0);
    return {
      ok: true,
      status: null,
      ms,
      mode: "opaque",
      text: `在线可达（${ms} ms，跨站响应头未开 CORS，浏览器隐藏状态码）`,
    };
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    if (err?.name === "AbortError" && signal?.aborted) throw err;
    return {
      ok: false,
      status: null,
      ms,
      mode: "error",
      text: `探测失败（${ms} ms）：${err?.message || err}`,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const READONLY_MCP_TOOLS = new Set([
  "list_sites",
  "resolve_tape_name",
  "list_site_files",
  "resolve_short_link",
  "circuit_info",
  "estimate_tapeout_cost",
]);

let mcpReqSeq = 10;

export async function callMcp(method, params = {}, signal) {
  if (method === "tools/call" && !READONLY_MCP_TOOLS.has(params?.name)) {
    throw new Error(`桌面为只读模式，不调用写工具：${params?.name}`);
  }
  const t0 = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("MCP 请求超时")), 18_000);
  const onAbort = () => ctrl.abort(new DOMException("已取消", "AbortError"));
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const resp = await fetch(MCP_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: mcpReqSeq++, method, params }),
      signal: ctrl.signal,
    });
    const ms = Math.round(performance.now() - t0);
    if (!resp.ok) throw new Error(`MCP HTTP ${resp.status}`);
    const json = await resp.json();
    if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
    return { status: resp.status, ms, result: json.result };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function callMcpTool(name, args = {}, signal) {
  const { status, ms, result } = await callMcp("tools/call", { name, arguments: args }, signal);
  const rawText = result?.content?.[0]?.text || "";
  let data = result?.structuredContent ?? null;
  if (!data && rawText) {
    try { data = JSON.parse(rawText); } catch { data = null; }
  }
  const clean = data ? sanitizePublicData(data) : null;
  return {
    status,
    ms,
    isError: Boolean(result?.isError),
    data: clean,
    rawText: clean ? JSON.stringify(clean, null, 2) : rawText,
  };
}

export function renderTapeInspect(el, infoRes, filesRes) {
  const d = infoRes.data;
  if (!d || infoRes.isError) {
    el.innerHTML = `<div class="bad">${escHtml(infoRes.rawText || "查询失败")}</div>`;
    return;
  }
  const gwUrl = d.gateways?.[0] || d.gatewayUrl || "";
  const files = filesRes?.data?.files || filesRes?.data?.paths || [];
  let filesHtml = "";
  if (Array.isArray(files) && files.length) {
    const rows = files.slice(0, 20).map((f) => {
      if (typeof f === "string") return `<tr><td class="mono">${escHtml(f)}</td><td>—</td><td>—</td></tr>`;
      const sha = f.sha256 ? String(f.sha256).slice(0, 12) + "…" : "—";
      return `<tr><td class="mono">${escHtml(f.path || f.name || "")}</td><td>${fmtSize(f.size)}</td><td class="mono">${escHtml(sha)}</td></tr>`;
    }).join("");
    filesHtml = `
      <div class="tool-subhead">链上文件清单（前 ${Math.min(files.length, 20)} 项，共 ${filesRes.data.total ?? files.length} 项）</div>
      <div class="tok-table-wrap" style="max-height:170px">
        <table class="data-table">
          <thead><tr><th>路径</th><th>大小</th><th>SHA-256</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }
  el.innerHTML = `
    <div class="tool-kv">
      <div><span>链上名字</span><b class="mono">${escHtml(d.name || "—")}</b></div>
      <div><span>状态</span><b class="${d.status === "ok" ? "ok" : "warn"}">${escHtml(d.meaning?.zh || d.status || "—")}</b></div>
      <div><span>所属链</span><b>${escHtml(d.chain?.name || "—")}</b></div>
      <div><span>电路编号</span><b class="mono">${escHtml(d.label || d.circuitId || "—")}</b></div>
      <div><span>有效期至</span><b class="mono">${escHtml(d.paidUntil ? String(d.paidUntil).slice(0, 10) : "—")}</b></div>
      <div><span>查询耗时</span><b class="mono">HTTP ${infoRes.status} · ${infoRes.ms} ms</b></div>
    </div>
    ${gwUrl ? `<div style="margin-top:8px"><a class="btn-ghost btn-sm" href="${escHtml(gwUrl)}" target="_blank" rel="noopener noreferrer">经网关打开 ${escHtml(gwUrl.replace(/^https:\/\//, ""))} ↗</a></div>` : ""}
    ${filesHtml}
  `;
}
