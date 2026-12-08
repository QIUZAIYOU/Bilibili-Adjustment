import { LoggerService } from '@/services/logger.service'
import { elementSelectors } from '@/shared/element-selectors'
import { biliApis } from '@/shared/bili-apis'
import { aiService, initializeAIService } from '@/services/ai.service'
import { storageService } from '@/services/storage.service'
import { openAdjustmentDialog } from '@/components/popover-dialog'
import { httpGet, httpPost, withFetchTimeout } from '@/utils/http'
import { retryQueue } from '@/utils/retry-queue'
import {
    SKIP_CACHE_API,
    createCacheEntry,
    getCurrentUid,
    createSkipMatcher,
    sanitizeSegments,
    findSkipTargetInSortedSegments,
    shouldRunAiIdentify,
    shouldDetachSkipListeners,
    classifyIdentifyResult,
    isChineseAiSubtitle,
    isAdCacheExpired,
    NO_AD_CACHE_TTL_MS
} from './skip-manager/pure'
import { perfStart, perfEnd } from '@/shared/perf'
import type { SkipSegment, SkipCacheEntry, SkipManagerEnv, SkipEpisode } from './skip-manager/types'
import type { IdentifyOutcome } from './skip-manager/pure'
/** 识别结果（供管理面板消费） */
interface RecognizeResult {
    segments: SkipSegment[]
    error: string | null
    bvid: string
}
/** 视频模块特性上下文（由 video.module 的模块实例混入） */
interface AdSkipContext {
    userConfigs: Record<string, unknown>
    advertisementIdentified: boolean
    _skipCacheApplied?: boolean
    _adVideo?: HTMLVideoElement | null
    _adTimeUpdateHandler?: (() => void) | null
    /** 识别窗口的复位定时器句柄：新一轮识别前必须先 clear，否则旧定时器会提前打开窗口 */
    _advertisementIdentifiedTimer?: ReturnType<typeof setTimeout> | null
    /** 在途识别 Promise：同一视频的重复触发复用同一次结果，避免 AI 请求中途 30s 窗口复位造成重复计费 */
    _adIdentifyInFlight?: Promise<unknown> | null
    /** 视频代次：换集时自增，旧代次的在途识别结果不再应用到新视频 */
    _adSkipGeneration?: number
    /** 「缓存片段已应用」标志的复位定时器句柄（同上） */
    _skipCacheAppliedTimer?: ReturnType<typeof setTimeout> | null
    /** 后台重试队列（失败识别时注册有界重试，与播放器模式重试共用实例） */
    _retryQueue: typeof retryQueue
    resolveSkipTargetId: () => Promise<string | null>
    autoSkipAdvertisementSegments: (segments: SkipSegment[] | null | undefined) => void
    _markSkipCacheApplied: () => void
    recognizeSkipSegments: (bvid: string) => Promise<RecognizeResult>
    setCacheLocked: (bvid: string, entry: SkipCacheEntry | null, locked: boolean) => Promise<SkipCacheEntry | null>
    identifyAdvertisementTimestamps: () => Promise<unknown>
    identifyAndStoreForSkip: (bvid: string, generation?: number) => Promise<{ outcome: IdentifyOutcome, segments: SkipSegment[] }>
    scheduleIdentifyRetry: (bvid: string) => void
    _detachAdSkipListeners: () => void
}
const logger = new LoggerService('VideoModule')
/** 识别完成后的冷却窗口：窗口内不再重复触发 AI（从「流程结束」开始计时，不再从开始就计时） */
const AD_IDENTIFY_COOLDOWN_MS = 30000
/** 广告识别重试预算：字幕可能几十分钟后才生成，默认 3 分钟太短（单独给到 15 分钟） */
const AD_IDENTIFY_RETRY_BUDGET_MS = 15 * 60 * 1000
/** 当前视频代次是否仍然有效（换集后旧代次的识别结果不得应用到新视频） */
function isAdGenerationCurrent (this: AdSkipContext, generation: number): boolean {
    return (this._adSkipGeneration ?? 0) === generation
}
/**
 * 真正执行「查缓存 → 必要时 AI 识别 → 应用片段」流程（不含门控、去重与冷却）。
 *
 * generation 在流程入口捕获：期间若换集，所有「写页面」动作都必须作废，
 * 否则一次长达两分钟的 AI 识别会把旧视频的片段跳到新视频上。
 */
