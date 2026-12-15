import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import './browser-stubs.js'
/**
 * 首页推荐历史「换一换不跟手」回归。
 *
 * 真实故障：click 回调里同步 queryAll 读到的是**旧批次**，B 站自己的 handler 要等请求回来
 * 才 patch DOM，于是新批次永远没被记录；只有「上一次记录仍在飞行」或「卡片恰好为空走重试」
 * 两种偶然路径才会记到新批次，表现成偶发。
 * 修复后记录接受一份已固定的快照，DOM 后续怎么变都不影响这一批的写入。
 */
const dom = new JSDOM('<!DOCTYPE html><html><head></head><body><div class="recommended-container_floor-aside"></div></body></html>', {
    url: 'https://www.bilibili.com/',
    pretendToBeVisual: true
})
const installUiGlobals = (): void => {
    const target = globalThis as unknown as Record<string, unknown>
    const source = dom.window as unknown as Record<string, unknown>
    for (const name of [
        'document',
        'Element',
        'Document',
        'DocumentFragment',
        'Node',
        'MutationObserver',
        'HTMLElement',
        'HTMLAnchorElement',
        'HTMLButtonElement',
        'HTMLImageElement',
        'Event',
        'CustomEvent',
        'location',
        'Image',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'getComputedStyle'
    ]) target[name] = source[name]
    target.window = dom.window
}
installUiGlobals()
const {
    captureRecommendCards, cardIdentitySet, isSameCardSet, cardOrderSignature, nextBatchId, isHomeHistoryRecord, MAX_RECOMMEND_CARDS
} = await import('@/modules/home/history-capture')
const { homeHistoryFeatures } = await import('@/modules/home/history')
const { storageService } = await import('@/services/storage.service')
const { biliApis } = await import('@/shared/bili-apis')
const { sortAndDedupeHistoryRecords } = await import('@/modules/home/history-records')
const container = document.querySelector('.recommended-container_floor-aside') as HTMLElement
const VIDEO_A = 'https://www.bilibili.com/video/BV1xx411c7mD'
const VIDEO_B = 'https://www.bilibili.com/video/BV1xx411c7mE'
const addCard = (href: string, title: string, ad = false): void => {
    const card = document.createElement('div')
    card.className = ad ? 'feed-card feed-card-ad' : 'feed-card'
    const link = document.createElement('a')
    link.href = href
    const heading = document.createElement('h3')
    heading.title = title
    card.append(link, heading)
    container.append(card)
}
const resetCards = (): void => { container.innerHTML = '' }
const orig = {
    batchSet: storageService.batchSet,
    getAllRaw: storageService.getAllRaw,
    batchRemove: storageService.batchRemove,
    getVideoInformation: biliApis.getVideoInformation,
    now: Date.now
}
after(() => {
    storageService.batchSet = orig.batchSet
    storageService.getAllRaw = orig.getAllRaw
    storageService.batchRemove = orig.batchRemove
    biliApis.getVideoInformation = orig.getVideoInformation
    Date.now = orig.now
    dom.window.close()
})
test('采集：广告占位不再少记，非广告卡按页面顺序重排并封顶 11 条', () => {
    resetCards()
    for (let i = 0; i < 13; i++) addCard(`https://www.bilibili.com/video/BV1xx411c7m${i}`, `标题${i}`, i === 1)
    const cards = captureRecommendCards()
    assert.equal(cards.length, MAX_RECOMMEND_CARDS)
    assert.deepEqual(cards.map(c => c.title), [
        '标题0',
        '标题2',
        '标题3',
        '标题4',
        '标题5',
        '标题6',
        '标题7',
        '标题8',
        '标题9',
        '标题10',
        '标题11'
    ])
    assert.deepEqual(cards.map(c => c.order), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    resetCards()
    addCard('https://cm.bilibili.com/promo/1', '站外推广')
    addCard(VIDEO_A, '')
    assert.deepEqual(captureRecommendCards(), [])
})
test('卡片集合比对：tracking 参数不算换卡，视频变了才算', () => {
    const before = cardIdentitySet([{ url: VIDEO_A, title: 'a', order: 0 }])
    assert.ok(isSameCardSet(before, cardIdentitySet([{ url: `${VIDEO_A}?spm_id_from=x`, title: 'a', order: 0 }])))
    assert.ok(!isSameCardSet(before, cardIdentitySet([{ url: VIDEO_B, title: 'b', order: 0 }])))
    assert.ok(isSameCardSet(before, new Set()))
})
test('批次 ID：同一毫秒内递增，不与已有批次撞 key', () => {
    // 伪造时钟只在本次用例内有效，别把常量时间泄漏给后面的批次用例
    try {
        Date.now = () => 9_999_999_999_999
        assert.equal(nextBatchId(), 9_999_999_999_999)
        assert.equal(nextBatchId(), 10_000_000_000_000)
    } finally {
        Date.now = orig.now
    }
})
test('清空历史：只按记录值筛首页历史键，不误删 UP 黑名单旧数据', async () => {
    const removed: string[] = []
    storageService.getAllRaw = (async () => [
        { key: `${VIDEO_A}::1`, value: { title: '历史', order: 0, sessionTimestamp: 1 }},
        { key: 'blocked-up:123', value: { uid: '123', name: 'UP', ts: 1 }},
        { key: 'unrelated', value: { foo: 1 }}
    ]) as typeof storageService.getAllRaw
    storageService.batchRemove = (async (_db: string, keys: string[]) => {
        removed.push(...keys)
        return keys.length
    }) as typeof storageService.batchRemove
    await homeHistoryFeatures.clearRecommendVideoHistory.call({
        _pendingSnapshots: [],
        _panelRenderChain: null
    } as never)
    assert.deepEqual(removed, [`${VIDEO_A}::1`])
})
test('有序签名：仅顺序变化也算新批次（B站换一换常只重排同一批视频）', () => {
    const first = [{ url: VIDEO_A, title: 'a', order: 0 }, { url: VIDEO_B, title: 'b', order: 1 }]
    const reordered = [{ url: VIDEO_B, title: 'b', order: 0 }, { url: VIDEO_A, title: 'a', order: 1 }]
    assert.notEqual(cardOrderSignature(first), cardOrderSignature(reordered))
    // 集合比对看不出差别 —— 这正是旧实现漏记新顺序的原因
    assert.ok(isSameCardSet(cardIdentitySet(first), cardIdentitySet(reordered)))
    assert.equal(cardOrderSignature(first), cardOrderSignature([...first]))
})
test('isHomeHistoryRecord：兼容仅有 order 的旧记录，拒绝非历史值', () => {
    assert.ok(isHomeHistoryRecord({ key: 'k', value: { title: 'x', order: 0 }}))
    assert.ok(!isHomeHistoryRecord({ key: 'k', value: { uid: '1', name: 'x', ts: 2 }}))
    assert.ok(!isHomeHistoryRecord({ key: 'k', value: null }))
})
test('竞态回归：DOM 在请求中途换成新批次，写入的仍是点击时采到的旧快照', async () => {
    resetCards()
    addCard(VIDEO_A, '旧标题')
    const writes: Array<{ key: string, value: Record<string, unknown> }> = []
    const resolvers: Array<(value: unknown) => void> = []
    storageService.batchSet = (async (_db: string, entries: Array<{ key: string, value: Record<string, unknown> }>) => {
        writes.push(...entries)
        return entries.length
    }) as typeof storageService.batchSet
    storageService.getAllRaw = (async () => []) as typeof storageService.getAllRaw
    storageService.batchRemove = (async () => 0) as typeof storageService.batchRemove
    biliApis.getVideoInformation = (async () => new Promise(resolve => resolvers.push(resolve))) as typeof biliApis.getVideoInformation
    const ctx = {
        _disposed: false,
        _pendingSnapshots: [] as Array<{ cards: Array<{ url: string, title: string, order: number }>, batchId: number }>,
        setRecordRecommendVideoHistory: homeHistoryFeatures.setRecordRecommendVideoHistory
    }
    const snapshot = captureRecommendCards()
    const pending = ctx.setRecordRecommendVideoHistory(snapshot)
    await new Promise(resolve => setImmediate(resolve))
    // 模拟 B 站 handler 在请求返回后把卡片换掉
    resetCards()
    addCard(VIDEO_B, '新标题')
    resolvers.shift()?.(null)
    await pending
    assert.equal(writes.length, 1)
    assert.equal(writes[0].value.title, '旧标题')
    assert.equal(writes[0].value.url, VIDEO_A)
    ctx._disposed = true
})
test('连续换卡：两次点击各自成批，不丢中间批次也不共用同一批次时间', async () => {
    const writes: Array<{ key: string, value: Record<string, unknown> }> = []
    const resolvers: Array<(value: unknown) => void> = []
    storageService.batchSet = (async (_db: string, entries: Array<{ key: string, value: Record<string, unknown> }>) => {
        writes.push(...entries)
        return entries.length
    }) as typeof storageService.batchSet
    biliApis.getVideoInformation = (async () => new Promise(resolve => resolvers.push(resolve))) as typeof biliApis.getVideoInformation
    const ctx = {
        _disposed: false,
        _pendingSnapshots: [] as Array<{ cards: Array<{ url: string, title: string, order: number }>, batchId: number }>,
        setRecordRecommendVideoHistory: homeHistoryFeatures.setRecordRecommendVideoHistory
    }
    const first = ctx.setRecordRecommendVideoHistory([{ url: VIDEO_A, title: '第一批', order: 0 }])
    const second = ctx.setRecordRecommendVideoHistory([{ url: VIDEO_B, title: '第二批', order: 0 }])
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(resolvers.length, 1)
    resolvers.shift()?.(null)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(resolvers.length, 1)
    resolvers.shift()?.(null)
    await Promise.all([first, second])
    assert.deepEqual(writes.map(w => w.value.title), ['第一批', '第二批'])
    assert.notEqual(writes[0].value.sessionTimestamp, writes[1].value.sessionTimestamp)
    // 批次 ID 必须在入队时就确定：第二批虽然后写，时间戳也必须更大，否则旧批次会置顶
    assert.ok((writes[1].value.sessionTimestamp as number) > (writes[0].value.sessionTimestamp as number))
    assert.equal(sortAndDedupeHistoryRecords(writes).length, 2)
    ctx._disposed = true
})
test('面板刷新串行化：后一次刷新在前一次完成后才执行', async () => {
    const events: string[] = []
    let releaseFirst: (() => void) | null = null
    let renderCount = 0
    const ctx = {
        _disposed: false,
        generatorIndexRecommendVideoHistoryContents: async () => {
            const n = ++renderCount
            events.push(`start${n}`)
            await new Promise<void>(resolve => { releaseFirst = resolve })
            events.push(`end${n}`)
        }
    }
    // 第二次调用复用同一条链（合并末次），它要等补跑那轮也完成才 resolve
    let secondSettled = false
    try {
        const first = homeHistoryFeatures.refreshHistoryPanel.call(ctx as never)
        const second = homeHistoryFeatures.refreshHistoryPanel.call(ctx as never)
        void second.then(() => { secondSettled = true })
        await new Promise(resolve => setImmediate(resolve))
        assert.deepEqual(events, ['start1'])
        // 放行第一轮后，链自己补跑一次（合并末次），并不会立刻 resolve first
        releaseFirst?.()
        await new Promise(resolve => setImmediate(resolve))
        assert.deepEqual(events, ['start1', 'end1', 'start2'])
        assert.equal(secondSettled, false)
        releaseFirst?.()
        await Promise.all([first, second])
        assert.equal(secondSettled, true)
        assert.deepEqual(events, ['start1', 'end1', 'start2', 'end2'])
    } finally {
        // 断言失败时也要把还挂着的 generator 放掉，否则整个 npm test 会被吊住
        releaseFirst?.()
        ctx._disposed = true
    }
})
