import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
/**
 * `shadow-dom-helper` 的回归测试。
 *
 * 这个工具是评论相关功能（捞鱼、评论增强、时间戳跳转）唯一的跨 Shadow DOM 入口，
 * 历史上踩过两个真实故障，都必须由用例锁住：
 * 1. **新插入子树内部的 ShadowRoot 不被纳入观察** —— 楼中楼展开后再插入的内容永远收不到回调；
 * 2. **停止监听后仍在回调** —— 模块销毁后定时器还在跑，回调里访问已卸载的 DOM。
 */
const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { url: 'https://www.bilibili.com/' })
/** 逐项挂到 globalThis：被测模块直接读全局的 Element/NodeFilter/MutationObserver 等构造器 */
function installJSDOMGlobals (): void {
    const target = globalThis as unknown as Record<string, unknown>
    const source = dom.window as unknown as Record<string, unknown>
    for (const name of ['window', 'document', 'Element', 'Document', 'DocumentFragment', 'Node', 'NodeFilter', 'MutationObserver', 'ShadowRoot', 'HTMLElement']) {
        target[name] = name === 'window' ? dom.window : source[name]
    }
}
installJSDOMGlobals()
const { ShadowDOMHelper, collectShadowRoots, traverseAll, traverseFirst } = await import('@/utils/shadow-dom-helper')
const helper = new ShadowDOMHelper()
/** 等待条件成立（插入监听是「50ms 合并窗口 + 空闲调度」两段异步） */
async function waitFor (predicate: () => boolean, timeoutMs = 2000): Promise<void> {
    const start = Date.now()
    while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时')
        await new Promise<void>(resolve => setTimeout(resolve, 10))
    }
}
/** 造一个「宿主 + open shadow root」组合 */
function createHost (): { host: HTMLElement, shadow: ShadowRoot } {
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'open' })
    return { host, shadow }
}
function createSpan (className: string, text: string): HTMLElement {
    const span = document.createElement('span')
    span.className = className
    span.textContent = text
    return span
}
test('traverseFirst/traverseAll 能穿透 Shadow DOM，且光照 DOM 优先', () => {
    document.body.innerHTML = ''
    const lightNode = createSpan('target', 'light')
    const { host, shadow } = createHost()
    const shadowNode = createSpan('target', 'shadow')
    shadow.append(shadowNode)
    document.body.append(lightNode, host)
    assert.equal(traverseFirst(document.body, '.target'), lightNode)
    assert.deepEqual(traverseAll(document.body, '.target'), [lightNode, shadowNode])
})
test('多层嵌套的 Shadow DOM 也能查到', () => {
    document.body.innerHTML = ''
    const outer = createHost()
    const inner = createHost()
    const deepNode = createSpan('deep', 'deep')
    inner.shadow.append(deepNode)
    outer.shadow.append(inner.host)
    document.body.append(outer.host)
    assert.equal(traverseFirst(document.body, '.deep'), deepNode)
    assert.deepEqual(traverseAll(document.body, '.deep'), [deepNode])
})
test('collectShadowRoots 只返回当前树内的 ShadowRoot，不递归 shadow 内部', () => {
    document.body.innerHTML = ''
    const outer = createHost()
    const inner = createHost()
    outer.shadow.append(inner.host)
    document.body.append(outer.host)
    const roots = collectShadowRoots(document.body)
    assert.equal(roots.length, 1)
    assert.equal(roots[0], outer.shadow)
    assert.deepEqual(collectShadowRoots(outer.shadow), [inner.shadow])
})
test('非法选择器与非法根节点抛 TypeError', () => {
    assert.throws(() => traverseFirst(document.body, ':::bad'), TypeError)
    assert.throws(() => traverseAll(document.body, ''), TypeError)
    assert.throws(() => traverseFirst({} as unknown as Element, '.a'), TypeError)
    assert.throws(() => helper.observeInsertion(':::bad', () => {}), TypeError)
    assert.throws(() => helper.observeInsertion('.a', null as unknown as () => void, document.body), TypeError)
})
test('observeInsertion 会处理已存在的元素', async () => {
    document.body.innerHTML = ''
    const existing = createSpan('hit', 'existing')
    document.body.append(existing)
    const seen: string[] = []
    const stop = helper.observeInsertion('.hit', el => seen.push(el.textContent ?? ''), document.body)
    await waitFor(() => seen.length === 1)
    stop()
    assert.deepEqual(seen, ['existing'])
})
test('observeInsertion 能收到新插入子树内部 ShadowRoot 里的元素（历史故障回归）', async () => {
    document.body.innerHTML = ''
    const seen: string[] = []
    const stop = helper.observeInsertion('.hit', el => seen.push(el.textContent ?? ''), document.body)
    // 新插入的宿主元素在插入那一刻就带着 shadow root 与匹配内容
    const { host, shadow } = createHost()
    shadow.append(createSpan('hit', 'inner-shadow'))
    document.body.append(host)
    await waitFor(() => seen.includes('inner-shadow'))
    // 之后再往同一个 shadow root 里插入也要收到
    shadow.append(createSpan('hit', 'inner-shadow-2'))
    await waitFor(() => seen.includes('inner-shadow-2'))
    stop()
    assert.deepEqual(seen.sort(), ['inner-shadow', 'inner-shadow-2'])
})
test('observeInsertion 能收到既有嵌套 ShadowRoot 里新插入的元素（楼中楼展开回归）', async () => {
    document.body.innerHTML = ''
    // 现实结构：feed > thread(host) > replies(host) > 回复。
    // 「展开楼中楼」前 replies 的 shadow 就已存在，新回复是之后插入进去的。
    const feed = document.createElement('div')
    const thread = createHost()
    const replies = createHost()
    const oldReply = document.createElement('bili-comment-reply-renderer')
    oldReply.textContent = 'old'
    replies.shadow.append(oldReply)
    thread.shadow.append(replies.host)
    feed.append(thread.host)
    document.body.append(feed)
    const seen: string[] = []
    const stop = helper.observeInsertion('bili-comment-reply-renderer', el => seen.push(el.textContent ?? ''), feed)
    await waitFor(() => seen.length === 1)
    // 监听开始后才插入的回复
    const fresh = document.createElement('bili-comment-reply-renderer')
    fresh.textContent = 'fresh'
    replies.shadow.append(fresh)
    await waitFor(() => seen.length === 2)
    stop()
    assert.deepEqual(seen, ['old', 'fresh'])
})
test('stop() 之后不再回调，且可以重复调用', async () => {
    document.body.innerHTML = ''
    const seen: string[] = []
    const stop = helper.observeInsertion('.hit', el => seen.push(el.textContent ?? ''), document.body)
    await waitFor(() => true)
    stop()
    stop()
    document.body.append(createSpan('hit', 'after-stop'))
    await new Promise<void>(resolve => setTimeout(resolve, 300))
    assert.deepEqual(seen, [])
})
test('querySelector/querySelectorAll/queryDescendant 三个入口结果一致', () => {
    document.body.innerHTML = ''
    const { host, shadow } = createHost()
    const shadowNode = createSpan('target', 'shadow')
    shadow.append(shadowNode)
    document.body.append(host)
    assert.equal(helper.querySelector('.target'), shadowNode)
    assert.deepEqual(helper.querySelectorAll('.target'), [shadowNode])
    assert.equal(helper.queryDescendant(document.body, '.target'), shadowNode)
    assert.deepEqual(helper.queryDescendant(document.body, '.target', true), [shadowNode])
})
/**
 * 回归：查询根**自己就是 shadow host** 时必须能查到它 shadow 树里的内容。
 *
 * 真实故障（2026-10-28）：评论区 IP 属地消失。`showLocation(renderder, …)` 用
 * `queryDescendant(bili-comment-renderer, '#location' / 发布时间)` 找插入点，
 * 而 `bili-comment-renderer` 自己就是 shadow host —— TreeWalker 不包含根节点自身，
 * 旧实现只收集后代的 ShadowRoot，于是查不到 → 属地永远插不进去。
 */
