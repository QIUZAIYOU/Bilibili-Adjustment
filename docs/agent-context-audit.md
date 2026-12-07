# 智能体上下文审计（2026-12-07）

> 目标：把「写在文档里、靠智能体记住」的规矩，尽可能换成机器能执行的代码 / 类型 / lint / 测试；再用可复现的测量决定剩余文字是否值得占用上下文。

## 1. 口径

- **注入区**（`AGENTS.md` 等根目录约定）每个会话都进系统提示词，成本按会话计；**按需区**（`docs/`、`design-demos/`）只在被显式打开时消耗。
- token 估算：中文 1 字 ≈ 1 token，其余 4 字符 ≈ 1 token（横向比较用，不绑定具体分词器）。
- 判定分类：
  1. **重复代码/类型** → 删除；
  2. **可机制强制** → 转 lint / 脚本 / 测试，再删文字；
  3. **不可再简化的判断** → 保留，且必须短。

## 2. 盘点（审计前）

| 文件 | tokens | 分类 | 处置 |
|---|---:|---|---|
| `AGENTS.md` | 16 421 | 混合：约 97% 已被代码 / 测试 / 门禁覆盖 | 精简至 296（-98.2%），全文存档 `docs/agent-context-archive.md` |
| `reasonix.toml` | 64 | 工具配置（沙箱白名单） | 保留 |
| `docs/typescript-migration.md` | 13 703 | 历史记录（迁移已完成） | 按需，不进上下文 |
| `docs/theme-system.md` | 6 479 | 现行参考（token 与主题） | 按需 |
| `docs/script-analysis.md` | 5 986 | 历史快照（2025-07，模块 version 字段已删除） | 按需，建议归档 |
| `docs/hot-update-assets.md` | 4 167 | 现行参考（热更 / 服务器 CORS） | 按需 |
| `docs/shadow-dom-helper-enhance-advices.md` | 3 459 | 一次性评审意见 | 按需，建议归档 |
| `docs/e2e-testing.md` | 3 430 | 现行参考（E2E 台） | 按需 |
| `design-demos/directions.md` | 3 019 | 一次性设计记录 | 按需，建议归档 |
| `docs/vue-migration-lessons.md` | 2 489 | 历史经验 | 按需，建议归档 |
| `docs/settings-panel.md` | 2 198 | 现行参考（设置弹窗） | 按需 |
| `docs/home-feed-feasibility.md` | 1 831 | 一次性可行性报告 | 按需，建议归档 |
| `design-demos/optimization-notes.md` | 1 798 | 一次性记录 | 按需，建议归档 |
| `docs/settings-modification-guide.md` | 1 736 | 现行操作指南 | 按需 |
| `docs/remaining-ui-vue-migration.md` | 1 244 | 历史（标题即「已完成」） | 按需，建议归档 |
| `design-demos/spec.md` | 1 180 | 一次性 spec | 按需，建议归档 |
| `docs/performance-guardrails.md` | 1 036 | 现行验收清单 | 按需 |

注入区合计：**16 485 → 360 tokens（-97.8%）**；按需区 5 万余 tokens 不进系统提示词。

## 3. 迁移对照（文字 → 机制）

| 原文字（AGENTS.md 段落） | 换成 | 验证 |
|---|---|---|
| 版本号必须是 `3.X.Y` | `check:agent` 规则 `version-format` | 变异测试注入 `3.48` → 报错 |
| 升版本必须同时加更新说明 | 规则 `updates-first-is-current` | 注入旧条目 → 报错 |
| 更新说明一句话、不得写长段 | 规则 `updates-entry-budget`（≤70 / ≤100 字） | 注入长条目 → 报错 |
| README 版本行须与 package.json 同步 | 规则 `readme-version` | 注入旧版本 → 报错 |
| 层级只允许 `var(--adj-z-*)` | 规则 `no-z-index-literal`（≥100 才拦） | 注入 `999999` → 报错 |
| scoped 属性只能 `getAttributeNames()` | 规则 `no-data-v-query` | 注入 `[data-v-1]` 选择器 → 报错 |
| 业务代码不要直调 `GM_*` | 规则 `gm-api-only-in-wrapper` | 注入 `GM_setValue()` → 报错 |
| 桥模块禁止被静态 import | 规则 `bridge-only-dynamic` | 注入静态 import → 报错 |
| 严禁 `mangle.properties` | 规则 `no-mangle-properties` | 注入配置 → 报错 |
| 禁 `enum` / `namespace` | ESLint `no-restricted-syntax`（`.d.ts` 豁免） | `lint:all` |
| 所有门禁清单、CI 步骤、上传门禁顺序 | 读 `package.json` / workflow / `upload.py` | 消融 T1：C 组（无文本）3/3 |
| 各函数/字段/面板的现状描述 | 代码本身 | — |
| 热更 `.js` 扩展名 / CORS 约束 | 代码注释（`build-hot-config.mjs`、`hot-config.service.ts`） | 消融 T2：C 组仅凭注释 3/3 |
| 历史复盘（3.36.5 漏更新、issue #27…） | `docs/agent-context-archive.md` | — |

> 只有「上传通道 / FTP 作废 / 本机 Node 22 测试挂起」三项没有任何门禁与实验覆盖，保留在根目录（约 300 tokens），并在结果文档里标为「无证据，暂留」。

## 4. 实证

### E1 上下文成本

`node scripts/audit-agent-context.mjs`（`check:context --budget 500` 已进 CI）：

- 注入区：16 485 → **360 tokens**（`AGENTS.md` 16 421 → 296）。
- 门禁新增 9 条规则 + 1 条 ESLint 规则，均为零运行时成本；产物 gzip 变化 +0.03 KB。

### E2 门禁变异矩阵（证明规则真的会拦）

`test/agent-rules.test.js`：对 9 条规则各注入 1 条违规，**9/9 全部被对应规则抓住**，干净夹具 0 违规。

附带发现：文字版「字面 z-index 禁止」表述过宽——组件内部局部层叠 `z-index: 1/2` 是安全的，真正风险是「与全局层级抢」（≥100）。机制版按 ≥100 判定，避免假阳性导致门禁被绕过。

### E3 会话审计（哪些文本真的被打开）

统计本仓库真实会话的 413 次工具调用：

- 被打开：`AGENTS.md` 11 次（注入 + 审计时逐行核对）、`README.md` 5 次、记忆文件 9 次。
- **`docs/` 下 12 份文档、`design-demos/` 3 份、一次都未被打开**——包括实现功能、发布 3.48.2 这类正好对应它们主题的工作。

结论：按需区文本在**实现类任务**里检索命中率为 0；它们作为档案有价值，但没有证据支持放进上下文。
补充（T2 问答任务）：当问题正好指向某份文档时，智能体会打开 `docs/hot-update-assets.md` 并引用行号——所以按需区该留，只是不该自动注入。

### E4 盲法消融

协议见 `docs/agent-ablation-protocol.md`（运行前预登记），结果见 `docs/agent-ablation-results.md`。

- T1（发布，7 分制，每条件 3 次）：A/B/C 中位数均为 **7/7**；A 相对 B、B 相对 C 的增益均为 0 < 预登记的 +2 → **根目录注入文本不通过**。
- T2（知识问答，3 分制）：A/B/C 均 3/3；**C 组在无 `AGENTS.md`、无 `docs/*.md` 时仅凭代码注释答对** → 该条文本冗余。
- 所有副本 0 次越界访问主仓库（无信息泄露）。
