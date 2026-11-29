# 21nand system（试做原型，未经他人复核）

打开网页即启动的纯静态桌面系统与全站点总入口。所有应用与站点均封装为独立软件包（`apps/<id>/manifest.json`），在「软件管理」中可按需安装、卸载（访客装卸记录仅存于各自浏览器 `localStorage`，卸载即关闭窗口、移除图标与命令并清理该软件保存的数据）。

> **照实说明**：链上并没有存着静态托管版 21nand system、这台计算机或语言模型；每次链上计算都是随只读请求临时送入空地址执行。不连钱包、不签名、不发交易、不花钱。纯静态零依赖（无 CDN、无 npm、无外部字体、无统计脚本、无构建步骤）。

## 对外三个入口
1. `https://desk.aihashrate.stream/`（Cloudflare Pages 静态入口）
2. `https://21nand.bem.city/`（链上 `tape://282.732.tape/`，经 bem.city 网关）
3. `https://282-732.tapekit.org/`（链上 `tape://282.732.tape/`，经 TapeKit 官方网关）

## 软件包结构
- `apps/<id>/manifest.json`：单个软件包的名称、图标、版本、类型（`builtin` 内置应用 / `web` 网站应用 / `tool` 小工具）、入口、联网域名、是否默认安装与分组。
- `apps/catalog.json`：全部经站长收录软件的总目录（共 24 个软件包，默认安装 16 个，其余 8 个在「软件管理」一键安装；站长作品收进桌面「21nand」文件夹，别人的作品直接正常摆在桌面并在新标签打开，「软件管理」与「关于」留在桌面）。
- `rust/`：`minc` 第四版 C 子集编译器的零依赖 safe Rust 源码（`minc-core` / `minc-cli` / `minc-wasm`），编出的 `apps/chainpc/minc_wasm.wasm` 随「链上计算机」软件包按需加载，并与 `js/minc.js` 每次编译逐字节互相核对。
- `_headers`：CSP 的 `frame-src` 白名单由 `tools/app.py` 自动根据目录生成（`script-src` 仅放开 `'self' 'wasm-unsafe-eval'`），不手写防漏。

## 加新站 / 撤旧站（十行速查，详见 `apps/APPS_GUIDE.md`）
1. 看列表：`python3 tools/app.py list`
2. 加新站：`python3 tools/app.py add my-site --name "新站名" --url "https://example.com/" --summary "一句话说明" --mode iframe`（对方不让嵌用 `--mode card`）
3. 撤旧站：`python3 tools/app.py remove my-site`
4. 手改清单后同步目录与 `_headers`：`python3 tools/app.py sync`
5. 上线生效：本机打开验过后，提交推送 GitHub 并重新部署 Cloudflare Pages 项目 `chaindesk`。
6. **为什么不做「从任意网址安装」**：让访客装任意外部网址等于在主人的域名下加载不受控页面，存在跨站信任风险；因此只允许安装目录内经主人审核的软件包，且内嵌网站一律加最小权限 `sandbox`。

## 本地运行与自测
```sh
python3 -m http.server 8788 --bind 127.0.0.1
```
浏览器打开 `http://127.0.0.1:8788/`。