test('查询根自身是 shadow host 时，也能查到其 shadow 树内的节点', () => {
    document.body.innerHTML = ''
    const { host, shadow } = createHost()
    const location = createSpan('location', 'IP属地：浙江')
    shadow.append(location)
    assert.equal(traverseFirst(host, '.location'), location)
    assert.deepEqual(traverseAll(host, '.location'), [location])
    assert.equal(helper.queryDescendant(host, '.location'), location)
})
test('根自身 shadow 树优先于其后代的 shadow 树，且不会重复命中', () => {
    document.body.innerHTML = ''
    const { host, shadow } = createHost()
    const selfNode = createSpan('target', 'self')
    shadow.append(selfNode)
    const child = createHost()
    const childNode = createSpan('target', 'child')
    child.shadow.append(childNode)
    document.body.append(host)
    shadow.append(child.host)
    assert.deepEqual(traverseAll(host, '.target'), [selfNode, childNode])
})
test('observeContentChanges 能收到宿主 shadow 内内容被原地重渲染（展开楼中楼回归）', async () => {
    document.body.innerHTML = ''
    // 现实结构：reply-renderer(host) > shadow > div#contents
    const host = document.createElement('bili-comment-reply-renderer')
    const shadow = host.attachShadow({ mode: 'open' })
    const contents = document.createElement('div')
    contents.id = 'contents'
    contents.textContent = 'https://github.com/setube/github-chinese'
    shadow.append(contents)
    document.body.append(host)
    const hits: number[] = []
    const stop = helper.observeContentChanges(host, () => { hits.push(Date.now()) })
    // 展开更多回复：元素不换，只把 #contents 重写一遍
    contents.innerHTML = '<span>https://github.com/setube/github-chinese</span>'
    await waitFor(() => hits.length > 0)
    // 重渲染顺带新建的嵌套 shadow root 里的变化也要收到
    const nested = document.createElement('div')
    const nestedShadow = nested.attachShadow({ mode: 'open' })
    contents.append(nested)
    await new Promise<void>(resolve => setTimeout(resolve, 150))
    const before = hits.length
    nestedShadow.append(createSpan('x', 'nested'))
    await waitFor(() => hits.length > before)
    stop()
    const afterStop = hits.length
    contents.innerHTML = '<span>after-stop</span>'
    await new Promise<void>(resolve => setTimeout(resolve, 200))
    assert.equal(hits.length, afterStop)
})
