import { test } from 'node:test'
import assert from 'node:assert/strict'
// 该模块改用 regexps 注册表（可热更）后不再是"零依赖"，注册表模块加载期会碰 location/window
import './browser-stubs.js'
import {
    sortAndDedupeHistoryRecords,
    trimOldHistoryBatches,
    historyIdentity
} from '@/modules/home/history-records'
const raw = (key: string, value: Record<string, unknown> = {}) => ({ key, value })
// 真实链接形态：headless 抓到的首页推荐卡就是这种干净 form，其余变体是同一视频可能出现的差异
const BV = 'BV1TLYU6AEcW'
const VIDEO = `https://www.bilibili.com/video/${BV}`
test('历史记录：先按批次时间倒序，批次内按页面顺序升序', () => {
    const list = [
        raw('c::2', { title: 'C', url: 'https://www.bilibili.com/video/BV3', order: 1, sessionTimestamp: 2 }),
        raw('a::2', { title: 'A', url: 'https://www.bilibili.com/video/BV1', order: 0, sessionTimestamp: 2 }),
        raw('b::1', { title: 'B', url: 'https://www.bilibili.com/video/BV2', order: 0, sessionTimestamp: 1 })
    ]
    assert.deepEqual(sortAndDedupeHistoryRecords(list).map(i => i.title), ['A', 'C', 'B'])
})
test('历史记录：同一批的视频连续排列，不被其他批次打断', () => {
    // 用户反馈「同批被拆散」回归：两批有 3 个重叠视频，旧去重会把重叠项吸到新批、旧批只剩独有项
    const list = [
        ...['A', 'B', 'C', 'D'].map((t, i) => raw(`BV${t}::1`, { title: t, url: `https://www.bilibili.com/video/BV1${t}`, order: i, sessionTimestamp: 1 })),
        ...['C', 'D', 'E', 'F'].map((t, i) => raw(`BV${t}::2`, { title: t, url: `https://www.bilibili.com/video/BV2${t}`, order: i, sessionTimestamp: 2 }))
    ]
    assert.deepEqual(sortAndDedupeHistoryRecords(list).map(i => i.title), ['C', 'D', 'E', 'F', 'A', 'B', 'C', 'D'])
})
test('历史记录：整批重复写入只保留一次（点击瞬间+观察器可能记到同一批）', () => {
    const batch = ['A', 'B'].map((t, i) => raw(`BV${t}::10`, { title: t, url: `https://www.bilibili.com/video/BV1${t}`, order: i, sessionTimestamp: 10 }))
    assert.equal(sortAndDedupeHistoryRecords([...batch, ...batch]).length, 2)
})
test('历史记录：同一批内同一视频只留一条，顺序按 order', () => {
    const list = [
        raw(`${BV}::10`, { title: '标题A', url: VIDEO, order: 0, sessionTimestamp: 10 }),
        raw(`${BV}::10`, { title: '标题B', url: `${VIDEO}?spm_id_from=x`, order: 1, sessionTimestamp: 10 })
    ]
    const result = sortAndDedupeHistoryRecords(list)
    assert.equal(result.length, 1)
    assert.equal(result[0].title, '标题A')
})
test('历史记录：跨批同视频保留各自快照（不再全局去重拆散批次）', () => {
    const list = [
        raw(`${BV}::10`, { title: '旧标题', url: VIDEO, order: 0, sessionTimestamp: 10 }),
        raw('BV2::10', { title: '视频2', url: 'https://www.bilibili.com/video/BV2', order: 1, sessionTimestamp: 10 }),
        raw(`${BV}::20`, { title: '新标题', url: VIDEO, order: 2, sessionTimestamp: 20 })
    ]
    const result = sortAndDedupeHistoryRecords(list)
    assert.equal(result.length, 3)
    assert.deepEqual(result.map(i => i.title), ['新标题', '旧标题', '视频2'])
})
test('历史记录：url 缺失时按 key 去重，缺字段不抛错', () => {
    const result = sortAndDedupeHistoryRecords([
        raw('k1', { title: '无 url' }),
        raw('k1', { title: '无 url 重复', sessionTimestamp: 5 }),
        raw('k2', {})
    ])
    assert.equal(result.length, 3)
    assert.deepEqual(sortAndDedupeHistoryRecords(null), [])
    assert.deepEqual(sortAndDedupeHistoryRecords(undefined), [])
})
test('历史记录：同一视频的链接形态不同也算同一身份（tracking 参数/尾斜杠/分P）', () => {
    const forms = [
        VIDEO,
        `${VIDEO}?spm_id_from=333.1007.tianma.1-1-1.click`,
        `${VIDEO}/?vd_source=a1b2c3`,
        `${VIDEO}?p=2`
    ]
    for (const url of forms) {
        assert.equal(historyIdentity({ url }), `video:${BV.toLowerCase()}`, url)
    }
    // 同一批内这些形态会合并为一条
    const list = forms.map((url, i) => raw(`${BV}::100`, { title: '同名视频', url, order: i, sessionTimestamp: 100 }))
    assert.equal(sortAndDedupeHistoryRecords(list).length, 1)
})
test('历史记录：bvid 链接与 av 链接混用时，key 前缀（API 返回的 bvid）优先', () => {
    const distinct = [
        raw('av113456789012::100', { title: '同名视频', url: 'https://www.bilibili.com/video/av113456789012', order: 0, sessionTimestamp: 100 }),
        raw(`${BV}::200`, { title: '同名视频', url: VIDEO, order: 0, sessionTimestamp: 200 })
    ]
    assert.equal(sortAndDedupeHistoryRecords(distinct).length, 2)
    const mixed = [
        raw(`${BV}::100`, { title: '同名视频', url: 'https://www.bilibili.com/video/av113456789012', order: 0, sessionTimestamp: 100 }),
        raw(`${BV}::200`, { title: '同名视频', url: VIDEO, order: 0, sessionTimestamp: 200 })
    ]
    assert.equal(sortAndDedupeHistoryRecords(mixed).length, 2)
})
test('historyIdentity：bvid/aid/番剧/无 id 各形态归一', () => {
    assert.equal(historyIdentity({ _key: `${BV}::1`, url: VIDEO }), `video:${BV.toLowerCase()}`)
    assert.equal(historyIdentity({ url: `${VIDEO}?p=3&spm_id_from=x` }), `video:${BV.toLowerCase()}`)
    assert.equal(historyIdentity({ url: 'https://www.bilibili.com/video/av170001' }), 'aid:170001')
    assert.equal(historyIdentity({ url: 'https://www.bilibili.com/bangumi/play/ep123456?from=search' }), 'bangumi:ep123456')
    assert.equal(historyIdentity({ url: 'https://www.bilibili.com/bangumi/play/ss28747' }), 'bangumi:ss28747')
    assert.equal(historyIdentity({ url: 'https://www.bilibili.com/list/watchlater?bvid=BV1xx411c7mD&oid=1' }), 'video:bv1xx411c7md')
    assert.equal(historyIdentity({ url: 'https://www.bilibili.com/read/cv12345/?from=feed' }), 'url:https://www.bilibili.com/read/cv12345')
    assert.equal(historyIdentity({ _key: 'k1::999' }), 'key:k1')
})
test('trimOldHistoryBatches：整批裁剪最老的批次，批内一条不动', () => {
    // 三批，每批两条；只留两批 → 最老的 100 批整批删除
    const list = [
        raw(`${BV}::300`, { title: '同名视频', url: VIDEO, order: 0, sessionTimestamp: 300 }),
        raw('BV2xx411c7mD::300', { title: '另一条', url: 'https://www.bilibili.com/video/BV2xx411c7mD', order: 1, sessionTimestamp: 300 }),
        raw(`${BV}::200`, { title: '同名视频', url: VIDEO, order: 0, sessionTimestamp: 200 }),
        raw('BV2xx411c7mD::200', { title: '另一条', url: 'https://www.bilibili.com/video/BV2xx411c7mD', order: 1, sessionTimestamp: 200 }),
        raw(`${BV}::100`, { title: '同名视频', url: VIDEO, order: 0, sessionTimestamp: 100 }),
        raw('BV2xx411c7mD::100', { title: '另一条', url: 'https://www.bilibili.com/video/BV2xx411c7mD', order: 1, sessionTimestamp: 100 })
    ]
    const trimmed = trimOldHistoryBatches(list, 2)
    assert.equal(trimmed.keptBatches, 2)
    // 同一批里的两条一起删，否则旧批会被拆散成散落的下半截
    assert.deepEqual(trimmed.removeKeys.sort(), [`${BV}::100`, 'BV2xx411c7mD::100'])
    // 未超阈值时不删任何东西
    assert.deepEqual(trimOldHistoryBatches(list, 10), { removeKeys: [], keptBatches: 3 })
    // 无 key 的记录删不掉，直接跳过（不报错也不额外计数）
    assert.deepEqual(trimOldHistoryBatches([raw('', { url: VIDEO, sessionTimestamp: 1 })], 0), { removeKeys: [], keptBatches: 0 })
    assert.deepEqual(trimOldHistoryBatches(null, 2), { removeKeys: [], keptBatches: 0 })
})
