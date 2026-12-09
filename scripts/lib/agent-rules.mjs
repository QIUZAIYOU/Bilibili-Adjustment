/**
 * 可测的规则引擎：从任意根目录读取工程状态，返回违规列表。
 *
 * 抽成纯函数是为了让 `test/agent-rules.test.ts` 能「注入一条违规 → 断言对应规则必报」，
 * 也就是证明门禁真的会拦，而不是永远静默通过。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, extname } from 'node:path'
/** 桥模块：静态引入 SFC 与 Vue，只能被动态 import */
const isBridge = rel => /lazy-panels?\.ts$/.test(rel)
/** GM API 唯一允许出现的位置（其余业务代码一律走 storageService） */
const GM_WRAPPER = 'src/services/gm-storage.service.ts'
const GM_CALL = /\bGM_(?:getValue|setValue|deleteValue|listValues|xmlhttpRequest|addValueChangeListener)\s*\(/
const stripLineComments = text => text.split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n')
const MIN_ENTRY_CHARS = 70
const MAX_ENTRY_CHARS = 100
const collectStyleFiles = (root, rel, out) => {
    const abs = resolve(root, rel)
    if (!existsSync(abs)) return out
    readdirSync(abs, { withFileTypes: true }).forEach(item => {
        const next = rel + '/' + item.name
        if (item.isDirectory()) collectStyleFiles(root, next, out)
        else if (['.ts', '.vue', '.js', '.css'].includes(extname(item.name))) out.push(next)
    })
    return out
}
/** 构建一次读取上下文：所有规则共享，避免重复读盘 */
export const createContext = root => {
    const read = rel => {
        try {
            return readFileSync(resolve(root, rel), 'utf8')
        } catch {
            return ''
        }
    }
    let pkg = {}
    let updates = []
    try {
        pkg = JSON.parse(read('package.json'))
    } catch { /* 由 version-format 规则报错 */ }
    try {
        updates = JSON.parse(read('docs/updates.json')).items || []
    } catch { /* 由 updates 规则报错 */ }
    return {
        root,
        read,
        pkg,
        version: String(pkg.version || ''),
        updates,
        readme: read('README.md'),
        srcFiles: collectStyleFiles(root, 'src', [])
    }
}
export const RULES = [
    {
        id: 'version-format',
        description: '版本号必须是 3.X.Y',
        run: ({ version }) => (/^3\.\d+\.\d+$/.test(version) ? [] : [`version=${version || '(缺失)'} 不满足 3.X.Y`])
    },
    {
        id: 'updates-first-is-current',
        description: '更新说明首条必须是当前版本',
        run: ({ version, updates }) => {
            if (!updates.length) return ['docs/updates.json 没有条目']
            return updates[0].startsWith(`${version}：`) ? [] : [`首条「${updates[0]}」不是 ${version} 的说明`]
        }
    },
    {
        id: 'updates-entry-budget',
        description: '更新说明一条一句话，不得写成长段',
        run: ({ updates }) => updates.flatMap((item, index) => {
            const problems = []
            if (index === 0 && item.length > MIN_ENTRY_CHARS) problems.push(`最新条目 ${item.length} 字，超过 ${MIN_ENTRY_CHARS}（应一句话）`)
            if (item.length > MAX_ENTRY_CHARS) problems.push(`第 ${index + 1} 条 ${item.length} 字，超过 ${MAX_ENTRY_CHARS}`)
            return problems
        })
    },
    {
        id: 'readme-version',
        description: 'README 文件头版本必须与 package.json 同步',
        run: ({ version, readme }) => (readme.includes(`**当前版本：\`v${version}\`**`) ? [] : [`README.md 未同步 v${version}`])
    },
    {
        id: 'no-z-index-literal',
        description: '全局层级不得写字面 z-index（≥100）',
        run: ({ read, srcFiles }) => srcFiles.flatMap(file => {
            const hits = []
            stripLineComments(read(file)).split('\n').forEach((line, index) => {
                const match = line.match(/z-index\s*:\s*(\d+)/)
                if (match && Number(match[1]) >= 100) hits.push(`${file}:${index + 1} 字面 z-index:${match[1]}，应改用 var(--adj-z-*)`)
            })
            return hits
        })
    },
    {
        id: 'no-data-v-query',
        description: '不得用 [data-v-] 属性选择器（恒为空）',
        run: ({ read, srcFiles }) => srcFiles.flatMap(file => (/querySelector(?:All)?\(\s*['"][^'"]*\[data-v-/.test(stripLineComments(read(file))) ? [`${file} 用了 [data-v-] 选择器，应改用 getAttributeNames()`] : []))
    },
    {
        id: 'gm-api-only-in-wrapper',
        description: '业务代码不得直调 GM_*',
        run: ({ read, srcFiles }) => srcFiles.filter(file => file !== GM_WRAPPER).flatMap(file => {
            const hits = []
            stripLineComments(read(file)).split('\n').forEach((line, index) => {
                if (GM_CALL.test(line)) hits.push(`${file}:${index + 1} 直调 GM_*，应走 storageService`)
            })
            return hits
        })
    },
    {
        id: 'bridge-only-dynamic',
        description: 'Vue 桥模块禁止被静态 import',
        run: ({ read, srcFiles }) => srcFiles.filter(file => !isBridge(file)).flatMap(file => (/^\s*import[^\n]*from\s+['"][^'"]*lazy-panels?['"]/m.test(read(file)) ? [`${file} 静态 import 了 Vue 桥模块`] : []))
    },
    {
        id: 'wbi-doc-first',
        description: '手写 WBI 签名前先照 docs/bilibili-wbi-signature.md（已用官方向量校验）',
        run: ({ read, srcFiles }) => {
            // 打乱表是 WBI 签名的唯一指纹：出现它就说明在自实现签名，必须对照文档而非重造
            const owners = srcFiles.filter(file => /MIXIN_KEY_ENC_TAB|get_mixin_key/.test(stripLineComments(read(file))))
            if (!owners.length) return []
            return read('docs/bilibili-wbi-signature.md')
                ? []
                : ['src 出现 WBI 签名实现，但 docs/bilibili-wbi-signature.md 缺失（412/-352 排查先看该文档）']
        }
    },
    {
        id: 'no-mangle-properties',
        description: '禁止开启 terser mangle.properties',
        run: ({ read }) => (/mangle\s*:\s*\{[^}]*properties/.test(stripLineComments(read('vite.config.js'))) ? ['vite.config.js 启用了 mangle.properties'] : [])
    }
]
/** 跑全部规则；返回只含失败项的数组 */
export const runAgentRules = root => {
    const context = createContext(root)
    return RULES.map(rule => {
        let problems = []
        try {
            problems = rule.run(context)
        } catch (error) {
            problems = [`规则执行异常：${error instanceof Error ? error.message : String(error)}`]
        }
        return { id: rule.id, description: rule.description, problems }
    }).filter(result => result.problems.length > 0)
}
