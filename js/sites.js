// 全站点目录、教科书章节表、只读 MCP 客户端与礼貌探活工具
// 严格只读：不连钱包、不签名、不发交易、不调用写接口；不收录私有仓库或含隐私的内部地址

export const APP_GROUPS = [
  { id: "core",  label: "链上电脑" },
  { id: "sites", label: "主站展示" },
  { id: "tape",  label: "Tape 与链上" },
  { id: "repos", label: "开源仓库" },
];

export const MCP_ENDPOINT = "https://mcp.aihashrate.stream/mcp";

// 《链上硬件物理》全部 15 页（与 nand.aihashrate.stream/physics/ 导航一致）
export const PHYSICS_BASE = "https://nand.aihashrate.stream/physics/";
export const PHYSICS_CHAPTERS = [
  { id: "index",          path: "",                num: "第 0 章", title: "为什么链也有物理",   tag: "总览" },
  { id: "energy",         path: "energy/",         num: "第 1 章", title: "能量",               tag: "gas" },
  { id: "representation", path: "representation/", num: "第 2 章", title: "表示与编译",         tag: "编译器" },
  { id: "memory",         path: "memory/",         num: "第 3 章", title: "内存与大电路",       tag: "内存" },
  { id: "power",          path: "power/",          num: "第 4 章", title: "上限",               tag: "上限" },
  { id: "area",           path: "area/",           num: "第 5 章", title: "面积与存储",         tag: "存储" },
  { id: "clock",          path: "clock/",          num: "第 6 章", title: "时钟与不可逆",       tag: "时钟" },
  { id: "price",          path: "price/",          num: "第 7 章", title: "价格",               tag: "价格" },
  { id: "precompiles",    path: "precompiles/",    num: "第 8 章", title: "加速器",             tag: "预编译" },
  { id: "noise",          path: "noise/",          num: "第 9 章", title: "噪声与测量",         tag: "测量" },
  { id: "ceiling",        path: "ceiling/",        num: "第 10 章", title: "算力的天花板",      tag: "算力" },
  { id: "chain",          path: "chain/",          num: "第 11 章", title: "链本身的算力",      tag: "链算力" },
  { id: "constants",      path: "constants/",      num: "附录",    title: "常数表",             tag: "常数" },
  { id: "experiments",    path: "experiments/",    num: "附录",    title: "实验索引",           tag: "实验" },
  { id: "glossary",       path: "glossary/",       num: "附录",    title: "术语表",             tag: "术语" },
];

export function physicsUrl(chapterId) {
  const ch = PHYSICS_CHAPTERS.find((c) => c.id === chapterId) || PHYSICS_CHAPTERS[0];
  return PHYSICS_BASE + ch.path;
}

