/**
 * 更新说明一致性门禁
 *
 * `docs/updates.json` 是更新说明的事实源（全历史数组）；package.json 只镜像最近
 * RECENT_UPDATE_COUNT 条，供 GitHub/Gitee 兜底源读取。本脚本校验镜像与源一致，
 * 并禁止单条内容里出现分号（弹窗按 `;` 分割展示）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
    projectRoot,
    readUpdateItems,
    buildUpdatesString,
    RECENT_UPDATE_COUNT
} from './lib/updates.mjs'
try {
    const items = readUpdateItems()
    const pkg = JSON.parse(readFileSync(resolve(projectRoot, 'package.json'), 'utf8'))
    const expected = buildUpdatesString(items)
    if (pkg.updates !== expected) {
        console.error('[check:updates] package.json 的 updates 与 docs/updates.json 最近条目不一致')
        console.error('[check:updates] 请运行 npm run sync:updates 重新生成')
        process.exit(1)
    }
    const mirrored = Math.min(items.length, RECENT_UPDATE_COUNT)
    console.log(`[check:updates] OK（全历史 ${items.length} 条，镜像最近 ${mirrored} 条）`)
} catch (error) {
    console.error(`[check:updates] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
}
