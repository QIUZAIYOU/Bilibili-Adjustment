import { LoggerService } from '@/services/logger.service'
import { registerSelector, getSelector, hasSelector } from './selector-registry'
import { registerHotConfigTarget } from './hot-config-registry'
import { MAX_OVERRIDE_VALUE_LENGTH } from './hot-config'
import { isBangumiPage, isVideoPage } from '@/utils/page-type'
const logger = new LoggerService('ElementSelectors')
// ========== 选择器定义 ==========
const CSS_MAP: Record<string, string> = {
    // 通用
    app: '#app',
    header: '#biliMainHeader',
    // 吸顶头部：B 站改版后真正吸顶的是头部条 `.bili-header__bar`（position: fixed，始终存在，高 64px）。
    // 旧的 `.bili-header .mini-header` 已失效；`.bili-header.bili-header--mini` 只是加在容器上的态类，
    // 且它 position 为 relative（会随页面滚走），自动定位要的"固定头部高度"应取这里。
    headerMini: '#biliMainHeader .bili-header .bili-header__bar',
    // 播放器
    player: '#bilibili-player',
    playerWrap: '#playerWrap',
    playerContainer: '#bilibili-player .bpx-player-container',
    playerProgress: '.bpx-player-progress-area .bpx-player-progress',
    playerControllerBottomRight: '.bpx-player-control-bottom-right',
    playerTooltipArea: '.bpx-player-tooltip-area',
    playerDanmuSetting: '.bpx-player-dm-setting',
    volumeButton: '.bpx-player-ctrl-volume-icon',
    mutedButton: '.bpx-player-ctrl-muted-icon',
    // 首页视频预览用的「视频播放页」：预览靠 B 站自己的「网页全屏」把播放器铺满 iframe，
    // 于是控制条/音量/单击暂停全用播放页原生那一套（这些元素在**预览 iframe 自己的文档**里查询，
    // 故不进 PAGE_TYPE_EXCLUSIVE）
    playerWebFullscreenButton: '.bpx-player-ctrl-web',
    // UP 主空间页（space.bilibili.com，UP 主空间弹窗内嵌）：弹窗里隐藏站点头部、并把内容区顶上去
    biliMainHeader: '#biliMainHeader',
    spaceApp: '#app',
    // 右键菜单
    playerContextMenu: '.bpx-player-contextmenu',
    // 视频
    video: '#bilibili-player video',
    /** 视频画面承载层：旋转挂在这一层而不是 <video> 上（覆盖 canvas 渲染路径，且替换 video 元素不影响） */
    playerVideoWrap: '#bilibili-player .bpx-player-video-wrap',
    videoTitle: '#viewbox_report h1',
    playerTitle: '#player-title',
    videoFloatNav: '.fixed-sidenav-storage',
    // 评论区
    videoComment: '#commentapp',
    videoReplyPubDate: '#pubdate',
    videoTime: 'a[data-type="seek"]',
    // 视频简介
    videoDescription: '#v_desc',
    videoDescriptionInfo: '#v_desc .basic-desc-info',
    videoDescriptionText: '#v_desc .desc-info-text',
    adjustmentCommentDescription: '#adjustment-comment-description',
    // 推荐/选集
    videoEpisodeListMultiMenuItem: '.bpx-player-ctrl-eplist-multi-menu-item',
    // 番剧
    bangumiApp: '#__next',
    bangumiFloatNav: '#__next div[class*="navTools_floatNavExp"] div[class*="navTools_navMenu"]',
    // 播放器控制
    qualitySwitchButtons: '.bpx-player-ctrl-quality-menu-item',
    playerModeWideEnterButton: '.bpx-player-ctrl-wide-enter',
    playerModeWideLeaveButton: '.bpx-player-ctrl-wide-leave',
    playerModeWebEnterButton: '.bpx-player-ctrl-web-enter',
    playerModeWebLeaveButton: '.bpx-player-ctrl-web-leave',
    highResButton: '.bpx-player-ctrl-flac',
    // 弹幕/字幕
    switchSubtitleButton: '[aria-label="字幕"]',
    playerSubtitleCtrl: '.bpx-player-ctrl-subtitle',
    subtitleLanguageChineseAI: '[data-lan="ai-zh"]',
    // 迷你播放器
    miniPlayer: '#mirror-vdcon .mini-player-window.fixed-sidenav-storage-item',
    miniPlayerOpen: '.mini-player-window[title="点击打开迷你播放器"]',
    miniPlayerClose: '.mini-player-window[title="点击关闭迷你播放器"]',
    // 首页
    indexRecommendVideoRollButtonWrapper: '.recommended-container_floor-aside .feed-roll-btn',
    indexRecommendVideoHistoryPopoverTitle: '#indexRecommendVideoHistoryPopoverTitle',
    indexRecommendVideoRollButton: '.recommended-container_floor-aside .feed-roll-btn button.roll-btn',
    indexRecommendVideoHistoryOpenButton: '#indexRecommendVideoHistoryOpenButton',
    indexRecommendVideoHistoryPopover: '#indexRecommendVideoHistoryPopover',
    indexRecommendVideoHistoryCategory: '#indexRecommendVideoHistoryCategory',
    indexRecommendVideoHistoryList: '#indexRecommendVideoHistoryList',
    indexRecommendVideoHistorySearchInput: '#indexRecommendVideoHistorySearchInput',
    clearRecommendVideoHistoryButton: '#clearRecommendVideoHistoryButton',
    // 动态页
    dynamicListItem: '.bili-dyn-list__item',
    // B 站动态改版后侧栏可能包在首页会员区内：兼容两种结构
    dynamicSidebar: '.bili-dyn-home--member .bili-dyn-sidebar, .bili-dyn-sidebar',
    dynamicCommentLoadButton: '[data-type="comment"]:not(.active)',
    DynamicSettingsPopover: '#DynamicSettingsPopover',
    // 设置弹窗
    VideoSettingsPopover: '#VideoSettingsPopover',
    AutoEnableSubtitleSwitchInput: '#AutoEnableSubtitle',
    AutoEnableSubtitleTooltipTitle: '#autoEnableSubtitleTip .bpx-player-tooltip-title',
    AutoSubtitle: '#AutoSubtitle',
    AiApikey: '#AiApikey',
    ExportUserConfigs: '#ExportUserConfigs',
    ImportUserConfigsFileInput: '#ImportUserConfigsFileInput',
    ImportUserConfigs: '#ImportUserConfigs',
    // 样式标签
    BilibiliAdjustmentStyle: '#BilibiliAdjustmentStyle',
    VideoPageAdjustmentStyle: '#VideoPageAdjustmentStyle',
    UnlockEpisodeSelectorStyle: '#UnlockEpisodeSelectorStyle',
    UnlockWebPlayerStyle: '#UnlockWebPlayerStyle',
    VideoSettingsStyle: '#VideoSettingsStyle',
    IndexAdjustmentStyle: '#IndexAdjustmentStyle',
    DynamicSettingStyle: '#DynamicSettingStyle',
    BodyOverflowHiddenStyle: '#BodyOverflowHiddenStyle',
    // ===== 以下为从各模块里迁出的硬编码 B 站页面特征（2026-09-24 热更审计）=====
    // 约定：模块里**不允许**再写死 B 站页面选择器，一律走注册表，B 站改版时改服务器上的
    // hot-config/selectors.js 即可生效，不必发版；本文件是这些选择器的唯一真源。
    // 首页推荐卡片（历史记录 / 付费标记）：容器、卡片内部结构与广告标记。
    // 不再用 nth-child(-n+11) 截断：广告占位会导致实际只取到 8～9 张视频；上限改由采集侧按「非广告卡」计数。
    indexRecommendCards: '.recommended-container_floor-aside .feed-card',
    indexRecommendContainer: '.recommended-container_floor-aside',
    indexRecommendAdCard: '[class*="-ad"]',
    indexRecommendCardLink: 'a',
    indexRecommendCardTitle: 'h3',
    // UP 主黑名单（全站）：卡片里的空间链接能拿到 UID；拿不到时退回昵称匹配
    videoCardUidLink: 'a[href*="space.bilibili.com/"]',
    videoCardAuthorAny: '.bili-video-card__info--author, .upname',
    // 空间页内容根：命中黑名单时整体隐藏，换成监狱门遮罩
    spaceAppContent: '#app',
    // 网格占位（2026-11-20 实测）：首屏是 .feed-card > .bili-feed-card > 卡片，
    // 无限流只有 .bili-feed-card；必须优先隐藏最外层 .feed-card，否则格子仍占位
    homeFeedNativeCardWrapper: '.feed-card',
    homeFeedNativeCardWrapperInner: '.bili-feed-card',
    // 播放器控制栏上下区域（点击播放器自动定位时用于排除控制栏）
    playerControlTop: '.bpx-player-ctrl-top',
    playerControlBottom: '.bpx-player-ctrl-bottom',
    // 播放器右键菜单里的画面旋转项
    playerContextMenuRotateItems: '[data-action^="rotate_"]',
    playerContextMenuRotateDivider: '.bpx-player-contextmenu-rotate-divider',
    // 迷你播放器：按标题模糊匹配的全部窗口（用于清理残留）
    miniPlayerWindows: '.mini-player-window[title*="迷你播放器"]',
    // 视频元素：番剧页播放器容器与普通页不同，取两者之一
    videoCompat: '#bilibili-player video, .bpx-player-video-wrap video',
    // 简介正文节点（在 videoDescriptionInfo 内部按相对选择器查询）
    videoDescriptionTextInner: '.desc-info-text',
    // 选集/上下集的点击入口（位置守卫用：选集列表、分P列表、合集、番剧选集、上下集按钮）
    episodeSwitchEntry: '.video-pod__item, .video-pod__list, .bpx-player-ctrl-eplist-multi-menu-item, .episode-item, .eplist_ep_list_item, .bpx-player-ctrl-next, .bpx-player-ctrl-prev, .list-box a[href*="?p="], a[href*="?p="]',
    // 播完后播放器上出现的「推荐视频」卡片（点它同样会切视频，B 站同样会先 scrollTo(0,0)，故同一套位置守卫）
    playerEndingRelatedLink: '.bpx-player-ending-related a.bpx-player-ending-related-item',
    // 番剧选集链接与折叠面板
    bangumiEpisodeLinks: 'a[href*="/bangumi/play/ep"]',
    bangumiEpisodeAccordionHeaderActive: '.episode-accordion-header.active',
    // 视频卡片（**跨页通用**：首页 / 动态 / 空间 / 热门…，2026-10-24 起不再绑首页）
    // 封面容器：预览按钮插在它里面。
    // ⚠️ 同一个类名在不同页型里指的不是同一个东西：
    //    - 首页：`.bili-video-card__image--wrap`（封面壳，含「稍后再看」与内联预览）
    //    - 空间页：`.bili-video-card__cover`（封面壳，是个 div）
    //    - 动态页：`.bili-dyn-card-video__cover`（封面壳）
    //    - 播放页相关推荐：`.b-img`（B 站通用封面盒；2026-10-24 实测：`.card-box > .pic-box > .pic >
    //      .framepreview-box > a.video-awesome-img > .b-img > img`）
    //    - 热门排行榜：`.rank-item .img`（封面壳，链接与图片是兄弟结构，只能取外层壳）
    //    故都列上，具体命中哪一个由调用点按「链接内 → 链接外」的顺序挑。
    videoCardCover: '.bili-video-card__image--wrap, .bili-dyn-card-video__cover, .bili-video-card__cover, .b-img, .rank-item .img',
    // 卡片容器：用于「兜底取封面」时确认这个链接确实在一张视频卡片里
    // （避免误伤非视频卡片的链接，比如 UP 主头像、话题入口）
    // ⚠️ 播放页右侧的「相关推荐」列表（`.card-box`）**要包含进来**：
    //    2026-10-24 用户反馈「视频页里的视频卡片没有预览按钮」—— 那些卡片的封面（`.b-img`）
    //    单独存在、且封面比首页小一号，但依然放得下按钮，属于正常视频卡片。
    videoCardContainer: '.bili-video-card, .bili-dyn-list__item, .bili-dyn-card-video, .video-card, .av-item, .card-box, .rank-item',
    // 视频链接：预览功能的入口（从 href 取 bvid）
    videoCardLink: 'a[href*="/video/"]',
    // 卡片标题：预览弹窗的标题（各页型标题节点类名不统一，都列上）
    // 播放页与热门页的标题节点都叫 `.title`，故用容器限定，避免误取页面里别的 `.title`
    videoCardTitle: '.bili-video-card__info--tit, .bili-dyn-card-video__title, .bili-video-card__title, .video-name, .card-box .title, .rank-item .title',
    // 卡片内联 hover 预览（打开弹窗时要暂停它，否则两个播放器一起响）
    videoCardInlineVideo: '.v-inline-player video, .bili-card-inline-player video',
    // 首页右下角悬浮按钮组（稍后再看/刷新/客服/顶部都在这里）：首页自己的脚本设置入口插进去
    homePaletteButtonWrap: '.palette-button-wrap'
}
// ========== Shadow DOM 选择器 ==========
export const shadowDomSelectors: Record<string, string> = {
    timeSeekElement: '[data-type="seek"]',
    commentRenderderContainer: '#feed',
    commentRenderder: 'bili-comment-renderer',
    commentReplyRenderder: 'bili-comment-reply-renderer',
    /** 评论正文容器（视频页与动态页评论区同款结构）：链接化时读取它再整体替换 innerHTML */
    commentContents: '#contents',
    commentTags: '#tags',
    /** 楼层容器（一个主评论 + 它的楼中楼都挂在它下面）：鱼塘扫描按它分组，避免漏掉楼中楼 */
    commentThreadRenderder: 'bili-comment-thread-renderer'
}
// ========== 页面类型专属选择器 ==========
// 用于 wait() 判断：如果选择器属于其他页面类型，直接跳过不等待
/** 页面类型（选择器页型门控用；比 common.ts 的 PageType 多一个 bangumi） */
type SelectorPageType = 'bangumi' | 'video' | 'home' | 'dynamic' | 'other'
const PAGE_TYPE_EXCLUSIVE: Record<Exclude<SelectorPageType, 'other'>, Set<string>> = {
    video: new Set([
        'videoTitle',
        'playerTitle',
        'videoFloatNav',
        'videoEpisodeListMultiMenuItem'
    ]),
    bangumi: new Set([
        'bangumiApp',
        'bangumiFloatNav',
        'bangumiEpisodeLinks',
        'bangumiEpisodeAccordionHeaderActive'
    ]),
    home: new Set([
        'indexRecommendVideoRollButtonWrapper',
        'indexRecommendVideoHistoryPopoverTitle',
        'indexRecommendVideoRollButton',
        'indexRecommendVideoHistoryOpenButton',
        'indexRecommendVideoHistoryPopover',
        'indexRecommendVideoHistoryCategory',
        'indexRecommendVideoHistoryList',
        'indexRecommendVideoHistorySearchInput',
        'clearRecommendVideoHistoryButton',
        'indexRecommendCards',
        'indexRecommendContainer',
        'indexRecommendAdCard',
        'indexRecommendCardLink',
        'indexRecommendCardTitle',
        'homeFeedNativeCardWrapper',
        'homeFeedNativeCardWrapperInner',
        'homePaletteButtonWrap'
    ]),
    dynamic: new Set([
        'dynamicListItem',
        'dynamicSidebar',
        'dynamicCommentLoadButton',
        'DynamicSettingsPopover'
    ])
}
// ========== 初始化：注册所有选择器 ==========
Object.entries(CSS_MAP).forEach(([name, selector]) => {
    try {
        registerSelector(name, selector)
    } catch (e) {
        logger.warn(`选择器注册失败: ${name}`, e instanceof Error ? e.message : String(e))
    }
})
/**
 * 覆盖已注册的选择器（供热更配置使用：远端修正某个选择器时不必让用户更新脚本）
 *
 * ⚠️ 必须同时写 registry 与 CSS_MAP：查询路径是 `CSS_MAP[key] || (hasSelector(key) ? getSelector(key) : null)`，
 * **CSS_MAP 优先**，所以只调 registerSelector 对 CSS_MAP 里的全部 key 完全无效（覆盖会被静默忽略）。
 * @param {string} name - 已存在的选择器名（调用方需自行做白名单校验）
 * @param {string} selector - 新的 CSS 选择器（语法非法时抛错且不写入）
 */