async function runIdentifyAdvertisementFlow (this: AdSkipContext, generation: number): Promise<unknown> {
    // 说明：这里**不再**因「缓存片段已应用」而整体返回 —— 旧写法直接 return，
    // 导致任何有过缓存片段的视频永远不做 AI 识别。是否补全由下面「有无缓存片段」决定。
    // 重复绑定由 autoSkipAdvertisementSegments 内部的 _detachAdSkipListeners 兜住。
    // ss 链接也会尝试解析出当前分集（解析失败才放弃，见 resolveSkipTargetId）
    const bvid = await this.resolveSkipTargetId()
    if (!bvid || !isAdGenerationCurrent.call(this, generation)) return
    try {
        const cached = await storageService.adCacheGet(bvid) as SkipCacheEntry | null
        // 负缓存过期后当作未命中：AI 的一次误判不该把视频长期钉成「无广告」
        if (cached && !isAdCacheExpired(cached)) {
            logger.info('自动跳过广告丨命中本地缓存')
            // 读回必须过校验：缓存里的片段会直接写进 video.currentTime，
            // 非法值（NaN / 负数 / 超大值）会让播放器乱跳或抛异常（2026-10-23 审查发现）
            const segments = sanitizeSegments(cached.segments || cached)
            if (!shouldRunAiIdentify(segments)) {
                // 已有片段：只需确保监听在（换集后可能已被解绑），不重复调 AI
                if (isAdGenerationCurrent.call(this, generation)) this.autoSkipAdvertisementSegments(segments)
                return segments
            }
            // 空片段 = AI 曾经的「确认无广告」负缓存：继续往下，让远程共享缓存有机会覆盖这个结论
        }
    } catch (error) {
        logger.debug('自动跳过广告丨本地缓存读取失败', error)
    }
    try {
        // 共享缓存查询：走带超时的 httpGet（裸 fetch 挂起会永久卡住识别流程）
        const resp = await httpGet(`${SKIP_CACHE_API}?bvid=${bvid}`, { timeout: 10000 })
        const result = resp.data as { ok?: boolean; data?: { segments?: unknown }} | null
        if (result?.ok && result.data && !isAdCacheExpired(result.data)) {
            // 远程共享缓存对所有用户可见、内容不可信，必须先校验再使用
            const segments = sanitizeSegments(result.data.segments || [])
            logger.info('自动跳过广告丨命中远程缓存')
            try {
                await storageService.adCacheSet(bvid, result.data)
            } catch { /* 忽略异常 */ }
            if (isAdGenerationCurrent.call(this, generation)) this.autoSkipAdvertisementSegments(segments)
            return segments
        }
    } catch (error) {
        logger.debug('自动跳过广告丨远程缓存查询失败', error)
    }
    if (!isAdGenerationCurrent.call(this, generation)) return
    // 无缓存：真正调用 AI 识别。失败一律不写缓存并安排有界重试，避免一次抖动把视频
    // 永久钉成「无广告」（旧实现把失败 [] 当无广告写进共享缓存，7 天内所有人都拿不到识别）
    try {
        const result = await this.identifyAndStoreForSkip(bvid, generation)
        if (result.outcome === 'failed') this.scheduleIdentifyRetry(bvid)
        return result.segments
    } catch (error) {
        logger.warn('自动跳过广告丨识别流程异常，已安排重试', error)
        this.scheduleIdentifyRetry(bvid)
        return []
    }
}
export const adSkipFeatures = {
    async identifyAdvertisementTimestamps (this: AdSkipContext): Promise<unknown> {
        // 本函数负责「无缓存时用 AI 识别补全广告片段」：需总开关与 AI 识别子开关均开启
        if (!this.userConfigs.auto_skip || !this.userConfigs.ai_auto_identify) {
            logger.info('自动跳过广告丨功能已关闭（需开启「跳过片段」与「AI 自动识别广告」）')
            return
        }
        // 用「在途 Promise」去重而不是布尔 + 固定 30s 窗口：
        // AI 请求链路可达 120s + 90s 预算，旧窗口在请求中途就复位，导致重复识别与重复计费
        if (this._adIdentifyInFlight) {
            logger.debug('自动跳过广告丨已有识别在进行中，复用同一次结果')
            return this._adIdentifyInFlight
        }
        if (this.advertisementIdentified) {
            logger.debug('自动跳过广告丨识别冷却期内，跳过重复执行')
            return
        }
        const generation = this._adSkipGeneration ?? 0
        this.advertisementIdentified = true
        const task = runIdentifyAdvertisementFlow.call(this, generation)
        this._adIdentifyInFlight = task
        try {
            return await task
        } finally {
            if (this._adIdentifyInFlight === task) this._adIdentifyInFlight = null
            // 冷却窗口从「本次流程真正结束」开始计时；换集后不再给旧代次续期
            if (isAdGenerationCurrent.call(this, generation)) {
                if (this._advertisementIdentifiedTimer) clearTimeout(this._advertisementIdentifiedTimer)
                this._advertisementIdentifiedTimer = setTimeout(() => {
                    this.advertisementIdentified = false
                    this._advertisementIdentifiedTimer = null
                }, AD_IDENTIFY_COOLDOWN_MS)
            }
        }
    },
    /**
     * 真正执行 AI 识别并写缓存（不含门控），供首次识别与重试队列复用。
     * 结果用 classifyIdentifyResult 区分 found / no-ad / failed：
     * - failed（字幕未就绪 / AI 鉴权、额度、网络、解析失败）→ 不写任何缓存，返回空；
     * - no-ad（AI 正常作答、确认没有广告）→ 写负缓存，允许长期复用；
     * - found → 写缓存并立即应用跳过。
     */
    async identifyAndStoreForSkip (this: AdSkipContext, bvid: string, generation = this._adSkipGeneration ?? 0): Promise<{ outcome: IdentifyOutcome, segments: SkipSegment[] }> {
        const failed = (): { outcome: IdentifyOutcome, segments: SkipSegment[] } => ({ outcome: 'failed', segments: []})
        const videoInfo = await biliApis.getVideoInformation(String(this.userConfigs.page_type), bvid) as
            { cid?: string | number } | null | undefined
        if (!videoInfo?.cid) {
            logger.debug('自动跳过广告丨无法获取视频信息')
            return failed()
        }
        const subtitles = await biliApis.getVideoSubtitles(bvid, videoInfo.cid)
        if (!subtitles || subtitles.length === 0) {
            logger.debug('自动跳过广告丨字幕列表为空（可能尚未生成）')
            return failed()
        }
        // 优先 ai-zh，其次其它中文标记：B 站历史上有 ai-zh / AI-ZH / zh-CN 等多种取值，
        // 旧实现只认精确的 ai-zh，遇到其它取值就直接放弃识别（漏判来源之一）
        const chineseSubtitle = subtitles.find(s => isChineseAiSubtitle(s))
        if (!chineseSubtitle) {
            logger.debug('自动跳过广告丨未找到中文AI字幕')
            return failed()
        }
        const subtitleContent = await biliApis.getSubtitleContent(chineseSubtitle.subtitle_url as string)
        if (!subtitleContent || subtitleContent.length === 0) {
            logger.debug('自动跳过广告丨字幕内容为空（可能尚未生成）')
            return failed()
        }
        const subtitlesJsonString = JSON.stringify(subtitleContent.map(item => ({
            start: item.from,
            end: item.to,
            text: item.content
        })))
        let ok = false
        let raw: unknown = []
        try {
            await initializeAIService()
            perfStart('skip:identify')
            try {
                // 严格模式：AI 失败会返回 ok=false，不再与「确认无广告」混为一谈
                const strict = await aiService!.identifyAdvertisementSegmentsStrict(subtitlesJsonString)
                ok = strict.ok
                raw = strict.segments
            } finally {
                perfEnd('skip:identify')
            }
        } catch (error) {
            logger.debug('自动跳过广告丨AI 服务初始化失败', error)
            return failed()
        }
        const outcome = classifyIdentifyResult(raw, ok)
        if (outcome === 'failed') {
            logger.info('自动跳过广告丨识别失败（不写缓存），等待重试')
            return failed()
        }
        const adSegments = sanitizeSegments(raw)
        const uid = getCurrentUid()
        const cacheEntry = createCacheEntry(bvid, adSegments, uid)
        if (outcome === 'no-ad') {
            // 服务端对空结果有 7 天负缓存：AI 的一次误判会让所有用户长期拿不到识别。
            // 本地先压到 24h；expires_at 随条目上传，供服务端未来按字段收口 TTL。
            cacheEntry.expires_at = Date.now() + NO_AD_CACHE_TTL_MS
        }
        try {
            await httpPost(SKIP_CACHE_API, cacheEntry, { timeout: 15000 })
            logger.info('自动跳过广告丨识别结果已上传到远程缓存（' + outcome + '）')
        } catch (error) {
            logger.debug('自动跳过广告丨远程缓存上传失败', error)
        }
        try {
            await storageService.adCacheSet(bvid, cacheEntry)
            logger.info('自动跳过广告丨识别结果已缓存到本地（' + outcome + '）')
        } catch (error) {
            logger.debug('自动跳过广告丨本地缓存写入失败', error)
        }
        if (outcome === 'found') {
            // 识别期间换集了：缓存按 bvid 写没问题，但绝不能把旧视频片段应用到新视频
            if (isAdGenerationCurrent.call(this, generation)) {
                this.autoSkipAdvertisementSegments(adSegments)
            } else {
                logger.info('自动跳过广告丨识别期间已换集，片段已缓存但不应用到当前视频')
            }
        } else {
            logger.info('自动跳过广告丨AI 确认无广告时间段落')
        }
        return { outcome, segments: adSegments }
    },
    /**
     * 识别失败时注册有界重试（默认 3 分钟预算，退避间隔由 retryQueue 统一控制）。
     * 重复注册同一 bvid 会被队列内部按 id 去重，不会叠加。
     */
    scheduleIdentifyRetry (this: AdSkipContext, bvid: string): void {
        // 注册时记录代次：换集后该任务会被 clearByPrefix 清掉；万一已在执行，
        // 回调开头再判一次代次，避免把旧视频结果应用到新页面
        const generation = this._adSkipGeneration ?? 0
        this._retryQueue.register(`ad-identify:${bvid}`, async () => {
            if (!isAdGenerationCurrent.call(this, generation)) {
                logger.debug('自动跳过广告丨重试任务所属视频已切换，放弃本次重试')
                return
            }
            const result = await this.identifyAndStoreForSkip(bvid, generation)
            if (result.outcome === 'failed') throw new Error('广告识别仍未成功')
            logger.info('自动跳过广告丨重试成功（' + result.outcome + '）')
        }, { budgetMs: AD_IDENTIFY_RETRY_BUDGET_MS })
    },
    async autoSkipAdvertisementSegments (this: AdSkipContext, advertisementSegments: SkipSegment[] | null | undefined): Promise<void> {
        if (!advertisementSegments || advertisementSegments.length === 0) return
        // P0-2：窗口 + 单调状态 + 回跳重置匹配（替代原 Math.floor(currentTime) === start 的整数等值判断）
        const matcher = createSkipMatcher(advertisementSegments)
        if (matcher.sortedSegments.length === 0) return
        // 重复绑定防护：缓存片段 30 秒后会复位并可能再次应用，
        // 不先摘掉旧 handler 会在同一个 video 上叠加多个监听（重复判定 + 旧 handler 泄漏）
        this._detachAdSkipListeners()
        const bindToVideo = (video: HTMLVideoElement): void => {
            const handleTimeUpdate = (): void => {
                const currentTime = video.currentTime
                // 目标时间钳制到视频时长：片段数据来自共享缓存（内容不可信），
                // 异常大的 end 会把播放器直接甩到结尾（2026-10-23 审查发现）
                const duration = Number(video.duration)
                const maxTime = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY
                // 「加载完成时进度落在广告区间内」的主动判定：不依赖 timeupdate 的下一帧。
                // 进度记忆恢复 / #t= 锚点 / B 站官方续播都会把 currentTime 直接落到广告段内，
                // 且往往处于暂停态（timeupdate 不触发），只在监听里等就会漏跳。
                const loadedTarget = findSkipTargetInSortedSegments(matcher.sortedSegments, currentTime, duration)
                const target = loadedTarget !== null ? { skipTo: loadedTarget } : matcher.match(currentTime)
                if (target) {
                    const skipTo = Math.min(target.skipTo, maxTime)
                    if (Number.isFinite(skipTo) && skipTo > currentTime) {
                        logger.info(`自动跳过广告丨从 ${currentTime.toFixed(1)}s 跳转到 ${skipTo}s`)
                        video.currentTime = skipTo
                    }
                }
                // 只在播放真正结束时解绑。旧写法用 matcher.isFinishedAt(currentTime)（即 currentTime > lastEnd），
                // 进度一旦越过最后一个片段终点就摘掉全部监听：用户拖回广告段、或换集后旧时间轴尚未同步时，
                // 都不会再判定，等于这一集后半程彻底失去保护。
                if (shouldDetachSkipListeners(video)) {
                    this._detachAdSkipListeners()
                    logger.info('自动跳过广告丨播放结束，移除事件监听器')
                }
            }
            this._adVideo = video
            this._adTimeUpdateHandler = handleTimeUpdate
            video.addEventListener('timeupdate', handleTimeUpdate)
            // seeked / loadedmetadata 也判定一次：覆盖进度恢复完成、元数据就绪这类「加载完成」时机
            video.addEventListener('seeked', handleTimeUpdate)
            video.addEventListener('loadedmetadata', handleTimeUpdate)
            logger.info('自动跳过广告丨已启动，共检测到', matcher.sortedSegments.length, '个广告时间段', matcher.sortedSegments)
            // 立即判定：绑定时进度若已在广告区间内，当场跳走
            handleTimeUpdate()
        }
        let video = elementSelectors.get('video') as HTMLVideoElement | null
        if (!video) {
            // video 尚未就绪时不再直接丢弃片段：短暂等待后绑定（否则缓存/AI 识别结果白费，
            // 是「识别到了却没跳」的一大来源）
            video = await elementSelectors.wait('video', 5000) as HTMLVideoElement | null
        }
        if (!video) {
            logger.debug('自动跳过广告丨未等到 video 元素，放弃本次片段应用')
            return
        }
        bindToVideo(video)
    },
    /** 解绑自动跳过在 video 上挂的全部监听（timeupdate / seeked / loadedmetadata） */
    _detachAdSkipListeners (this: AdSkipContext): void {
        if (this._adVideo && this._adTimeUpdateHandler) {
            const handler = this._adTimeUpdateHandler as EventListener
            this._adVideo.removeEventListener('timeupdate', handler)
            this._adVideo.removeEventListener('seeked', handler)
            this._adVideo.removeEventListener('loadedmetadata', handler)
        }
        this._adVideo = null
        this._adTimeUpdateHandler = null
    },
    // Vue 版「跳过片段管理」入口（对外契约保持 showSkipSegmentManager(bvid)，内部按页面类型分发组件）
    async showSkipSegmentManager (this: AdSkipContext, bvid: string | number): Promise<unknown> {
        const isBangumi = this.userConfigs?.page_type === 'bangumi'
        // ss（季）链接先解析为具体分集再交给面板：season API 用 ep_id 查询同样返回整季剧集，
        // 这样面板能列出全部剧集，且「当前集」可正确定位（否则 ss 页会显示为全部无片段）
        const targetId = isBangumi
            ? (await this.resolveSkipTargetId()) || String(bvid)
            : String(bvid)
        const env: SkipManagerEnv = {
            storage: storageService,
            // 注入的 fetch 必须带超时：裸 fetch 挂起时 Promise 永不落定（2026-10-23 审查发现）
            fetchImpl: withFetchTimeout(fetch, 15000),
            apiUrl: SKIP_CACHE_API,
            uidProvider: getCurrentUid,
            biliApis: biliApis as unknown as SkipManagerEnv['biliApis'],
            log: {
                info: (...args) => logger.info(...args),
                debug: (...args) => logger.debug(...args),
                error: (...args) => logger.error(...args)
            },
            recognize: (async id => this.recognizeSkipSegments(id)) as SkipManagerEnv['recognize'],
            lockCache: async (id, entry, locked) => this.setCacheLocked(id, entry, locked),
            season: async id => (await biliApis.getVideoInformation('bangumi', id)) as { episodes?: SkipEpisode[] } | null,
            // 提交成功后复位识别状态并预识别（与旧命令式提交行为一致；番剧视图不调用）
            afterCommit: async () => {
                this.advertisementIdentified = false
                await this.identifyAdvertisementTimestamps().catch(() => {})
            }
        }
        const dialog = openAdjustmentDialog({
            key: 'skip-manager',
            title: '跳过片段管理',
            titleTag: '测试',
            width: 500,
            className: 'skip-manager-dialog',
            content: (bodyEl: HTMLElement) => {
                const holder = document.createElement('div')
                bodyEl.appendChild(holder)
                const loading = document.createElement('div')
                loading.className = 'loading'
                loading.textContent = '正在加载管理面板...'
                holder.appendChild(loading)
                let app: { mount: (el: Element) => void; unmount: () => void } | null = null
                let disposed = false
                // P0-1：Vue 运行时与面板组件在「用户真正打开管理弹窗」时才加载；
                // 静态 import 会把 Vue 拖进视频模块的关键路径（未打开也会初始化）。
                // 说明：桥模块 lazy-panels.js 同时导出面板组件与**同源**的 createApp ——
                // 产物按 chunk 分别压缩，import('vue') 与 SFC 依赖的 runtime-core 是两个运行时实例，
                // 混用会导致面板响应式/事件不生效（面板不刷新、change 不触发）。
                perfStart('skip:manager:open')
                import('./skip-manager/lazy-panels').then(panels => {
                    if (disposed) return
                    const Panel = isBangumi ? panels.BangumiSkipManager : panels.SkipManagerMainPanel
                    if (!Panel || typeof panels.createApp !== 'function') {
                        logger.error('跳过片段管理丨面板组件解析失败（模块导出异常）')
                        loading.textContent = '面板加载失败，请刷新页面后重试'
                        return
                    }
                    loading.remove()
                    app = panels.createApp(Panel, { bvid: targetId, env })
                    app.mount(holder)
                    perfEnd('skip:manager:open')
                }).catch(error => {
                    logger.error('跳过片段管理丨面板加载失败', error)
                    loading.textContent = '面板加载失败，请刷新页面后重试'
                })
                return () => {
                    disposed = true
                    app?.unmount()
                    holder.remove()
                }
            }
        })
        return dialog
    },
    /**
     * 解析本次要处理的视频/分集 id
     * - 普通视频：BV 号
     * - 番剧 ep 链接：ep 数字
     * - 番剧 ss（季）链接：优先用 getCurrentVideoID 从页面状态/DOM 解析当前分集；
     *   解析不到时回退 season API 取「当前播放集（ep.now）」或首集 ——
     *   否则整类 ss 页面会既不自动跳过、也不写/读缓存（历史行为）。
     * @returns {Promise<string|null>}
     */
    async resolveSkipTargetId (this: AdSkipContext): Promise<string | null> {
        const id = biliApis.getCurrentVideoID(window.location.href)
        if (!id || id === 'error') return null
        if (typeof id !== 'string' || !id.startsWith('ss')) return id
        try {
            const seasonInfo = await biliApis.getVideoInformation('bangumi', id) as { episodes?: SkipEpisode[] } | null | undefined
            const episodes: SkipEpisode[] = Array.isArray(seasonInfo?.episodes) ? seasonInfo.episodes : []
            const current = episodes.find(ep => ep && (ep.now === true || ep.now === 1)) || episodes[0]
            const epId = current && (current.ep_id !== null && current.ep_id !== undefined ? current.ep_id : current.id)
            if (epId) {
                logger.info('跳过片段丨ss 链接已解析为当前分集 ep' + epId)
                return String(epId)
            }
            logger.info('跳过片段丨ss 链接未解析到分集，跳过自动处理')
        } catch (error) {
            logger.debug('跳过片段丨ss 链接解析当前分集失败', error)
        }
        return null
    },
    // 番剧页专用：仅从缓存加载跳过片段（片头片尾等），不执行AI识别
    async loadCachedSkipSegments (this: AdSkipContext): Promise<SkipSegment[] | undefined> {
        if (!this.userConfigs.auto_skip) return
        // 30 秒内已应用过同一批缓存就不重复绑定（定时器在 _markSkipCacheApplied 里复位）
        if (this._skipCacheApplied) return
        // ss 链接也会尝试解析出当前分集（解析失败才放弃，见 resolveSkipTargetId）
        const bvid = await this.resolveSkipTargetId()
        if (!bvid) return
        // 先查本地缓存
        try {
            const cached = await storageService.adCacheGet(bvid) as SkipCacheEntry | null
            // 过期的 AI 负缓存不再当作「确认无广告」使用
            const cachedSegments = isAdCacheExpired(cached) ? [] : sanitizeSegments(cached?.segments ?? [])
            if (cachedSegments.length > 0) {
                logger.info('跳过片段丨命中本地缓存，共', cachedSegments.length, '个片段')
                this._markSkipCacheApplied()
                this.autoSkipAdvertisementSegments(cachedSegments)
                return cachedSegments
            }
        } catch (error) {
            logger.debug('跳过片段丨本地缓存读取失败', error)
        }
        // 再查远程缓存
        try {
            const resp = await httpGet(`${SKIP_CACHE_API}?bvid=${bvid}`, { timeout: 10000 })
            const result = resp.data as { ok?: boolean; data?: { segments?: unknown }} | null
            if (result?.ok && result.data && !isAdCacheExpired(result.data)) {
                // 远程共享缓存内容不可信，读回必须过校验（2026-10-23 审查发现）
                const segments = sanitizeSegments(result.data.segments || [])
                if (segments.length > 0) {
                    logger.info('跳过片段丨命中远程缓存，共', segments.length, '个片段')
                    try { await storageService.adCacheSet(bvid, result.data) } catch { /* 忽略异常 */ }
                    this._markSkipCacheApplied()
                    this.autoSkipAdvertisementSegments(segments)
                    return segments
                }
            }
        } catch (error) {
            logger.debug('跳过片段丨远程缓存查询失败', error)
        }
        logger.debug('跳过片段丨未找到缓存数据')
    },
    // 标记「缓存片段已应用」：30 秒后自动复位，供本页新增片段后再次应用；SPA 切集时由 video.module 显式复位
    _markSkipCacheApplied (this: AdSkipContext): void {
        this._skipCacheApplied = true
        // 同上：先清旧定时器，避免旧定时器把新一轮的标志提前复位
        if (this._skipCacheAppliedTimer) clearTimeout(this._skipCacheAppliedTimer)
        this._skipCacheAppliedTimer = setTimeout(() => {
            this._skipCacheApplied = false
            this._skipCacheAppliedTimer = null
        }, 30000)
    },
    async recognizeSkipSegments (this: AdSkipContext, bvid: string): Promise<RecognizeResult> {
        const result: RecognizeResult = { segments: [], error: null, bvid }
        const videoInfo = await biliApis.getVideoInformation(String(this.userConfigs.page_type), bvid) as
            { cid?: string | number } | null | undefined
        if (!videoInfo) {
            result.error = '无法获取视频信息'
            return result
        }
        const cid = videoInfo.cid
        if (!cid) {
            result.error = '无法获取视频信息'
            return result
        }
        const subtitles = await biliApis.getVideoSubtitles(bvid, cid)
        if (!subtitles || subtitles.length === 0) {
            result.error = '视频无字幕，无法识别'
            return result
        }
        const chineseSubtitle = subtitles.find(s => isChineseAiSubtitle(s))
        if (!chineseSubtitle) {
            result.error = '视频无中文字幕，无法识别'
            return result
        }
        const subtitleContent = await biliApis.getSubtitleContent(chineseSubtitle.subtitle_url as string)
        if (!subtitleContent || subtitleContent.length === 0) {
            result.error = '字幕内容为空，无法识别'
            return result
        }
        const formattedSubtitles = subtitleContent.map(item => ({
            start: item.from,
            end: item.to,
            text: item.content
        }))
        const subtitlesJsonString = JSON.stringify(formattedSubtitles)
        try {
            await initializeAIService()
            perfStart('skip:identify')
            try {
                const timestamps = await aiService!.identifyAdvertisementSegments(subtitlesJsonString)
                // 结果归一后再交给管理面板（与缓存/上传链路保持一致）
                result.segments = sanitizeSegments(timestamps || [])
            } finally {
                perfEnd('skip:identify')
            }
        } catch (error) {
            logger.error('跳过片段管理丨AI服务初始化失败:', error)
            result.error = 'AI服务不可用，请检查配置'
        }
        return result
    },
    // 锁定/解锁片段缓存（仅上传者本人操作）：locked=1 后他人无法修改，上传者解锁后可继续编辑
    async setCacheLocked (this: AdSkipContext, bvid: string, cacheEntry: SkipCacheEntry | null, locked: boolean): Promise<SkipCacheEntry | null> {
        if (!cacheEntry) return null
        const entry: SkipCacheEntry = { ...cacheEntry, locked: locked ? 1 : 0 }
        try {
            await storageService.adCacheSet(bvid, entry)
        } catch (error) {
            logger.error('跳过片段管理丨缓存锁定状态本地保存失败', error)
            return null
        }
        try {
            await httpPost(SKIP_CACHE_API, entry, { timeout: 15000 })
            logger.info('跳过片段管理丨缓存已' + (locked ? '锁定' : '解锁'))
        } catch (error) {
            logger.debug('跳过片段管理丨缓存锁定状态远程同步失败', error)
        }
        return entry
    }
}
