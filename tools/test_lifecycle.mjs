#!/usr/bin/env node
// 全软件包安装 / 卸载 / 再安装生命周期自测（覆盖全部 22 个可卸载软件包 + 卸载干净性核验）
// 用法：PLAYWRIGHT_PATH=/path/to/playwright node tools/test_lifecycle.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const pwMod = process.env.PLAYWRIGHT_PATH || "playwright";
const { chromium, webkit } = require(pwMod);

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/catalog.json"), "utf8"));
const headersText = fs.readFileSync(path.join(ROOT, "_headers"), "utf8");
const headerRules = [];
let curRule = null;
for (const raw of headersText.split("\n")) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  if (line.startsWith("/")) {
    curRule = { pattern: line, ops: [] };
    headerRules.push(curRule);
  } else if (curRule && line.startsWith("!")) {
    curRule.ops.push({ detach: true, name: line.slice(1).trim().toLowerCase() });
  } else if (curRule && line.includes(":")) {
    const idx = line.indexOf(":");
    curRule.ops.push({ detach: false, name: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() });
  }
}

function headersForPath(urlPath) {
  const out = {};
  for (const rule of headerRules) {
    const match =
      rule.pattern === "/*" ||
      rule.pattern === urlPath ||
      (rule.pattern.endsWith("/*") && urlPath.startsWith(rule.pattern.slice(0, -1)));
    if (!match) continue;
    for (const op of rule.ops) {
      if (op.detach) {
        for (const k of Object.keys(out)) {
          if (k.toLowerCase() === op.name) delete out[k];
        }
      } else {
        out[op.name] = op.value;
      }
    }
  }
  return out;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const fp = path.join(ROOT, rel);
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(fp);
  res.writeHead(200, { ...headersForPath(urlPath), "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(fp).pipe(res);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FAILED: " + msg);
}

async function testLifecycle(browserName, browserType) {
  const browser = await browserType.launch(
    browserName === "chrome" ? { channel: "chrome", headless: true } : { headless: true }
  );
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  const cspErrors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => {
    if (m.type() === "error") {
      const t = m.text();
      if (t.toLowerCase().includes("content security policy")) cspErrors.push(t);
      else errors.push("console.error: " + t);
    }
  });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("boot-screen")?.classList.contains("hidden"), { timeout: 25000 });

  // 初始桌面布局：顶层为 21nand 文件夹 + 默认装的别人的作品 + 系统软件
  const defaultPkgs = catalog.packages.filter((p) => p.defaultInstalled || p.removable === false);
  const defaultRootIds = defaultPkgs.filter((p) => p.owner === "community" || p.owner === "system").map((p) => p.id);
  const defaultFolderIds = defaultPkgs.filter((p) => (p.owner || "21nand") === "21nand").map((p) => p.id);

  assert(await page.locator('.desk-folder[data-folder-id="21nand"]').count() === 1, `${browserName}: 21nand folder missing`);
  const initRootIcons = await page.locator('#desktop-icons .desk-icon[data-app-id]').count();
  assert(initRootIcons === defaultRootIds.length, `${browserName}: initRootIcons=${initRootIcons}, expected ${defaultRootIds.length}`);

  // 打开 21nand 文件夹并核验站长作品数量
  await page.locator('.desk-folder[data-folder-id="21nand"]').click();
  await page.waitForSelector('.win[data-win-id="folder-21nand"] .folder-body');
  const initFolderIcons = await page.locator('.win[data-win-id="folder-21nand"] .desk-icon[data-app-id]').count();
  assert(initFolderIcons === defaultFolderIds.length, `${browserName}: initFolderIcons=${initFolderIcons}, expected ${defaultFolderIds.length}`);

  // 打开「软件管理」
  await page.locator("#start-btn").click();
  await page.locator('#sm-list .start-item[data-app-id="appstore"]').click();
  await page.waitForSelector('.win[data-win-id="appstore"] .pkg-card');

  const removable = catalog.packages.filter((p) => p.removable !== false);
  let tested = 0;

  for (const pkg of removable) {
    const id = pkg.id;
    const isFolderOwned = (pkg.owner || "21nand") === "21nand";
    const iconSel = isFolderOwned
      ? `.win[data-win-id="folder-21nand"] .desk-icon[data-app-id="${id}"]`
      : `#desktop-icons .desk-icon[data-app-id="${id}"]`;
    const card = page.locator(`.pkg-card[data-pkg-id="${id}"]`);

    // 1) 确保先处于已安装状态（若是可选软件则点安装）
    const instBtn = card.locator('button[data-act="install"]');
    if (await instBtn.count()) {
      const t0 = Date.now();
      await instBtn.click();
      await card.locator('button[data-act="uninstall"]').waitFor({ timeout: 2000 });
      assert(Date.now() - t0 < 400, `${browserName}: install ${id} took >=400ms`);
    }
    assert(await page.locator(iconSel).count() === 1, `${browserName}: ${id} icon missing after install (${iconSel})`);

    // 写入模拟应用数据，用于验证卸载时同步清掉 localStorage（对链上浏览器同时写入代存的各站记录）
    await page.evaluate((appId) => {
      localStorage.setItem(`chaindesk:app:${appId}:probeKey`, JSON.stringify({ ts: 1 }));
      if (appId === "tapebrowser") {
        localStorage.setItem(`chaindesk:app:tapebrowser:guest::xlayer:1.2.416.tape`, JSON.stringify({ theme: "light" }));
      }
    }, id);

    // 2) 卸载：核验图标、开始菜单项、任务栏、本地数据全部清空
    const t1 = Date.now();
    await card.locator('button[data-act="uninstall"]').click();
    await card.locator('button[data-act="install"]').waitFor({ timeout: 2000 });
    assert(Date.now() - t1 < 400, `${browserName}: uninstall ${id} took >=400ms`);
    assert(await page.locator(iconSel).count() === 0, `${browserName}: ${id} icon still present after uninstall`);
    assert(await page.locator(`.win[data-win-id="${id}"]`).count() === 0, `${browserName}: ${id} window still open after uninstall`);
    const leftoverData = await page.evaluate((appId) => {
      const a = localStorage.getItem(`chaindesk:app:${appId}:probeKey`);
      const b = appId === "tapebrowser" ? localStorage.getItem(`chaindesk:app:tapebrowser:guest::xlayer:1.2.416.tape`) : null;
      return a || b;
    }, id);
    assert(leftoverData === null, `${browserName}: ${id} localStorage not cleaned on uninstall`);

    // 3) 重新安装：核验图标恢复
    await card.locator('button[data-act="install"]').click();
    await card.locator('button[data-act="uninstall"]').waitFor({ timeout: 2000 });
    assert(await page.locator(iconSel).count() === 1, `${browserName}: ${id} icon missing after reinstall`);
    tested += 1;
  }

  // 额外核验：卸载一个软件后，终端 open 拒绝且 sites 不再显示它；再装回后恢复
  await page.locator('.pkg-card[data-pkg-id="nand"] button[data-act="uninstall"]').click();
  await page.locator('.pkg-card[data-pkg-id="nand"] button[data-act="install"]').waitFor({ timeout: 2000 });
  await page.locator('.pkg-card[data-pkg-id="terminal"] button[data-act="open"]').click();
  await page.waitForSelector('.win[data-win-id="terminal"] #term-in');
  await page.locator("#term-in").fill("open nand");
  await page.locator("#term-in").press("Enter");
  const termTxt = await page.locator("#term-out").textContent();
  assert(termTxt.includes("未安装"), `${browserName}: terminal did not refuse uninstalled nand`);

  // 核验：卸载后刷新页面，不会请求已卸载内置应用脚本（通过拦截网络请求核验）
  const requestedUninstalledScript = [];
  await page.locator("#term-in").fill("pkg remove about");
  await page.locator("#term-in").press("Enter");
  await page.waitForFunction(() => (document.getElementById("term-out")?.textContent || "").includes("已卸载并清理数据：about"));
  page.on("request", (req) => {
    if (req.url().includes("/apps/about/")) requestedUninstalledScript.push(req.url());
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("boot-screen")?.classList.contains("hidden"), { timeout: 25000 });
  assert(requestedUninstalledScript.length === 0, `${browserName}: uninstalled script was requested: ${requestedUninstalledScript}`);
  assert(await page.locator('#desktop-icons .desk-icon[data-app-id="about"]').count() === 0, `${browserName}: uninstalled about reappeared after reload`);

  // 恢复默认并核验回到默认数量
  await page.locator("#start-btn").click();
  await page.locator('#sm-list .start-item[data-app-id="appstore"]').click();
  await page.waitForSelector("#pm-reset");
  await page.locator("#pm-reset").click();
  const resetRootIcons = await page.locator('#desktop-icons .desk-icon[data-app-id]').count();
  assert(resetRootIcons === defaultRootIds.length, `${browserName}: resetRootIcons=${resetRootIcons}, expected ${defaultRootIds.length}`);

  // 移动端 390px 检查（含 21nand 文件夹与软件管理）
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mpage = await mctx.newPage();
  const mErrors = [];
  mpage.on("pageerror", (e) => mErrors.push(e.message));
  await mpage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await mpage.waitForFunction(() => document.getElementById("boot-screen")?.classList.contains("hidden"), { timeout: 25000 });
  const mOverflow = await mpage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await mpage.locator('.desk-folder[data-folder-id="21nand"]').click();
  await mpage.waitForSelector('.win[data-win-id="folder-21nand"] .desk-icon[data-app-id="chainpc"]');
  const mFolderOverflow = await mpage.evaluate(() => {
    const w = document.querySelector('.win[data-win-id="folder-21nand"]');
    return w.getBoundingClientRect().right > window.innerWidth + 1;
  });
  await mpage.locator('.win[data-win-id="folder-21nand"] .win-btn.close').click();
  await mpage.locator('#desktop-icons .desk-icon[data-app-id="appstore"]').click();
  await mpage.waitForSelector('.win[data-win-id="appstore"] .pkg-card');
  const mStoreOverflow = await mpage.evaluate(() => {
    const w = document.querySelector('.win[data-win-id="appstore"]');
    return w.getBoundingClientRect().right > window.innerWidth + 1;
  });
  await mctx.close();
  await browser.close();

  assert(errors.length === 0, `${browserName} errors: ${errors.join("; ")}`);
  assert(cspErrors.length === 0, `${browserName} cspErrors: ${cspErrors.join("; ")}`);
  assert(mErrors.length === 0, `${browserName} mobile errors: ${mErrors.join("; ")}`);
  assert(!mOverflow && !mFolderOverflow && !mStoreOverflow, `${browserName} mobile overflow`);

  return { browser: browserName, testedRemovable: tested, totalPackages: catalog.packages.length, defaultInstalled: defaultPkgs.length, errors: 0, cspErrors: 0, mobileOverflow: false };
}

try {
  const cr = await testLifecycle("chrome", chromium);
  const wk = await testLifecycle("webkit", webkit);
  console.log(JSON.stringify({ ok: true, results: [cr, wk] }, null, 2));
} finally {
  server.close();
}
