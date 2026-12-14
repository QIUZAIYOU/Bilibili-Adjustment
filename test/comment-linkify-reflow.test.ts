import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
/**
 * 评论链接化的「原地重渲染」回归（2026-11-21 用户反馈）
 *
 * 真实现象：楼中楼里默认显示的那条回复 URL 已链接化，点「查看更多回复」之后
 * 整条回复恢复成纯文本。原因是 B 站复用同一个渲染器元素、只重渲染宿主 shadow 里的
 * `#contents`，靠元素插入触发的链接化不会再来一次。
 *
 * 这里用 jsdom 造出「渲染器宿主 + shadow > #contents」的最小结构，
 * 直接驱动 commentFeatures 的链接化 / 内容监听两个入口。
 */
const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { url: 'https://www.bilibili.com/video/BV1xx411c7mD' })
/** 逐项挂到 globalThis：被测模块直接读全局的 Element/MutationObserver 等构造器 */
function installJSDOMGlobals (): void {
    const target = globalThis as unknown as Record<string, unknown>
    const source = dom.window as unknown as Record<string, unknown>
    for (const name of ['window', 'document', 'Element', 'Document', 'DocumentFragment', 'Node', 'NodeFilter', 'MutationObserver', 'ShadowRoot', 'HTMLElement', 'HTMLImageElement', 'Event', 'MouseEvent', 'CustomEvent', 'getComputedStyle', 'location']) {
        target[name] = name === 'window' ? dom.window : source[name]
    }
}
installJSDOMGlobals()
const { commentFeatures } = await import('@/modules/video/comment')
const URL_TEXT = 'https://github.com/setube/github-chinese'
/** 造一个「渲染器宿主 + shadow > #contents」结构（真实评论区就是这层 shadow） */
function createReplyHost (text: string): { host: Element, contents: Element } {
    document.body.innerHTML = ''
    const host = document.createElement('bili-comment-reply-renderer')
    const shadow = host.attachShadow({ mode: 'open' })
    const contents = document.createElement('div')
    contents.id = 'contents'
    contents.textContent = text
    shadow.append(contents)
    document.body.append(host)
    return { host, contents }
}
/** 评论增强特性依赖的宿主上下文（只填本用例用到的字段） */
function createContext (): Record<string, unknown> {
    return {
        userConfigs: {},
        _cleanup: [],
        _commentObservationCleanups: [],
        formatCommentContents: commentFeatures.formatCommentContents,
        watchCommentContent: commentFeatures.watchCommentContent
    }
}
async function waitFor (predicate: () => boolean, timeoutMs = 2000): Promise<void> {
    const start = Date.now()
    while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error('waitFor 超时')
        await new Promise<void>(resolve => setTimeout(resolve, 10))
    }
}
/** 停止本用例挂上的内容监听，避免残留定时器干扰后面用例 */
function stopWatchers (ctx: Record<string, unknown>): void {
    const stops = ctx._commentObservationCleanups as Array<() => void>
    stops.forEach(stop => stop())
    stops.length = 0
}
test('楼中楼内容被原地重渲染后，链接化会自动补回', async () => {
    const { host, contents } = createReplyHost(URL_TEXT)
    const ctx = createContext()
    const runner = ctx as { formatCommentContents: (host: Element) => void, watchCommentContent: (host: Element) => void }
    runner.formatCommentContents.call(ctx, host)
    const firstAnchor = contents.querySelector('a[bilibili-adjustment-element]')
    assert.ok(firstAnchor, '首次链接化应生成锚点')
    assert.equal(firstAnchor.getAttribute('href'), URL_TEXT)
    assert.equal(firstAnchor.textContent, URL_TEXT)
    runner.watchCommentContent.call(ctx, host)
    // 展开更多回复：渲染器元素不换，B 站把 #contents 重写成纯文本
    contents.textContent = URL_TEXT
    assert.equal(contents.querySelector('a'), null, '重写后锚点应已消失（模拟 B 站抹掉注入内容）')
    await waitFor(() => Boolean(contents.querySelector('a[bilibili-adjustment-element]')))
    const restored = contents.querySelector('a[bilibili-adjustment-element]')
    assert.equal(restored?.getAttribute('href'), URL_TEXT)
    assert.equal(restored?.textContent, URL_TEXT)
    // 补回后不会继续套娃（嵌套 <a> 会被浏览器拆坏）
    await new Promise<void>(resolve => setTimeout(resolve, 150))
    assert.equal(contents.querySelectorAll('a').length, 1)
    stopWatchers(ctx)
})
test('没有 URL 的评论：观察器回调不会反复写回 innerHTML', async () => {
    const { host, contents } = createReplyHost('这里没有任何链接')
    const ctx = createContext()
    const runner = ctx as { formatCommentContents: (host: Element) => void, watchCommentContent: (host: Element) => void }
    let writes = 0
    const descriptor = Object.getOwnPropertyDescriptor(dom.window.Element.prototype, 'innerHTML')
    assert.ok(descriptor?.get && descriptor?.set)
    Object.defineProperty(contents, 'innerHTML', {
        configurable: true,
        get () { return descriptor.get!.call(this) },
        set (value: string) { writes += 1; descriptor.set!.call(this, value) }
    })
    runner.formatCommentContents.call(ctx, host)
    runner.watchCommentContent.call(ctx, host)
    assert.equal(writes, 0, '内容没有可链接化片段时不应写 innerHTML')
    contents.textContent = '换了一段纯文本'
    await new Promise<void>(resolve => setTimeout(resolve, 200))
    assert.equal(writes, 0, '重渲染后仍然没有可链接化片段，也不应写 innerHTML')
    stopWatchers(ctx)
})
