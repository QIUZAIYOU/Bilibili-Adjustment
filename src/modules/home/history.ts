import { LoggerService } from '@/services/logger.service'
import { storageService } from '@/services/storage.service'
import { getRegionName } from '@/shared/archive-regions'
import { retryQueue } from '@/utils/retry-queue'
import { biliApis } from '@/shared/bili-apis'
import { elementSelectors } from '@/shared/element-selectors'
import { getTemplates } from '@/shared/templates'
import { createElementAndInsert, addEventListenerToElement, enablePopoverLightDismiss } from '@/utils/common'
import { chunk } from '@/utils/lodash-lite'
import { mountHomeHistoryPanel } from '@/ui/home'
import { sortAndDedupeHistoryRecords, trimOldHistoryBatches } from './history-records'
/** 每写入这么多批才做一次全表裁剪：裁剪要读全库，不能挂在每次写入上 */
const TRIM_EVERY_N_WRITES = 8
import { captureRecommendCards, nextBatchId, isHomeHistoryRecord } from './history-capture'
import type { RecommendCardSnapshot } from './history-capture'
const logger = new LoggerService('HomeModule')
/** 首页推荐视频信息子集（记录用） */
interface HistoryVideoInfo {
    bvid?: string
    aid?: string | number
    tid?: string | number
    tid_v2?: string | number
    tname?: string
    tname_v2?: string
    pic?: string
    owner?: { name?: string }
}
/** 首页模块特性上下文（由 home.module 的模块实例混入） */
interface HomeHistoryContext {
    userConfigs: Record<string, unknown>
    _cleanup: Array<() => void>
    _disposed: boolean
    _recordingPromise?: Promise<void> | null
    /** 待写批次队列：ID 在采集时刻决定，写入顺序变化也不会打乱展示顺序 */
    _pendingSnapshots: Array<{ cards: RecommendCardSnapshot[], batchId: number }>
    /** 面板刷新串行链：并发渲染会让旧数据覆盖新数据，所有刷新必须排队 */
    _panelRenderChain?: Promise<void> | null
    /** 串行链跑到一半时又有新刷新请求：当前这条渲染完再补跑一次（合并末次） */
    _panelRefreshQueued?: boolean
    /** 距上次裁剪后写入了多少批（攒够 TRIM_EVERY_N_WRITES 才做一次全表裁剪） */
    _writesSinceTrim?: number
    _historyPanel?: { unmount: () => void } | null
    _historySearchCleanup?: (() => void) | null
    _historyListClickBound?: boolean
    clearRecommendVideoHistory: () => Promise<void>
    setRecordRecommendVideoHistory: (snapshot?: RecommendCardSnapshot[]) => Promise<void>
    generatorIndexRecommendVideoHistoryContents: () => Promise<void>
    refreshHistoryPanel: () => Promise<void>
    /** 插入首页推荐历史入口按钮（重试队列在锚点未就绪时会回调它） */
    insertIndexRecommendVideoHistoryPopover: () => Promise<void>
}
/**
 * 数量提醒阈值：达到后提示用户「记录较多，建议清空」。
 * 每批最多 11 条，200 条约等于 18 次换一换；超过这个量用户已经很难在列表里定位视频。
 */