// 接入桌面的全部公开站点与公开仓库（不含私有仓库，不含未绑自定义域名的内部 Worker）
export const SITE_CATALOG = [
  // ---------- 主站展示（可嵌 iframe） ----------
  {
    id: "nand",
    group: "sites",
    title: "21 NAND 主站",
    shortTitle: "21 NAND",
    subtitle: "21 个 NAND 门开车与芯片图库",
    glyph: "21",
    mode: "iframe",
    url: "https://nand.aihashrate.stream/",
    corsReadable: false,
    width: 900,
    height: 600,
    desc: "把 AI 做成门电路，放上链，谁都能核对。每个模块点开就能用，不用钱包；打开时自动和链上记录核对。",
    note: "同站包含首页 21 NAND 门开车、在线演示、芯片图库（/gallery/）、吟游诗人文档、模型机文档等。",
    subpages: [
      { label: "首页（21门开车）", url: "https://nand.aihashrate.stream/" },
      { label: "在线演示",         url: "https://nand.aihashrate.stream/app/" },
      { label: "芯片图库",         url: "https://nand.aihashrate.stream/gallery/" },
      { label: "吟游诗人文档",     url: "https://nand.aihashrate.stream/bard/" },
      { label: "模型机文档",       url: "https://nand.aihashrate.stream/machine/" },
    ],
  },
  {
    id: "gate",
    group: "sites",
    title: "门电路大脑",
    shortTitle: "门电路大脑",
    subtitle: "BitCPM4-1B 显卡逐门推理聊天",
    glyph: "脑",
    mode: "iframe-confirm",
    url: "https://nand.aihashrate.stream/gate/",
    corsReadable: false,
    width: 880,
    height: 580,
    desc: "一个被拆成几千亿个电子开关的小型 AI（BitCPM4-1B），在电脑显卡上逐个开关地算出回答，和整数参考实现一字不差；准备好之后断网也能用。",
    confirmHint: "该页面首次运行会下载约 580 MB 权重并占用 6–8 GB 浏览器内存（推荐新版 Chrome / Edge 桌面端）。为避免打开窗口时自动拉取大流量，请按需点下方按钮再加载。",
    extraLinks: [
      { label: "门电路大脑文档", url: "https://nand.aihashrate.stream/gate-ai/" },
    ],
  },
  {
    id: "aihashrate",
    group: "sites",
    title: "AI Hashrate",
    shortTitle: "AI算力站",
    subtitle: "本地 LLM 显卡适配与任务成本",
    glyph: "AI",
    mode: "iframe",
    url: "https://aihashrate.stream/",
    corsReadable: true,
    width: 900,
    height: 600,
    desc: "输入显卡型号或显存大小，查看适配的本地大语言模型（Q4/Q8 装机、预期速度、llama.cpp / vLLM 命令及任务耗时、功耗与成本）。",
    note: "www.aihashrate.stream 与本站点内容相同。",
    extraLinks: [
      { label: "www 入口", url: "https://www.aihashrate.stream/" },
    ],
  },
  {
    id: "tapemule",
    group: "sites",
    title: "TapeMule 预览",
    shortTitle: "TapeMule",
    subtitle: "电路容器上的电骡式分片群",
    glyph: "骡",
    mode: "iframe",
    url: "https://jogjohgoeg.github.io/tapemule-preview/",
    corsReadable: true,
    width: 860,
    height: 580,
    desc: "TapeMule：电路容器上的电骡式群。清单在 DeWEB，信令在 TapeSend，分片按 SHA-256 验收。",
    extraLinks: [
      { label: "GitHub 仓库", url: "https://github.com/JogJohgoeg/tapemule-preview" },
    ],
  },
  {
    id: "intc16",
    group: "sites",
    title: "INT-C16 芯片",
    shortTitle: "INT-C16",
    subtitle: "一枚会讲故事的整数芯片",
    glyph: "芯",
    mode: "iframe",
    url: "https://jogjohgoeg.github.io/nand-llama-research/",
    corsReadable: true,
    width: 880,
    height: 580,
    desc: "一枚会讲故事的整数芯片 · INT-C16（Llama-3.1 架构三值小模型纯 NAND+LATCH 网表研究页面）。",
    extraLinks: [
      { label: "GitHub 仓库", url: "https://github.com/JogJohgoeg/nand-llama-research" },
    ],
  },
  {
    id: "nand-backup",
    group: "sites",
    title: "21 NAND 备份站",
    shortTitle: "NAND备份",
    subtitle: "GitHub Pages 静态镜像",
    glyph: "备",
    mode: "iframe",
    url: "https://jogjohgoeg.github.io/nand-driver/",
    corsReadable: true,
    width: 880,
    height: 580,
    desc: "21 NAND 主站的 GitHub Pages 备份镜像：把 AI 做成门电路，放上链，谁都能核对。",
    extraLinks: [
      { label: "GitHub 仓库", url: "https://github.com/JogJohgoeg/nand-driver" },
    ],
  },

  // ---------- Tape 接口与链上站（真工具 + 状态卡） ----------
  {
    id: "mcp",
    group: "tape",
    title: "TapeOut MCP",
    shortTitle: "Tape MCP",
    subtitle: "只读查站点、.tape 与链上电路",
    glyph: "MP",
    mode: "mcp",
    url: "https://mcp.aihashrate.stream/",
    probeUrl: MCP_ENDPOINT,
    corsReadable: true,
    width: 740,
    height: 560,
    desc: "让 AI 助手直接读、直接运行 TapeOut 链上电路与链上网站的 MCP 服务。免费，不用钱包，不用登录。",
    embedReason: "说明页响应头含 frame-ancestors 'none' 禁止嵌入；但 /mcp 接口开放跨站访问，已做成桌内只读查询工具。",
  },
  {
    id: "shortlink",
    group: "tape",
    title: "链上短链接",
    shortTitle: "短链接",
    subtitle: "s.aihashrate.stream 只读解析",
    glyph: "s/",
    mode: "shortlink",
    url: "https://s.aihashrate.stream/",
    corsReadable: false,
    width: 660,
    height: 500,
    desc: "把 TapeOut 链上名字一键变成短链接，还能自定义名字。桌内支持只读查询任意短链接指向，不跳转、不修改。",
    embedReason: "响应头 CSP 含 frame-ancestors 'none'，浏览器禁止嵌入；桌内经公开只读 MCP 提供短链解析功能。",
  },
  {
    id: "tape-gw",
    group: "tape",
    title: "tape:// 网关",
    shortTitle: "tape网关",
    subtitle: "查 .tape 链上名字与站点文件",
    glyph: "tp",
    mode: "tape-gw",
    url: "https://tape.aihashrate.stream/",
    corsReadable: false,
    width: 720,
    height: 540,
    desc: "tape:// 网关引导页：输入链上名字跳到对应子域名，由 Service Worker 直接从链上读取并按哈希核对。",
    embedReason: "网关依赖 Service Worker 接管同源请求，跨站 iframe 下受浏览器隔离限制；桌内改做真查 .tape 名字与链上文件清单工具。",
  },
  {
    id: "edge-282",
    group: "tape",
    title: "282-732 链上站",
    shortTitle: "282链上站",
    subtitle: "282.732.tape · BNB Chain",
    glyph: "282",
    mode: "card",
    url: "https://282-732.aihashrate.stream/",
    corsReadable: false,
    tapeName: "282.732.tape",
    width: 640,
    height: 480,
    desc: "21 NAND 的 BNB Chain 链上版本（282.732.tape）：文件写在 BNB Chain 合约容器里，网关每次打开逐字节核对。",
    embedReason: "边缘站响应头 CSP 含 frame-ancestors 'none'，浏览器禁止嵌入。",
  },
  {
    id: "edge-1-2-245",
    group: "tape",
    title: "TapeID 链上站",
    shortTitle: "TapeID站",
    subtitle: "1.2.245.tape · X Layer",
    glyph: "ID",
    mode: "card",
    url: "https://1-2-245.aihashrate.stream/",
    corsReadable: false,
    tapeName: "1.2.245.tape",
    width: 640,
    height: 480,
    desc: "TapeID · X Layer（1.2.245.tape）：把在 X Layer 上流片的 TapeOut 电路一键在 IGNIX 发成币；页面文件存放在链上电路容器内。",
    embedReason: "边缘站响应头 CSP 含 frame-ancestors 'none'，浏览器禁止嵌入（且发币/领取页本身需独立标签连钱包，本桌面保持只读）。",
    extraLinks: [
      { label: "一键领取页", url: "https://1-2-245.aihashrate.stream/claim.html" },
      { label: "TapeID 仓库", url: "https://github.com/JogJohgoeg/tapeid" },
    ],
  },
  {
    id: "edge-288",
    group: "tape",
    title: "身份验证器",
    shortTitle: "验证器",
    subtitle: "288.732.tape · 两步验证码",
    glyph: "码",
    mode: "card",
    url: "https://288-732.aihashrate.stream/",
    corsReadable: false,
    tapeName: "288.732.tape",
    width: 640,
    height: 480,
    desc: "两步验证码生成器（288.732.tape），兼容 Google Authenticator 的二维码与转移格式。帐号保存在本机，可用通行密钥加密备份到自己的 TapeOut 电路容器。",
    embedReason: "边缘站响应头 CSP 含 frame-ancestors 'none'，浏览器禁止嵌入（安全类验证器也应独立标签运行）。",
  },
  {
    id: "bem",
    group: "tape",
    title: "21nand.bem.city",
    shortTitle: "bem链上站",
    subtitle: "BSC 链上合约网关站",
    glyph: "BM",
    mode: "card",
    url: "https://21nand.bem.city/",
    corsReadable: false,
    tapeName: "282.732.tape",
    width: 640,
    height: 480,
    desc: "BEM.city 链上站点入口：通过 Service Worker 从 BSC 链上合约读取 21 NAND 站点内容并本地校验。",
    embedReason: "依赖 Service Worker 引导接管来源，在 Safari 等浏览器的跨站 iframe 中会被隔离限制，改用状态卡 + 链上文件核查。",
  },

  // ---------- 开源仓库（卡片） ----------
  {
    id: "tt-hardwired",
    group: "repos",
    title: "硅片 3D 版图",
    shortTitle: "硅片版图",
    subtitle: "tt-nand-hardwired · SKY130",
    glyph: "硅",
    mode: "card",
    url: "https://jogjohgoeg.github.io/tt-nand-hardwired/",
    corsReadable: true,
    width: 620,
    height: 440,
    desc: "面向 Tiny Tapeout 的开源链上可验证硬连线 NAND 电路：把发布在 BNB Chain TapeOut 上的同款网表投片到 SKY130 硅片。",
    embedReason: "该 GitHub Pages 入口页会通过脚本立即跳转到第三方 gds-viewer.tinytapeout.com 查看 3D 版图；按桌面 CSP 最小放权原则不嵌入第三方域名。",
    extraLinks: [
      { label: "打开 GitHub 仓库", url: "https://github.com/JogJohgoeg/tt-nand-hardwired" },
    ],
  },
  {
    id: "taps",
    group: "repos",
    title: "TAP 协议提案",
    shortTitle: "TAP提案",
    subtitle: "TapeOut & DeWEB 公开标准",
    glyph: "TP",
    mode: "card",
    url: "https://github.com/JogJohgoeg/TAPs",
    corsReadable: false,
    width: 620,
    height: 440,
    desc: "TapeOut Protocol Proposals：公开编号的协议与 DeWEB 标准提案仓库（含 TAP-01 流程规范与 TAP-10 DeWEB 访问层与消息层草案）。规范 CC0，示例代码 MIT。",
    embedReason: "该仓库未开启 GitHub Pages，GitHub 页面禁止跨站嵌入。",
    extraLinks: [
      { label: "查看 TAP-01", url: "https://github.com/JogJohgoeg/TAPs/blob/main/TAPs/TAP-01.md" },
      { label: "查看 TAP-10", url: "https://github.com/JogJohgoeg/TAPs/blob/main/TAPs/TAP-10.md" },
    ],
  },
  {
    id: "tapeid-repo",
    group: "repos",
    title: "TapeID 仓库",
    shortTitle: "TapeID码",
    subtitle: "电路发币工具开源源码",
    glyph: "源",
    mode: "card",
    url: "https://github.com/JogJohgoeg/tapeid",
    corsReadable: false,
    width: 620,
    height: 440,
    desc: "TapeID 开源源码仓库（TapeOut Genesis Transistor Hackathon · X Layer）：包含电路持仓查询、发币模拟、领取页与链上站点打包脚本。",
    embedReason: "该仓库未开启 GitHub Pages，GitHub 页面禁止跨站嵌入。",
    extraLinks: [
      { label: "X Layer 链上站", url: "https://1-2-245.aihashrate.stream/" },
      { label: "Base 版页面", url: "https://nand.aihashrate.stream/tapeid/" },
    ],
  },
];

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
    // 对方未开 ACAO：发一次轻量 no-cors 探测，照实报可达与耗时，不伪造 200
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

// 公开只读 MCP 调用（仅允许只读方法，禁止任何写工具）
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
    if (!resp.ok) {
      throw new Error(`MCP HTTP ${resp.status}`);
    }
    const json = await resp.json();
    if (json.error) {
      throw new Error(json.error.message || JSON.stringify(json.error));
    }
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
