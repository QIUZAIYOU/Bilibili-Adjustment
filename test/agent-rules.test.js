/**
 * 门禁的变异测试：往夹具里注入一条违规，断言对应规则**真的会报**。
 *
 * 为什么需要：规则写错（选择器/正则永不匹配）时，门禁会永远显示 OK —— 那比没有门禁更危险。
 * 这里对每条规则都做一次「注入 → 必须失败」的对照，等价于把规则当成被测量的对象。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { runAgentRules, RULES } from '../scripts/lib/agent-rules.mjs'
const BASE = {
    'package.json': JSON.stringify({ version: '3.48.2', updates: '' }),
    'docs/updates.json': JSON.stringify({ items: ['3.48.2：修复某问题'] }),
    'README.md': '# 项目\n\n**当前版本：`v3.48.2`**（最后更新 `12.07 2026`）\n',
    'vite.config.js': 'export default { build: { terserOptions: { format: { comments: false } } } }\n',
    'src/app.ts': 'export const a = 1\n'
}
const write = (root, rel, content) => {
    const abs = resolve(root, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
}
const fixture = patch => {
    const root = mkdtempSync(resolve(tmpdir(), 'adj-agent-rules-'))
    Object.entries(BASE).forEach(([rel, content]) => write(root, rel, content))
    Object.entries(patch).forEach(([rel, content]) => write(root, rel, content))
    return root
}
const failuresOf = root => runAgentRules(root).map(failure => failure.id)
const withFixture = (patch, assertRule) => {
    const root = fixture(patch)
    try {
        assertRule(failuresOf(root))
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
}
test('夹具本身干净：零违规', () => {
    withFixture({}, ids => assert.deepEqual(ids, []))
})
test('变异必被拦：每条规则的注入都能被对应 id 抓住', () => {
    const mutations = [
        ['version-format', { 'package.json': JSON.stringify({ version: '3.48' }) }],
        ['updates-first-is-current', { 'docs/updates.json': JSON.stringify({ items: ['3.48.1：上一条'] }) }],
        ['updates-entry-budget', { 'docs/updates.json': JSON.stringify({ items: ['3.48.2：' + '冗长描述'.repeat(20)] }) }],
        ['readme-version', { 'README.md': '**当前版本：`v3.48.1`**\n' }],
        ['no-z-index-literal', { 'src/a.ts': '.x { z-index: 999999; }\n' }],
        ['no-data-v-query', { 'src/a.ts': 'const el = document.querySelectorAll("[data-v-1]") as unknown\n' }],
        ['gm-api-only-in-wrapper', { 'src/a.ts': 'GM_setValue("k", 1)\n' }],
        ['bridge-only-dynamic', { 'src/ui/lazy-panel.ts': 'export const A = 1\n', 'src/a.ts': 'import { A } from "./ui/lazy-panel"\nexport const b = A\n' }],
        ['no-mangle-properties', { 'vite.config.js': 'export default { build: { terserOptions: { mangle: { properties: { regex: /^_/ } } } } }\n' }],
    ['wbi-doc-first', { 'src/shared/wbi.ts': 'const MIXIN_KEY_ENC_TAB = [46, 47]\nexport default MIXIN_KEY_ENC_TAB\n' }]
    ]
    mutations.forEach(([id, patch]) => {
        withFixture(patch, ids => assert.ok(ids.includes(id), `注入 ${id} 后应被拦，实际失败项：${ids.join(',') || '无'}`))
    })
})
test('规则数量与变异样本一一对应（新增规则必须补变异）', () => {
    assert.equal(RULES.length, 10)
})
