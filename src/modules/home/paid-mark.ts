import { LoggerService } from '@/services/logger.service'
import { biliApis } from '@/shared/bili-apis'
import { elementSelectors } from '@/shared/element-selectors'
import { escapeHtml } from '@/utils/common'
import { chunk } from '@/utils/lodash-lite'
import { retryQueue } from '@/utils/retry-queue'
import { captureRecommendCards, MAX_RECOMMEND_CARDS } from './history-capture'
const logger = new LoggerService('HomeModule')
/** 付费标题前缀：重复标记时先剥掉，避免「付费视频 丨 付费视频 丨 标题」层层套娃 */
const PAID_PREFIX = '🟡付费视频 丨 '
/** 判断 x/web-interface/view 返回值是否标记付费；biliApis 没有 checkVideoPaid 接口，旧的强制调用必然抛错 */
const isPaidVideo = (info: unknown): boolean => {
    if (!info || typeof info !== 'object') return false
    const rights = (info as { rights?: Record<string, unknown> }).rights
    if (!rights || typeof rights !== 'object') return false
    return Boolean(rights.ugc_pay) || Boolean(rights.arc_pay) || Boolean(rights.pay)
}
/**
 * 已标记过的视频（按 bvid）：B 站会整块重建卡片节点，挂在 card.dataset 上的标记随之丢失，
 * 重跑一次就等于又发一轮接口请求。这里按视频身份记忆，节点重建也能跳过。
 * 上限 200 条：只需覆盖当前页可见的卡片，换卡后旧条目自然淘汰。
 */
const markedVideoIds = new Set<string>()
const markVideoId = (id: string): void => {
    if (markedVideoIds.has(id)) return
    if (markedVideoIds.size >= 200) markedVideoIds.clear()
    markedVideoIds.add(id)
}
export const homePaidMarkFeatures = {
    async markRecommendVideoPaidStatus (): Promise<void> {
        const allCards = elementSelectors.queryAll('indexRecommendCards')
        const adCardSelector = elementSelectors.CSS('indexRecommendAdCard') as string
        const cardLinkSelector = elementSelectors.CSS('indexRecommendCardLink') as string
        const cardTitleSelector = elementSelectors.CSS('indexRecommendCardTitle') as string
        const cards = [...allCards]
            .filter(card => !adCardSelector || !(card.matches?.(adCardSelector) || card.querySelector(adCardSelector)))
            .slice(0, MAX_RECOMMEND_CARDS)
        // 冷启动时卡片可能尚未渲染：旧实现会因 cards 为空而整段静默跳过（首次打开不标记付费）
        if (!cards.length) {
            logger.warn('首页付费标记｜未找到推荐卡片，已加入重试队列（3 分钟内持续重试）')
            retryQueue.register('homePaidMark', () => {
                if (!captureRecommendCards().length) throw new Error('推荐卡片仍未就绪')
                return this.markRecommendVideoPaidStatus()
            })
            return
        }
        // 分批并发查询，避免串行请求拖慢整批标记
        for (const batch of chunk(cards, 4)) {
            await Promise.allSettled(batch.map(async video => {
                const url = (video.querySelector(cardLinkSelector) as HTMLAnchorElement | null)?.href
                const titleEl = video.querySelector(cardTitleSelector) as HTMLElement | null
                const rawTitle = titleEl?.title || ''
                if (!location.host.includes('bilibili.com') || !url || url.includes('cm.bilibili.com') || !rawTitle) return
                const videoId = biliApis.getCurrentVideoID(url)
                // 节点可能被重建：先按视频身份判幂等，再用 title 前缀兜住单个节点的重复标记
                if (!videoId || markedVideoIds.has(videoId)) return
                const title = rawTitle.startsWith(PAID_PREFIX) ? rawTitle.slice(PAID_PREFIX.length) : rawTitle
                try {
                    const videoInfo = await biliApis.getVideoInformation('video', videoId)
                    markVideoId(videoId)
                    if (isPaidVideo(videoInfo) && titleEl) {
                        titleEl.title = PAID_PREFIX + title
                        titleEl.innerHTML = `<span style="color:var(--adj-pink);font-weight:700;font-size:12px;border:1px solid;padding:2px 3px;border-radius:4px">付费视频</span> ${escapeHtml(title)}`
                    }
                } catch { /* 忽略视频信息/付费状态获取失败，下次换卡仍可重试 */ }
            }))
        }
        logger.info('首页视频付费标记｜已完成')
    }
}
