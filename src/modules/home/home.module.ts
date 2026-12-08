import { eventBus } from '@/core/event-bus'
import { storageService } from '@/services/storage.service'
import { LoggerService } from '@/services/logger.service'
import { executeFunctionsSequentially, insertStyleToDocument } from '@/utils/common'
import { elementSelectors } from '@/shared/element-selectors'
import { EVENT_NAMES } from '@/shared/constants'
import { homeStyles } from '@/shared/styles/home-page'
import { homeHistoryFeatures } from './history'
import { homePaidMarkFeatures } from './paid-mark'
import { captureRecommendCards, cardOrderSignature } from './history-capture'
import type { RecommendCardSnapshot } from './history-capture'
import { insertHomeSettingsButton, removeHomeSettingsButton } from './settings-button'
import { retryQueue } from '@/utils/retry-queue'
import { SettingsDialogHost } from '@/components/settings-dialog'
const logger = new LoggerService('HomeModule')
/** 设置弹窗宿主：首页也挂一个（复用播放页那套 schema，首页功能开关都在里面） */
const settingsComponent = new SettingsDialogHost()
/** 一次性换卡观察器：等 B 站把新批次 patch 完再记录 */
interface HomeRollWatcher {
    observer: MutationObserver | null
    settleTimer: ReturnType<typeof setTimeout> | null
    deadlineTimer: ReturnType<typeof setTimeout> | null
    cleanup: () => void
}
/** 首页模块实例上下文（名与方法由本对象与展开的 features 提供） */
interface HomeModuleContext {
    name: string
    userConfigs: Record<string, unknown>
    _cleanup: Array<() => void>
    _disposed: boolean
    _pendingSnapshots: Array<{ cards: RecommendCardSnapshot[], batchId: number }>
    _panelRenderChain?: Promise<void> | null
    _panelRefreshQueued?: boolean
    _writesSinceTrim?: number
    _rollWatcher?: HomeRollWatcher | null
    _historyListClickBound?: boolean
    _historySearchCleanup?: (() => void) | null
    preFunctions: () => Promise<void>
    handleExecuteFunctionsSequentially: () => void
    initEventListeners: () => Promise<void>
    onRecommendRollClick: () => Promise<void>
    armRecommendChangeWatcher: (before: RecommendCardSnapshot[]) => void
    cancelRecommendChangeWatcher: () => void
    setRecordRecommendVideoHistory: (snapshot?: RecommendCardSnapshot[]) => Promise<void>
    markRecommendVideoPaidStatus: () => Promise<void>
    generatorIndexRecommendVideoHistoryContents: () => Promise<void>
    refreshHistoryPanel: () => Promise<void>
    insertIndexRecommendVideoHistoryPopover: () => Promise<void>
    initSettingsEntry: () => Promise<void>
}
export default {
    name: 'home',
    ...homeHistoryFeatures,
    ...homePaidMarkFeatures,
    async install (this: HomeModuleContext): Promise<void> {
        this._cleanup = []
        this._disposed = false
        this._pendingSnapshots = []
        this._cleanup.push(eventBus.on(EVENT_NAMES.APP_READY, async () => {
            logger.info('首页模块｜已加载')
            await this.preFunctions()
        }))
    },
    async uninstall (this: HomeModuleContext): Promise<void> {
        // 先置位：在途写入、排队批次、防抖清理与观察器回调都会在此后直接返回
        this._disposed = true
        this.cancelRecommendChangeWatcher()
        this._pendingSnapshots = []
        // 在途的刷新链读的是同一个 _disposed，会在当前这轮渲染后自行退出；
        // 只清引用，别 await —— 卸载路径不能卡在一次动态 import 上
        this._panelRenderChain = null
        this._panelRefreshQueued = false
        this._cleanup?.forEach(cleanup => cleanup())
        this._cleanup = []
        // 设置弹窗宿主：释放 Vue 实例与 resize/nav 监听（2026-10-23 审查发现）
        settingsComponent.destroy()
        // 重试队列是模块级单例：卸载后必须清空，否则旧模块的闭包会在新页面继续写 DOM
        retryQueue.clear()
        this._historyListClickBound = false
        this._historySearchCleanup?.()
        document.getElementById('indexRecommendVideoHistoryOpenButton')?.remove()
        const historyPopover = document.getElementById('indexRecommendVideoHistoryPopover') as
            (HTMLElement & { __popoverDismissCleanup?: () => void }) | null
        historyPopover?.__popoverDismissCleanup?.()
        historyPopover?.remove()
        // 设置入口与设置弹窗一并清理（弹窗是懒创建的，存在才需要移除）
        removeHomeSettingsButton()
        document.getElementById('VideoSettingsPopover')?.remove()
        insertStyleToDocument({ 'IndexAdjustmentStyle': '' })
    },
    async preFunctions (this: HomeModuleContext): Promise<void> {
        this.userConfigs = await storageService.getAll('user') as Record<string, unknown>
        // 冷启动（浏览器刚打开／恢复会话）时标签页可能尚不可见，旧实现直接整段跳过且无补救，
        // 表现为「首次打开首页功能不生效、刷新后才正常」。改为等到可见再执行一次。
        if (document.visibilityState !== 'visible') {
            logger.info('首页模块｜标签页不可见，等待可见后执行')
            await new Promise<void>(resolve => {
                const onVisible = (): void => {
                    if (document.visibilityState !== 'visible') return
                    document.removeEventListener('visibilitychange', onVisible)
                    resolve()
                }
                document.addEventListener('visibilitychange', onVisible)
                this._cleanup.push(() => document.removeEventListener('visibilitychange', onVisible))
            })
        }
        logger.info('标签页｜已激活')
        insertStyleToDocument({ 'IndexAdjustmentStyle': homeStyles.IndexAdjustment })
        this.handleExecuteFunctionsSequentially()
        await this.initEventListeners()
        await this.initSettingsEntry()
    },
    /** 首页的设置入口：右下角悬浮按钮组里插一颗图标按钮，点击开与播放页同一套设置弹窗 */
    async initSettingsEntry (this: HomeModuleContext): Promise<void> {
        // 首页没有自己的 schema，显式按播放页渲染（首页功能开关都在那套 schema 里）
        await settingsComponent.init(this.userConfigs, { pageType: 'video' })
        insertHomeSettingsButton(() => { void settingsComponent.openSettings() })
        logger.debug('首页设置入口丨已就绪')
    },
    async initEventListeners (this: HomeModuleContext): Promise<void> {
        // 事件委托到 document：B 站改版替换按钮节点后监听依然有效，也不再依赖 3s 等待窗口。
        // 必须排除脚本自己插进同一容器的「历史记录」按钮（它有相同的 .roll-btn class）。
        const rollSelector = elementSelectors.CSS('indexRecommendVideoRollButton') as string
        if (!rollSelector) return
        const onClick = (event: Event): void => {
            const target = event.target as Element | null
            if (!target || typeof target.closest !== 'function') return
            const button = target.closest(rollSelector)
            if (!button || button.id === 'indexRecommendVideoHistoryOpenButton') return
            void this.onRecommendRollClick()
        }
        document.addEventListener('click', onClick)
        this._cleanup.push(() => document.removeEventListener('click', onClick))
    },
    /** 换一换：先记旧批次，再等新卡片落定后记新批次 */
    async onRecommendRollClick (this: HomeModuleContext): Promise<void> {
        // 面板刷新放在最前，不被两步网络请求挡住；走串行入口，避免旧渲染盖掉新渲染
        void this.refreshHistoryPanel().catch(error => logger.warn('首页推荐历史｜面板刷新失败', error))
        const before = captureRecommendCards()
        this.armRecommendChangeWatcher(before)
        await this.setRecordRecommendVideoHistory(before)
    },
    /**
     * 一次性的换卡观察器：B 站自己的 handler 是异步 patch DOM 的，click 回调同步读到的必然是旧卡片。
     * 等卡片集合按视频身份真正变化、并且 DOM 静止 150ms 后再读新批次。
     * 8s 超时兜底（接口失败/无新卡）后自动出队，不会长期挂着观察器。
     */
    armRecommendChangeWatcher (this: HomeModuleContext, before: RecommendCardSnapshot[]): void {
        this.cancelRecommendChangeWatcher()
        if (this._disposed || typeof MutationObserver === 'undefined') return
        const container = elementSelectors.get('indexRecommendContainer')
        if (!container) return
        // 有序签名：集合相同但顺序变了也算新批次（B 站换一换常只重排旧视频）
        const beforeSignature = cardOrderSignature(before)
        const watcher: HomeRollWatcher = { observer: null, settleTimer: null, deadlineTimer: null, cleanup: () => {} }
        let done = false
        watcher.cleanup = () => {
            if (done) return
            done = true
            watcher.observer?.disconnect()
            if (watcher.settleTimer) clearTimeout(watcher.settleTimer)
            if (watcher.deadlineTimer) clearTimeout(watcher.deadlineTimer)
            if (this._rollWatcher === watcher) this._rollWatcher = null
        }
        const finish = (shouldCheck: boolean): void => {
            watcher.cleanup()
            if (!shouldCheck || this._disposed) return
            const after = captureRecommendCards()
            if (!after.length || cardOrderSignature(after) === beforeSignature) return
            void (async () => {
                await this.setRecordRecommendVideoHistory(after)
                // 新批次入库后立刻刷新面板；串行入口保证这次排在点击时那次之后，读到最新库
                void this.refreshHistoryPanel().catch(error => logger.warn('首页推荐历史｜面板刷新失败', error))
                await this.markRecommendVideoPaidStatus()
            })()
        }
        watcher.observer = new MutationObserver(() => {
            if (watcher.settleTimer) clearTimeout(watcher.settleTimer)
            watcher.settleTimer = setTimeout(() => finish(true), 150)
        })
        watcher.observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['href']})
        watcher.deadlineTimer = setTimeout(() => finish(false), 8000)
        this._rollWatcher = watcher
    },
    cancelRecommendChangeWatcher (this: HomeModuleContext): void {
        this._rollWatcher?.cleanup()
        this._rollWatcher = null
    },
    handleExecuteFunctionsSequentially (this: HomeModuleContext): void {
        const functions = [
            // 按钮插入提前并与其他功能并行，避免等记录完成才出现
            () => this.insertIndexRecommendVideoHistoryPopover(),
            () => this.setRecordRecommendVideoHistory(),
            () => this.markRecommendVideoPaidStatus()
        ]
        // 与播放页一致：每批结束后 drain 一次，让 register 的重试任务尽早获得机会
        executeFunctionsSequentially(functions, { concurrency: 3, onAfterChunk: () => retryQueue.drain() })
    }
}
