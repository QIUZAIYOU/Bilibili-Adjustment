/**
 * 更新说明的单一事实源工具
 *
 * - `docs/updates.json` 保存全历史（最新在最前）；
 * - 产物 `@updates`、package.json 的 `updates` 只镜像最近 RECENT_UPDATE_COUNT 条，
 *   避免一行字符串越攒越长（132 条时 package.json 里是 4000+ 字符的单行）；
 * - 构建（vite.config.js）直接读这里，不依赖有人记得先跑 `npm run sync:updates`；
 * - `check:updates` 仍校验 package.json 镜像与本源一致，保证 GitHub/Gitee 兜底源不落后。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
/** 发布给用户的更新日志只需要覆盖最近几个版本，完整历史留在 docs/updates.json */
export const RECENT_UPDATE_COUNT = 5
export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const updatesSourcePath = resolve(projectRoot, 'docs/updates.json')
/**
 * 校验条目：弹窗按 `;` 分割，单条里出现分号会错位；空条目/非字符串同样禁止。
 * @returns {string[]} 问题描述（空数组表示合法）
 */
export const validateUpdateItems = items => {
    if (!Array.isArray(items) || items.length === 0) return ['缺少非空的 items 数组']
    const problems = []
    items.forEach((item, index) => {
        if (typeof item !== 'string') {
            problems.push(`第 ${index + 1} 条不是字符串`)
            return
        }
        const trimmed = item.trim()
        if (!trimmed) problems.push(`第 ${index + 1} 条为空`)
        if (trimmed.includes(';')) problems.push(`第 ${index + 1} 条含分号：${item}`)
    })
    return problems
}
/** 读取并校验全历史条目（最新在前） */
export const readUpdateItems = () => {
    let source
    try {
        source = JSON.parse(readFileSync(updatesSourcePath, 'utf8'))
    } catch (error) {
        throw new Error(`读取 ${updatesSourcePath} 失败：${error instanceof Error ? error.message : String(error)}`)
    }
    const problems = validateUpdateItems(source?.items)
    if (problems.length) {
        throw new Error(`docs/updates.json 校验失败：\n- ${problems.join('\n- ')}`)
    }
    return source.items.map(item => item.trim())
}
/**
 * 拼出运行时需要的更新说明字符串：只取最近 count 条，每条末尾补 `;`。
 * 更新条目默认从源文件读取；传 items 可脱离文件做纯函数测试。
 */
export const buildUpdatesString = (items = readUpdateItems(), count = RECENT_UPDATE_COUNT) =>
    items.slice(0, count).map(item => `${item};`).join('')