export const overrideSelector = (name: string, selector: string): void => {
    registerSelector(name, selector)
    CSS_MAP[name] = selector
}
// 注册热更目标（选择器覆盖表）：本模块自带 CSS_MAP，故在这里自注册，
// 服务端不 import 本模块（避免把懒加载的东西拖进首屏），内容先到就先存着、注册时补应用。
registerHotConfigTarget('selectors', {
    keys: () => Object.keys(CSS_MAP),
    apply: (name, value) => {
        if (typeof value !== 'string') return false
        const trimmed = value.trim()
        if (!trimmed || trimmed.length > MAX_OVERRIDE_VALUE_LENGTH) return false
        // 语法非法时 overrideSelector 会抛错 → 由注册表捕获并只丢弃这一条
        overrideSelector(name, trimmed)
        return true
    }
})
// ========== B 站状态类名（class 名，不是选择器） ==========
/**
 * B 站自己加在元素上的**状态类名**（不是选择器，没法用 CSS_MAP 存）
 *
 * 用途：`classList.contains('bpx-state-active')` 这类判断。写成字面量时，
 * B 站改类名就只能等发版，且 `npm run check:hot-content` 会判为「硬编码 B 站页面特征」而拦下。
 * 集中在这里后，改类名只需改这一处。
 *
 * ⚠️ 这类**暂不支持热更**（热更覆盖表只覆盖选择器）：类名变更频率远低于选择器，
 * 且集中登记后已经不会再散落在各模块里。
 */
