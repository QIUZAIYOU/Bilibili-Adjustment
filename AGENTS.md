# Project memory

规则优先写进代码：能机器判定的加进 `scripts/check-agent-rules.mjs`、ESLint 或 `test/`，**不要写文档**。
版本 / 更新说明 / README / 落地页 / 主题 / 热更 / 弹窗 / 配置 / 滚动 / TS 约束已由 `check:*` 与 `test/*` 覆盖（对照表见 `docs/agent-context-audit.md`），本文不复述。

只保留三件「没有门禁、也测不出来」的环境事实：

- 上传走 `python scripts/upload-workbench.py`（阿里云云助手 API，本机无需私钥）；`scripts/upload.py` 是 SCP 通道，本机没有服务器私钥。`.env` 的 FTP 凭据已废弃（指向只剩 v3.21.0 的旧主机）。
- 本机 Node 22 跑全量 `npm test` 会因 `node:test` IPC 与遗留句柄挂起；用 `npx -y node@24.22.1 --import ./test/alias-loader.js --test --test-force-exit --test-concurrency=1 "test/*.test.js" "test/*.test.ts"`。
- 改完 `src` / `test` / `scripts` 后交付前跑一次 `npm run build`（不升版本、不上传）。
