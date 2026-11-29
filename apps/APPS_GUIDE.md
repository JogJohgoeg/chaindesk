# 21nand system 加新站 / 撤旧站（速查）

1. 看现有列表：`python3 tools/app.py list`
2. 加一个**站长自己的站**（自动归入桌面 `21nand` 文件夹，默认 `--owner` 为 `21nand`）：
   ```sh
   python3 tools/app.py add my-site --name "新站名" --url "https://example.com/" --summary "一句话说明" --group sites --mode iframe
   ```
   （不让嵌就用 `--mode card`）
3. 加一个**站长点名收录的别人的站**（带上 `--author "作者名"`，自动归为别人的作品：直接正常摆在桌面、默认安装、强制卡片新标签打开、不改 `_headers` 的 `frame-src`、说明带「不是本站作品」）：
   ```sh
   python3 tools/app.py add demo-app --author "对方作者名" --name "软件名" --url "https://example.com/" --summary "对方原话介绍" --tape-name "1.2.416.tape" --wallet
   ```
   （非 `.tape` 站省略 `--tape-name`；对方站会连钱包或含钱包相关脚本时加 `--wallet` 保留「21nand system 自己从不连钱包，点开以后是对方的网站」提示，默认不预装可加 `--no-default`）
4. 撤一个站（自己的或别人的都一样）：`python3 tools/app.py remove <编号>`
5. 手改了某个 `apps/<id>/manifest.json` 后：`python3 tools/app.py sync`（自动同步 `apps/catalog.json` 并重新生成 `_headers` 的 `frame-src`）
6. 上线生效：本机打开验过后，提交推送 `git push` 并重新部署 Cloudflare Pages 项目 `chaindesk`。
7. **为什么不做「从任意网址安装」**：让访客在桌面里直接装任意外部网址，等于在主人的域名下加载不受控页面，会引入跨站信任与安全风险；因此只允许安装目录里经站长审核并收录的软件包，且别人的网站一律在新标签打开、不嵌进桌面窗口。