export const SITE_CLASS_NAMES = {
    /** 控件「已激活」状态（字幕开关、高码率按钮等） */
    activeState: 'bpx-state-active',
    /** 播放器右键菜单「已激活」状态（点完旋转项后要让 B 站自己收起菜单） */
    playerMenuActive: 'bpx-player-active',
    /** 脚本注入右键菜单的分割线（借 B 站官方样式，官方 CSS 管外观） */
    contextMenuRotateDivider: 'bpx-player-contextmenu-rotate-divider'
} as const
// ========== 缓存系统 ==========
const elementCache = new Map<string, { element: Element; observer: MutationObserver }>()
const CACHE_MAX_SIZE = 50
// ========== 负缓存：已知不存在的元素短期内不再等待 ==========
const NEGATIVE_CACHE_TTL = 5000 // 5 秒
const negativeCache = new Map<string, number>() // key → expiry timestamp
const getNegativeCacheKey = (key: string, all: boolean): string => `${key}|${all}`
const setNegative = (key: string, all: boolean): void => {
    negativeCache.set(getNegativeCacheKey(key, all), Date.now() + NEGATIVE_CACHE_TTL)
}
const checkNegative = (key: string, all: boolean): boolean => {
    const k = getNegativeCacheKey(key, all)
    const expiry = negativeCache.get(k)
    if (expiry === undefined) return false
    if (Date.now() > expiry) {
        negativeCache.delete(k)
        return false
    }
    return true
}
/**
 * 清理最旧的缓存条目
 */
