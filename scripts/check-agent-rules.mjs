/**
 * 智能体规则的机器门禁（CLI）。
 *
 * 规则本身在 `scripts/lib/agent-rules.mjs`，由 `test/agent-rules.test.ts` 逐条做
 * 「注入违规必须被拦」的变异测试 —— 这里只负责把结果打到终端并给出退出码。
 */
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { runAgentRules, RULES } from './lib/agent-rules.mjs'
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = runAgentRules(projectRoot)
if (failures.length) {
    failures.forEach(failure => {
        console.error(`[check:agent] ${failure.id} — ${failure.description}`)
        failure.problems.forEach(problem => console.error(`  - ${problem}`))
    })
    process.exit(1)
}
console.log(`[check:agent] OK（${RULES.length} 条规则全部通过）`)
