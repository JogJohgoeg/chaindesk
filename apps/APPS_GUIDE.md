# 21nand system 加新站 / 撤旧站（十行速查）

1. 看现有列表：`python3 tools/app.py list`
2. 加一个新站：`python3 tools/app.py add my-site --name "新站名" --url "https://example.com/" --summary "一句话说明" --mode iframe`（不让嵌就用 `--mode card`）
3. 撤一个旧站：`python3 tools/app.py remove my-site`
4. 手改了某个 `apps/<id>/manifest.json` 后：`python3 tools/app.py sync`（自动同步 `apps/catalog.json` 并重新生成 `_headers` 的 `frame-src`）
5. 上线生效：本机打开验过后，提交推送 `git push` 并重新部署 Cloudflare Pages 项目 `chaindesk`。
6. **为什么不做「从任意网址安装」**：让访客在桌面里直接装任意外部网址，等于在主人的域名下加载不受控页面，会引入跨站信任与安全风险；因此只允许安装目录里经主人审核并写入白名单的软件包。