export const HISTORY_SIZE_HINT_THRESHOLD = 200
/** 把一批快照写进存储；快照在调用时就已固定，不受后续 DOM 变化影响 */
const writeBatch = async (ctx: HomeHistoryContext, cards: RecommendCardSnapshot[], sessionTimestamp: number): Promise<void> => {
    const fetchVideoInfo = async (url: string): Promise<HistoryVideoInfo | null | undefined> => {
        try {
            return await biliApis.getVideoInformation('video', biliApis.getCurrentVideoID(url)) as HistoryVideoInfo | null | undefined
        } catch (error) {
            // 偶发网络失败重试一次，避免单次失败丢记录
            logger.debug('首页记录｜获取视频信息失败，重试一次', error)
            return await biliApis.getVideoInformation('video', biliApis.getCurrentVideoID(url)) as HistoryVideoInfo | null | undefined
        }
    }
    const entries: Array<{ key: string, value: Record<string, unknown> }> = []
    // 分批并发获取视频信息，替代串行请求解决记录滞后
    for (const batch of chunk(cards, 4)) {
        await Promise.allSettled(batch.map(async ({ url, title, order }) => {
            if (ctx._disposed) return
            if (!location.host.includes('bilibili.com') || url.includes('cm.bilibili.com')) return
            let videoInfo: HistoryVideoInfo | null | undefined
            try {
                videoInfo = await fetchVideoInfo(url)
            } catch { /* 获取失败则仅记录 DOM 基础信息，保证不丢记录 */ }
            if (ctx._disposed) return
            // 分类名：B 站 x/web-interface/view 已不再返回 tname / tname_v2（2026-10 实测均为空
            // 字符串），只剩数字分区 ID，故用内置分区表按老体系 tid 反查（tid_v2 是另一套
            // ID 体系、与老表数值重叠，不能拿来查表）。
            const category = videoInfo ? getRegionName(videoInfo.tid) : ''
            const historyKey = `${videoInfo?.bvid || videoInfo?.aid || url}::${sessionTimestamp}`
            entries.push({
                key: historyKey,
                value: {
                    title,
                    tid: videoInfo?.tid || '',
                    tid_v2: videoInfo?.tid_v2 || '',
                    tname: videoInfo?.tname || '',
                    tname_v2: videoInfo?.tname_v2 || '',
                    category,
                    url,
                    pic: videoInfo?.pic || '',
                    author: videoInfo?.owner?.name || '未知作者',
                    order,
                    sessionTimestamp
                }
            })
        }))
    }
    if (ctx._disposed || !entries.length) return
    // 单事务写入，替代逐条 set（换一换一次最多 11 条，逐条写会放大事务往返）
    await storageService.batchSet('index', entries)
    // 裁剪不必每次写入都跑：它要全表读一遍算批次数，而写入间隔只有几秒（用户连点换一换），
    // 每次跑等于把一次全表扫描塞进高频路径。攒够次数再裁，超额最多多留几批，不影响功能。
    ctx._writesSinceTrim = (ctx._writesSinceTrim ?? 0) + 1
    if (ctx._writesSinceTrim < TRIM_EVERY_N_WRITES) return
    ctx._writesSinceTrim = 0
    try {
        const trim = trimOldHistoryBatches(await storageService.getAllRaw('index'))
        if (trim.removeKeys.length) {
            await storageService.batchRemove('index', trim.removeKeys)
            logger.debug(`首页视频推荐历史｜已裁剪最老批次 ${trim.removeKeys.length} 条（保留 ${trim.keptBatches} 批）`)
        }
    } catch (error) {
        // 裁剪失败不影响本次记录
        logger.warn('首页视频推荐历史｜裁剪旧批次失败', error)
    }
}
export const homeHistoryFeatures = {
    async setRecordRecommendVideoHistory (this: HomeHistoryContext, snapshot?: RecommendCardSnapshot[]): Promise<void> {
        if (this._disposed) return
        // 传入快照时不再读 DOM：调用方已在确定的时刻采过样，后续 B 站怎么 patch 都不会改变这一批
        const cards = snapshot ?? captureRecommendCards()
        if (!cards.length) {
            logger.warn('首页视频推荐历史｜未找到推荐卡片，已加入重试队列（3 分钟内持续重试）')
            retryQueue.register('homeRecordHistory', () => {
                if (!captureRecommendCards().length) throw new Error('推荐卡片仍未就绪')
                return this.setRecordRecommendVideoHistory()
            })
            return
        }
        // 批次 ID 在「采集/入队那一刻」分配，而不是等网络请求真正写库时才分配。
        // 否则一次慢请求期间又来了新批次，重试或队列排空时生成的 ID 会反过来，
        // 让旧批次时间戳更大、排在新批次前面（用户看到「新批次没置顶」）。
        const batchId = nextBatchId()
        if (this._recordingPromise) {
            this._pendingSnapshots.push({ cards, batchId })
            return
        }
        this._recordingPromise = (async (): Promise<void> => {
            try {
                await writeBatch(this, cards, batchId)
                while (this._pendingSnapshots.length && !this._disposed) {
                    const { cards: queued, batchId: queuedId } = this._pendingSnapshots.shift()!
                    await writeBatch(this, queued, queuedId)
                }
                if (!this._disposed) logger.info('首页视频推荐历史｜已记录')
            } finally {
                this._recordingPromise = null
                if (this._disposed) this._pendingSnapshots = []
            }
        })()
        await this._recordingPromise
    },
    async insertIndexRecommendVideoHistoryPopover (this: HomeHistoryContext): Promise<void> {
        // 幂等：已经插过按钮就不再重复插入
        if (document.getElementById('indexRecommendVideoHistoryOpenButton')) return
        // 锚点逐级兜底：首页变体/改版可能没有 .feed-roll-btn，锚点缺失时绝不能抛错
        //（createElementAndInsert 对 null 会抛 Target must be a valid DOM node，进而中断首页功能链）
        const anchor = await elementSelectors.wait('indexRecommendVideoRollButtonWrapper')
            || elementSelectors.get('indexRecommendVideoRollButtonWrapper')
            || elementSelectors.get('indexRecommendContainer')
            || document.body
        createElementAndInsert(getTemplates.indexRecommendVideoHistoryOpenButton, anchor)
        const indexRecommendVideoHistoryOpenButton = document.getElementById('indexRecommendVideoHistoryOpenButton')
        if (!indexRecommendVideoHistoryOpenButton) {
            // 同上：冷启动时插入锚点可能尚未出现，失败不要静默放弃
            logger.warn('首页推荐历史入口｜按钮插入失败，已加入重试队列')
            retryQueue.register('homeHistoryButton', () => {
                if (!document.getElementById('indexRecommendVideoHistoryOpenButton')
                    && !elementSelectors.get('indexRecommendVideoRollButtonWrapper')
                    && !elementSelectors.get('indexRecommendContainer')) throw new Error('插入锚点仍未就绪')
                return this.insertIndexRecommendVideoHistoryPopover()
            })
            return
        }
        // 点击打开按钮时创建并显示弹窗
        const cleanup = addEventListenerToElement(indexRecommendVideoHistoryOpenButton, 'click', async () => {
            // 检查是否已存在弹窗，避免重复创建
            let popover = document.getElementById('indexRecommendVideoHistoryPopover') as
                (HTMLElement & { __popoverDismissCleanup?: (() => void) | null }) | null
            if (!popover) {
                popover = createElementAndInsert(getTemplates.indexRecommendVideoHistoryPopover, document.body) as
                    HTMLElement & { __popoverDismissCleanup?: (() => void) | null }
                // 统一的外部点击/Escape 关闭（原生 popover 的 light dismiss 在弹窗内按下、
                // 弹窗外松开拖选文字时会误关，故用手动模式 + 自定义判定）
                popover.__popoverDismissCleanup = enablePopoverLightDismiss(popover)
                // 弹窗关闭后移除容器（统一关闭逻辑），重开时整体重建，搜索框随之重置
                addEventListenerToElement(popover, 'toggle', (e: Event) => {
                    if ((e as ToggleEvent).newState === 'closed') {
                        popover!.__popoverDismissCleanup?.()
                        popover!.__popoverDismissCleanup = null
                        // 卸载 Vue 列表面板（容器随后移除，不卸载会残留实例与观察器）
                        this._historyPanel?.unmount()
                        this._historyPanel = null
                        popover!.remove()
                    }
                })
                // 绑定清空按钮事件（弹窗创建后只绑定一次）
                const clearBtn = document.getElementById('clearRecommendVideoHistoryButton')
                if (clearBtn) {
                    addEventListenerToElement(clearBtn, 'click', async () => {
                        this.clearRecommendVideoHistory()
                    })
                }
            }
            popover.showPopover()
            // 等待 DOM 更新后再渲染内容
            await new Promise(resolve => requestAnimationFrame(resolve))
            void this.refreshHistoryPanel().catch(error => logger.warn('首页推荐历史｜面板刷新失败', error))
        })
        this._cleanup.push(cleanup)
    },
    async clearRecommendVideoHistory (this: HomeHistoryContext): Promise<void> {
        // 只删首页历史键。index 库还存着 UP 黑名单的旧版迁移键，整库 clear 会把它们一起抹掉。
        const raw = await storageService.getAllRaw('index')
        const keys = raw
            .filter(item => isHomeHistoryRecord(item as { key?: unknown, value?: unknown }))
            .map(item => item.key)
            .filter((key): key is string => key !== null && key !== undefined && String(key) !== '')
            .map(String)
        if (keys.length) await storageService.batchRemove('index', keys)
        this._pendingSnapshots = []
        this._panelRenderChain = null
        this._panelRefreshQueued = false
        const popover = document.getElementById('indexRecommendVideoHistoryPopover')
        if (popover) {
            popover.hidePopover()
        }
    },
    /**
     * 面板刷新入口：串行 + 合并末次。
     *
     * 背景一（串行）：换一换时点击和观察器各触发一次刷新，两次都异步读库 + 动态 import Vue +
     * 重建面板。旧实现直接 void 并发调用，慢的那次会拿到更早的库快照、却最后渲染，
     * 把刚写入的新批次盖掉 —— 用户看到「新批次没置顶」。
     * 背景二（合并）：一次换一换会触发三次刷新（点击、观察器落定、打开弹窗），逐条排队等于
     * 完整渲染三次。串行链跑到一半时新来的请求不排队，而是打标记；当前这条渲染完再补跑一次，
     * 补跑必然读到最新库，因为排在它前面的写入都已落地。
     */
    async refreshHistoryPanel (this: HomeHistoryContext): Promise<void> {
        this._panelRefreshQueued = true
        // 已有渲染在跑：它结束时会自己补跑，这里直接返回，不再叠加一条链
        if (this._panelRenderChain) return this._panelRenderChain
        const run = async (): Promise<void> => {
            while (this._panelRefreshQueued && !this._disposed) {
                this._panelRefreshQueued = false
                await this.generatorIndexRecommendVideoHistoryContents()
            }
        }
        const chain = run()
        this._panelRenderChain = chain
        try {
            await chain
        } finally {
            if (this._panelRenderChain === chain) this._panelRenderChain = null
        }
    },
    /**
     * 渲染弹窗内容：宿主负责读库、排序与标题计数，列表区（分类栏 + 视频列表 +
     * 搜索过滤 + 分页懒加载 + 列表点击）交给 Vue 面板 HomeHistoryPanel.vue ——
     * 结构与 #id/.class 契约保持不变，故既有样式无需改动。
     */
    async generatorIndexRecommendVideoHistoryContents (this: HomeHistoryContext): Promise<void> {
        // 弹窗 DOM 还未创建时直接跳过（如点击"换一换"触发了渲染但弹窗未打开）。
        // 二次渲染（「换一换」）时模板里的列表节点已被移除，故以挂载点是否存在判断。
        const popoverEl = document.getElementById('indexRecommendVideoHistoryPopover')
        const listAnchor = document.getElementById('indexRecommendVideoHistoryList')
        const existingMount = document.getElementById('indexRecommendVideoHistoryPanelMount')
        if (!popoverEl || (!listAnchor && !existingMount)) return
        const indexRecommendVideoHistoriesRaw = await storageService.getAllRaw('index')
        const [titleEl, searchInput] = await elementSelectors.batch([
            'indexRecommendVideoHistoryPopoverTitle',
            'indexRecommendVideoHistorySearchInput'
        ])
        // 排序：按批次分组、批内保持记录时的页面顺序（详见 sortAndDedupeHistoryRecords）
        const records = sortAndDedupeHistoryRecords(indexRecommendVideoHistoriesRaw)
        const totalCount = records.length
        // 更新标题中的数量
        const titleSpan = titleEl?.querySelector('span') as HTMLElement | null
        if (titleSpan) {
            titleSpan.innerText = `首页视频推荐历史记录(${totalCount})`
        }
        // 清理上一次渲染遗留的包裹层/分类栏，把挂载点放在原列表位置。
        // 关键：挂载点在样式里为 display: contents（不生成盒子），面板根仍是 .history-body，
        // 从而保持「.adjustment-popover > .history-body > 分类栏/列表」的高度链与滚动行为。
        document.querySelector('#indexRecommendVideoHistoryPopover > .history-body')?.remove()
        // 分类栏按弹窗作用域查找（id 是本脚本自建的，但仍限定在弹窗内，避免误删页面上的同名元素）
        document.querySelector('#indexRecommendVideoHistoryPopover #indexRecommendVideoHistoryCategory')?.remove()
        let mountEl = existingMount
        if (!mountEl) {
            mountEl = document.createElement('div')
            mountEl.id = 'indexRecommendVideoHistoryPanelMount'
            if (listAnchor) listAnchor.after(mountEl)
            else popoverEl.appendChild(mountEl)
        }
        listAnchor?.remove()
        // 重新渲染（如点击「换一换」）时先卸载旧面板，避免实例与观察器残留
        this._historyPanel?.unmount()
        this._historyPanel = null
        // 兼容旧调用点（如 home.module.js 的卸载路径）：搜索监听与列表点击委托已迁入
        // Vue 面板，这里保留空清理函数与哨兵，避免旧代码调用时报错
        this._historySearchCleanup = () => {}
        this._historyListClickBound = true
        try {
            this._historyPanel = await mountHomeHistoryPanel(mountEl, {
                records,
                searchInput: searchInput as HTMLElement | null,
                totalCount
            })
        } catch (error) {
            logger.error('首页推荐历史｜列表面板加载失败', error)
        }
    }
}