/**
 * 解析选择器名的生效 CSS 字符串（单一入口）
 *
 * 查询路径必须是 `CSS_MAP[key] || registry` —— **CSS_MAP 优先**：
 * 热更覆盖（overrideSelector）会同时改两处，但内置值只在 CSS_MAP 里，
 * 任何绕过这里自行读取的地方都会让覆盖静默失效（历史踩坑）。
 * 审查 W5：原先这段表达式在 syncQuery / asyncWait / CSS() / batch() 里重复 4 份。
 */
const resolveSelector = (key: string): string | null =>
    CSS_MAP[key] || (hasSelector(key) ? getSelector(key) : null)
const trimCache = (): void => {
    if (elementCache.size <= CACHE_MAX_SIZE) return
    const entriesToDelete = elementCache.size - CACHE_MAX_SIZE
    const keys = elementCache.keys()
    for (let i = 0; i < entriesToDelete; i++) {
        const key = keys.next().value
        if (key) {
            const entry = elementCache.get(key)
            entry?.observer?.disconnect()
            elementCache.delete(key)
        }
    }
}
/**
 * 内部：同步查询 DOM，带缓存
 * @param {string} key - 选择器名称
 * @param {boolean} all - 是否查询所有匹配元素
 * @returns {Element|Element[]|null}
 */
