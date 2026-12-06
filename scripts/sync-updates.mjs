/**
 * 由 docs/updates.json 生成 package.json 的 updates 字段（不改动其它内容）。
 *
 * 只镜像最近 RECENT_UPDATE_COUNT 条：完整历史留在 JSON，package.json 不再是一行 4000+ 字符。
 * 构建时的 @updates 直接读 JSON 源（vite.config.js），本脚本主要是为了 GitHub/Gitee 兜底源。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
    projectRoot,
    readUpdateItems,
    buildUpdatesString,
    RECENT_UPDATE_COUNT
} from './lib/updates.mjs'
const items = readUpdateItems()
const expected = buildUpdatesString(items)
const pkgPath = resolve(projectRoot, 'package.json')
const original = readFileSync(pkgPath, 'utf8')
const replaced = original.replace(
    /^(\s*"updates":\s*)"(?:[^"\\]|\\.)*"(,?)$/m,
    (_match, prefix, comma) => `${prefix}${JSON.stringify(expected)}${comma}`
)
if (replaced === original && !original.includes(JSON.stringify(expected))) {
    throw new Error('未找到 package.json 的 updates 字段，或内容已经一致')
}
writeFileSync(pkgPath, replaced)
console.log(`[sync:updates] 已镜像最近 ${Math.min(items.length, RECENT_UPDATE_COUNT)} 条（全历史 ${items.length} 条留在 docs/updates.json）`)
