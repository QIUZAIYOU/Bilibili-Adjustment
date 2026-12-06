/**
 * 更新说明单一事实源回归测试
 *
 * 覆盖：条目校验（分号/空值）、只镜像最近 N 条、package.json 与 JSON 源一致。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
    readUpdateItems,
    validateUpdateItems,
    buildUpdatesString,
    RECENT_UPDATE_COUNT
} from '../scripts/lib/updates.mjs'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
test('更新条目校验：合法数组通过', () => {
    assert.deepEqual(validateUpdateItems(['3.48.1：示例', '无版本条目']), [])
})
test('更新条目校验：分号、空条目、非字符串、空数组都会被拦下', () => {
    assert.ok(validateUpdateItems(['含;分号']).some(message => message.includes('含分号')))
    assert.ok(validateUpdateItems(['  ']).some(message => message.includes('为空')))
    assert.ok(validateUpdateItems([123]).some(message => message.includes('不是字符串')))
    assert.ok(validateUpdateItems([]).length > 0)
    assert.ok(validateUpdateItems(null).length > 0)
})
test('更新字符串：只取最近 count 条并补分号', () => {
    assert.equal(buildUpdatesString(['1.0.0：新', '0.9.0：旧', '0.8.0：更旧'], 2), '1.0.0：新;0.9.0：旧;')
    assert.equal(buildUpdatesString(['1.0.0：新'], 5), '1.0.0：新;')
})
test(`更新源：全历史留在 JSON，镜像只含最近 ${RECENT_UPDATE_COUNT} 条`, () => {
    const items = readUpdateItems()
    assert.ok(items.length > RECENT_UPDATE_COUNT, '源文件应保留完整历史')
    const mirrored = buildUpdatesString(items)
    assert.equal(mirrored.split(';').filter(Boolean).length, RECENT_UPDATE_COUNT)
    assert.ok(!mirrored.includes(items[items.length - 1]), '最旧条目不应进入镜像')
    assert.ok(mirrored.endsWith(';'))
})
test('package.json 的 updates 与 JSON 源镜像一致', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
    assert.equal(pkg.updates, buildUpdatesString(readUpdateItems()))
})
