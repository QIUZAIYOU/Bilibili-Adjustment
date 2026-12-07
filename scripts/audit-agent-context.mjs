/**
 * 面向智能体的文本盘点与上下文成本测量。
 *
 * 目的：把「这份文档值多少上下文」变成可复现的数字，而不是凭感觉判断。
 * 口径：
 * - 自动注入区（`AGENTS.md` 及根目录约定文件）每个会话都进系统提示词，成本按会话计；
 * - `docs/`、`design-demos/` 只在被显式打开时消耗上下文，成本按需计；
 * - token 估算对中文按 1 字 ≈ 1 token、其余按 4 字符 ≈ 1 token 折算（常见 BPE 量级，
 *   用于横向比较，不追求与具体分词器一致）。
 *
 * 用法：
 *   node scripts/audit-agent-context.mjs            # 打印表格
 *   node scripts/audit-agent-context.mjs --json     # 供脚本消费
 *   node scripts/audit-agent-context.mjs --budget 12000   # 预算超限退出 1
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve, relative, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** 每个会话都会注入：成本最高，必须最瘦 */
const INJECTED = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules', 'reasonix.toml']
/** 技能/规则目录：若存在则视为自动注入 */
const INJECTED_DIRS = ['.cursor/rules', '.github/instructions', '.workbuddy/skills']
/** 按需打开：不进系统提示词，但仍属于「面向智能体的文本」 */
const ON_DEMAND_DIRS = ['docs', 'design-demos']
const stripBom = text => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
const countCjk = text => (text.match(/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g) || []).length
/** 粗略 token 估算：中文 1 字 1 token，其余 4 字符 1 token */
const estimateTokens = text => {
    const cjk = countCjk(text)
    const rest = text.length - cjk
    return Math.round(cjk + rest / 4)
}
const readText = abs => {
    try {
        return stripBom(readFileSync(abs, 'utf8'))
    } catch {
        return null
    }
}
const listMarkdown = dir => {
    const abs = resolve(projectRoot, dir)
    if (!existsSync(abs)) return []
    return readdirSync(abs)
        .filter(name => ['.md', '.mdc'].includes(extname(name)))
        .map(name => resolve(abs, name))
}
const collect = () => {
    const entries = []
    const push = (abs, scope) => {
        const text = readText(abs)
        if (text === null) return
        const broken = (text.match(/\ufffd/g) || []).length
        entries.push({
            path: relative(projectRoot, abs).replace(/\\/g, '/'),
            scope,
            bytes: new TextEncoder().encode(text).length,
            lines: text.split('\n').length,
            tokens: estimateTokens(text),
            brokenChars: broken
        })
    }
    INJECTED.forEach(name => {
        const abs = resolve(projectRoot, name)
        if (existsSync(abs)) push(abs, 'injected')
    })
    INJECTED_DIRS.forEach(dir => {
        const abs = resolve(projectRoot, dir)
        if (!existsSync(abs)) return
        const walk = current => {
            readdirSync(current, { withFileTypes: true }).forEach(item => {
                const next = resolve(current, item.name)
                if (item.isDirectory()) walk(next)
                else push(next, 'injected')
            })
        }
        walk(abs)
    })
    ON_DEMAND_DIRS.forEach(dir => listMarkdown(dir).forEach(abs => push(abs, 'on-demand')))
    return entries.sort((a, b) => b.tokens - a.tokens)
}
const entries = collect()
const injected = entries.filter(entry => entry.scope === 'injected')
const onDemand = entries.filter(entry => entry.scope === 'on-demand')
const sum = list => list.reduce((total, entry) => total + entry.tokens, 0)
const argv = process.argv.slice(2)
if (argv.includes('--json')) {
    console.log(JSON.stringify({
        injectedTokens: sum(injected),
        onDemandTokens: sum(onDemand),
        entries
    }, null, 2))
} else {
    const pad = (value, width) => String(value).padStart(width)
    console.log('每会话注入（进系统提示词）')
    console.log('  ' + pad('tokens', 7) + pad('bytes', 8) + pad('lines', 7) + '  file')
    injected.forEach(entry => console.log('  ' + pad(entry.tokens, 7) + pad(entry.bytes, 8) + pad(entry.lines, 7) + '  ' + entry.path + (entry.brokenChars ? '  [编码损坏 ' + entry.brokenChars + ']' : '')))
    console.log('  ' + pad(sum(injected), 7) + ' 合计')
    console.log('按需打开（不进系统提示词）')
    console.log('  ' + pad('tokens', 7) + pad('bytes', 8) + pad('lines', 7) + '  file')
    onDemand.forEach(entry => console.log('  ' + pad(entry.tokens, 7) + pad(entry.bytes, 8) + pad(entry.lines, 7) + '  ' + entry.path + (entry.brokenChars ? '  [编码损坏 ' + entry.brokenChars + ']' : '')))
    console.log('  ' + pad(sum(onDemand), 7) + ' 合计')
}
const budgetIndex = argv.indexOf('--budget')
if (budgetIndex !== -1) {
    const budget = Number(argv[budgetIndex + 1])
    const actual = sum(injected)
    if (Number.isFinite(budget) && actual > budget) {
        console.error(`[audit:context] 注入区 ${actual} tokens 超过预算 ${budget}`)
        process.exit(1)
    }
}