function syncQuery (key: string, all: true): Element[]
function syncQuery (key: string, all?: boolean): Element | null
function syncQuery (key: string, all = false): Element | Element[] | null {
    const selector = resolveSelector(key)
    if (!selector) {
        logger.error(`未注册的选择器: "${key}"`)
        return all ? [] : null
    }
    if (all) {
        return [...document.querySelectorAll(selector)]
    }
    // 检查缓存
    const cacheKey = `${selector}|false`
    if (elementCache.has(cacheKey)) {
        const cached = elementCache.get(cacheKey)
        if (cached?.element.isConnected && cached.element.matches?.(selector)) {
            return cached.element
        }
        cached?.observer.disconnect()
        elementCache.delete(cacheKey)
    }
    const element = document.querySelector(selector)
    if (!element) return null
    // 缓存结果
    trimCache()
    const observer = new MutationObserver(() => {
        observer.disconnect()
        elementCache.delete(cacheKey)
    })
    elementCache.set(cacheKey, { element, observer })
    if (element.parentElement) {
        observer.observe(element.parentElement, { childList: true })
    }
    return element
}
/**
 * 内部：异步等待元素出现（带 MutationObserver + 超时）
 * @param {string} key - 选择器名称
 * @param {number} timeout - 超时毫秒数
 * @param {boolean} all - 是否查询所有匹配元素
 * @returns {Promise<Element|Element[]|null>}
 */
