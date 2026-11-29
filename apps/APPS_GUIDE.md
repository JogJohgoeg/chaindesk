# 21nand system 加新站 / 撤旧站（十行速查）

1. 看现有列表：`python3 tools/app.py list`
2. 加一个新站：`python3 tools/app.py add my-site --name "新站名" --url "https://example.com/" --summary "一句话说明" --mode iframe`（不让嵌就用 `--mode card`）
3. 撤一个旧站：`python3 tools/app.py remove my-site`
4. 手改了某个 `apps/<id>/manifest.json` 后：`python3 tools/app.py sync`（自动同步 `apps/catalog.json` 并重新生成 `_headers` 的 `frame-src`）
5. 上线生效：本机打开验过后，提交推送 `git push` 并重新部署 Cloudflare Pages 项目 `chaindesk`。
6. **收录一个站长看过点名的「别人的软件」**（强制卡片显示、不默认预装、一律新标签打开、不改 `_headers` 的 `frame-src`、自动带非本站作品声明与钱包安全提醒）：
   ```sh
   python3 tools/app.py add <编号> --group thirdparty --name "名称" --url "https://example.com/" --summary "对方原话介绍" --tape-name "1.2.416.tape"
   ```
   （非 `.tape` 站省略 `--tape-name`；需自定义钱包提醒可加 `--wallet-note "..."`）
7. **撤掉一个「别人的软件」**：`python3 tools/app.py remove <编号>`（同步重建 `apps/catalog.json` 与 `_headers`）
8. **为什么不做「从任意网址安装」**：让访客在桌面里直接装任意外部网址，等于在主人的域名下加载不受控页面，会引入跨站信任与安全风险；因此只允许安装目录里经站长审核并写入的软件包，第三方站也绝不在桌面窗口内嵌。