function asyncWait (key: string, timeout: number, all: true): Promise<Element[]>
function asyncWait (key: string, timeout?: number, all?: boolean): Promise<Element | null>
function asyncWait (key: string, timeout = 3000, all = false): Promise<Element | Element[] | null> {
    const selector = resolveSelector(key)
    if (!selector) {
        logger.error(`未注册的选择器: "${key}"`)
        return Promise.resolve(all ? [] : null)
    }
    // 页面类型检查：如果选择器属于其他页面类型，直接跳过
    const currentPageType = getCurrentPageType()
    if (currentPageType) {
        for (const [pageType, exclusiveSet] of Object.entries(PAGE_TYPE_EXCLUSIVE)) {
            if (pageType !== currentPageType && exclusiveSet.has(key)) {
                logger.debug(`选择器 "${key}" 属于 ${pageType} 页，当前为 ${currentPageType} 页，跳过等待`)
                setNegative(key, all)
                return Promise.resolve(all ? [] : null)
            }
        }
    }
    // 负缓存检查
    if (checkNegative(key, all)) {
        return Promise.resolve(all ? [] : null)
    }
    // 先尝试同步查询（按 all 分支展开，保持原 querySelector / querySelectorAll 语义）
    if (all) {
        const found = [...document.querySelectorAll(selector)]
        if (found.length > 0) return Promise.resolve(found)
    } else {
        const found = document.querySelector(selector)
        if (found) {
            // 缓存单元素
            if (!elementCache.has(`${selector}|false`)) {
                trimCache()
                const observer = new MutationObserver(() => {
                    observer.disconnect()
                    elementCache.delete(`${selector}|false`)
                })
                elementCache.set(`${selector}|false`, { element: found, observer })
                if (found.parentElement) {
                    observer.observe(found.parentElement, { childList: true })
                }
            }
            return Promise.resolve(found)
        }
    }
    // 元素不存在，创建 MutationObserver 等待
    return new Promise<Element | Element[] | null>(resolve => {
        // 观察器回调做全文档查询，B 站页面每秒产生大量 DOM 变更 —— 不防抖的话每个变更批次
        // 都会跑一次全文档 querySelector（2026-10-23 审查发现，掉帧主因之一）。
        // 这里用 80ms 防抖合并批次：等待语义不受影响（元素出现后最多晚 80ms 命中）。
        let debounceTimer: ReturnType<typeof setTimeout> | null = null
        const check = (): void => {
            debounceTimer = null
            if (all) {
                const els = [...document.querySelectorAll(selector)]
                if (els.length > 0) {
                    observer.disconnect()
                    clearTimeout(timer)
                    resolve(els)
                }
            } else {
                const el = document.querySelector(selector)
                if (el) {
                    observer.disconnect()
                    clearTimeout(timer)
                    resolve(el)
                }
            }
        }
        const observer = new MutationObserver(() => {
            if (debounceTimer) clearTimeout(debounceTimer)
            debounceTimer = setTimeout(check, 80)
        })
        observer.observe(document, { childList: true, subtree: true })
        const timer = setTimeout(() => {
            observer.disconnect()
            if (debounceTimer) clearTimeout(debounceTimer)
            setNegative(key, all)
            resolve(all ? [] : null)
        }, timeout)
    })
}
// ========== 当前页面类型缓存 ==========
let _currentPageType: SelectorPageType | null = null
/**
 * 清空页型缓存
 * SPA 路由切换后必须调用：页型缓存一旦写入就永不过期，会把「首次访问时的页型」钉死，
 * 导致换页后选择器的页型门控仍按旧页型放行/拦截（例如在活动视频页按 home 页型取选择器）。
 * 同时清空负缓存：被「页型门控」跳过的选择器会写入 5 秒负缓存，换页后那批条目已失效，
 * 不清会让新页型下本该出现的选择器在 5 秒内一直被跳过。
 */
const resetPageType = (): void => {
    _currentPageType = null
    negativeCache.clear()
}
const getCurrentPageType = (): SelectorPageType => {
    if (_currentPageType !== null) return _currentPageType
    const path = location.pathname
    if (isBangumiPage(path)) _currentPageType = 'bangumi'
    // 普通视频页 + 活动视频页（/festival/ 等内嵌标准播放器的活动页）都按 video 页型处理，
    // 否则 video 独占选择器（标题/悬浮导航/上下集按钮…）会被当成别的页型直接跳过
    else if (isVideoPage(path)) _currentPageType = 'video'
    // 首页：B 站首页可能是 `/`、`/home`，也可能是 `/index.html`（Firefox 下用户从
    // 历史记录/index.html 进入很常见）；漏判会让 home 专属选择器被页型门控直接拦成 null，
    // 导致首页历史记录按钮插入失败（Target must be a valid DOM node）
    else if (path === '/' || path === '' || path.startsWith('/home') || path.endsWith('/index.html')) _currentPageType = 'home'
    else if (path.startsWith('/dynamic')) _currentPageType = 'dynamic'
    else _currentPageType = 'other'
    return _currentPageType
}
// ========== 对外暴露的 API ==========
/** elementSelectors 对外 API（key 为 CSS_MAP 中的选择器名） */
export interface ElementSelectorsApi {
    /** 同步查询：立即返回 DOM 中已存在的元素，不存在返回 null */
    get: (key: string) => Element | null
    /** 异步等待：等待元素出现在 DOM 中，超时返回 null */
    wait: (key: string, timeout?: number) => Promise<Element | null>
    /** 原始 CSS 选择器字符串（替代旧版 .value()） */
    CSS: (key: string) => string | null
    /** 批量查询多个选择器（一次 DOM 遍历） */
    batch: (keys: string[]) => Promise<Array<Element | null>>
    /** 遍历所有匹配元素（同步） */
    each: (key: string, callback: (element: Element) => void) => void
    /** 查询所有匹配元素（同步，不缓存） */
    queryAll: (key: string) => Element[]
    /** 原始 CSS 选择器映射表（用于需要完整列表的场景） */
    CSS_MAP: Record<string, string>
    /** 清空页型缓存（SPA 路由切换后调用，否则页型会被永久钉死在首次访问的页型上） */
    resetPageType: () => void
}
export const elementSelectors: ElementSelectorsApi = {
    /**
     * 同步查询：立即返回 DOM 中已存在的元素，不存在返回 null
     * 适用于大多数场景：元素应该已经在页面上
     * @param {string} key - 选择器名称
     * @returns {Element|null}
     */
    get (key) {
        return syncQuery(key, false)
    },
    /**
     * 异步等待：等待元素出现在 DOM 中，超时返回 null
     * 适用于元素在页面 JS 加载后才渲染的场景
     * @param {string} key - 选择器名称
     * @param {number} [timeout=3000] - 超时毫秒数（默认 3 秒）
     * @returns {Promise<Element|null>}
     */
    wait (key, timeout = 3000) {
        return asyncWait(key, timeout, false)
    },
    /**
     * 获取原始 CSS 选择器字符串（替代旧版 .value()）
     * @param {string} key - 选择器名称
     * @returns {string|null}
     */
    CSS (key) {
        return resolveSelector(key)
    },
    /**
     * 批量查询多个选择器（一次 DOM 遍历）
     * @param {string[]} keys - 选择器名称数组
     * @returns {Promise<(Element|null)[]>}
     */
    async batch (keys) {
        const selectorStrings = keys
            .map(k => resolveSelector(k))
            .filter((sel): sel is string => Boolean(sel))
        if (selectorStrings.length === 0) {
            logger.error('batch 查询失败: 所有选择器均未注册')
            return keys.map(() => null)
        }
        const combinedSelector = selectorStrings.join(', ')
        // 先同步查询
        let elements: Element[] = [...document.querySelectorAll(combinedSelector)]
        if (elements.length === 0) {
            // 异步等待（用最长的超时）；同样加 80ms 防抖，避免每个 DOM 变更批次都全文档查询
            elements = await new Promise<Element[]>(resolve => {
                let debounceTimer: ReturnType<typeof setTimeout> | null = null
                const observer = new MutationObserver(() => {
                    if (debounceTimer) clearTimeout(debounceTimer)
                    debounceTimer = setTimeout(() => {
                        debounceTimer = null
                        const els = [...document.querySelectorAll(combinedSelector)]
                        if (els.length > 0) {
                            observer.disconnect()
                            clearTimeout(timer)
                            resolve(els)
                        }
                    }, 80)
                })
                observer.observe(document, { childList: true, subtree: true })
                const timer = setTimeout(() => {
                    observer.disconnect()
                    if (debounceTimer) clearTimeout(debounceTimer)
                    resolve([])
                }, 3000)
            })
        }
        // 分发到各个选择器
        const resultMap = new Map<string, Element>()
        elements.forEach(el => {
            keys.forEach(k => {
                const sel = CSS_MAP[k] || (hasSelector(k) ? getSelector(k) : null)
                if (sel && el.matches(sel) && !resultMap.has(k)) {
                    resultMap.set(k, el)
                }
            })
        })
        return keys.map(k => resultMap.get(k) || null)
    },
    /**
     * 遍历所有匹配元素（同步）
     * @param {string} key - 选择器名称
     * @param {Function} callback - 对每个元素执行的回调
     */
    each (key, callback) {
        const elements = syncQuery(key, true)
        elements.forEach(callback)
    },
    /**
     * 查询所有匹配元素（同步，不缓存）
     * @param {string} key - 选择器名称
     * @returns {Element[]}
     */
    queryAll (key) {
        return syncQuery(key, true)
    },
    /**
     * 原始 CSS 选择器映射表（用于需要完整列表的场景）
     */
    CSS_MAP,
    /**
     * 清空页型缓存（SPA 路由切换后调用）
     */
    resetPageType
}
// ========== 页面卸载时清理 ==========
window.addEventListener('unload', () => {
    elementCache.forEach(entry => entry.observer.disconnect())
    elementCache.clear()
    negativeCache.clear()
})
