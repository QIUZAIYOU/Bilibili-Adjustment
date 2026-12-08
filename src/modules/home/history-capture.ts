/**
 * 首页推荐卡片的「快照式采集」。
 *
 * 为什么单独抽一层：旧实现直接在 click 回调里同步 `queryAll` 并写库，而 B 站自己的
 * 「换一换」handler 是异步 patch DOM 的 —— 脚本读到的是**刚被替换掉的旧批次**。
 * 把「读 DOM」变成可传递的纯数据快照后，旧批次与新批次都能各自绑定自己的采集时刻，
 * 不再受后续 DOM 变化或前一次记录何时结束的影响。
 */
import { elementSelectors } from '@/shared/element-selectors'
import { historyIdentity } from './history-records'
/** 首页一次推荐最多记前 11 张非广告卡片（旧选择器用 nth-child(-n+11)，广告占位会少记） */
export const MAX_RECOMMEND_CARDS = 11
/** 一张推荐卡片在写入存储前需要的最小信息（不持有 DOM 引用） */
export interface RecommendCardSnapshot {
    url: string
    title: string
    order: number
}
/**
 * 采集当前推荐卡片。广告卡、无链接/无标题的卡与站外推广链接都跳过；
 * 顺序按页面顺序重排，不再受广告占位影响。
 */
export const captureRecommendCards = (): RecommendCardSnapshot[] => {
    const adCardSelector = elementSelectors.CSS('indexRecommendAdCard') as string
    const cardLinkSelector = elementSelectors.CSS('indexRecommendCardLink') as string
    const cardTitleSelector = elementSelectors.CSS('indexRecommendCardTitle') as string
    const snapshots: RecommendCardSnapshot[] = []
    for (const card of elementSelectors.queryAll('indexRecommendCards')) {
        // 广告标记可能落在卡片自身（部分改版）或内部节点（旧结构），两处都要挡掉
        if (adCardSelector && (card.matches?.(adCardSelector) || card.querySelector(adCardSelector))) continue
        const url = (card.querySelector(cardLinkSelector) as HTMLAnchorElement | null)?.href || ''
        const title = (card.querySelector(cardTitleSelector) as HTMLElement | null)?.title || ''
        if (!url || !title || url.includes('cm.bilibili.com')) continue
        snapshots.push({ url, title, order: snapshots.length })
        if (snapshots.length >= MAX_RECOMMEND_CARDS) break
    }
    return snapshots
}
/** 快照的视频身份集合（与展示/去重同源，链接形态差异不会影响比对） */
export const cardIdentitySet = (cards: RecommendCardSnapshot[]): Set<string> =>
    new Set(cards.map(card => historyIdentity({ url: card.url })))
/**
 * 有序身份签名：保留页面顺序，顺序变化也算新批次。
 * B 站「换一换」经常复用同一批视频、只调整展示顺序；只看集合会把这种变化误判成「没换」，
 * 于是新顺序永远不入库，历史里的排列和用户眼前看到的不一致。
 */
export const cardOrderSignature = (cards: RecommendCardSnapshot[]): string =>
    JSON.stringify(cards.map(card => historyIdentity({ url: card.url })))
/** 两批卡片是否是同一批（集合相等；空集合不算有效变化） */
export const isSameCardSet = (before: Set<string>, after: Set<string>): boolean => {
    if (after.size === 0) return true
    if (before.size !== after.size) return false
    for (const id of before) if (!after.has(id)) return false
    return true
}
/**
 * 批次 ID：毫秒时间戳 + 单调计数，避免同一毫秒内两次批次写进同一个 key。
 *
 * 它同时是记录的 `sessionTimestamp`（排序依据）和存储 key 的后缀，所以必须单调递增；
 * 但补偿出来的值可能比墙上时间快几百毫秒，不要把它当「记录时刻」给别处做时间差计算。
 */
let lastBatchId = 0
export const nextBatchId = (): number => {
    lastBatchId = Math.max(Date.now(), lastBatchId + 1)
    return lastBatchId
}
/** 批次 ID 对应的真实时刻：与 sessionTimestamp 同名会让人误以为后者是墙上时间 */
export const batchWallClock = (batchId: number, now = Date.now()): number => Math.min(batchId, now)
/**
 * 判断一条 `index` 库的原始记录是否属于首页推荐历史。
 * 该库同时存着 UP 黑名单的旧版迁移键（`blocked-up:<uid>`），清空历史时必须按值筛选，
 * 不能用 `clear('index')` 把别人的数据一起删掉。
 */
export const isHomeHistoryRecord = (item: { key?: unknown, value?: unknown }): boolean => {
    const value = item.value
    if (!value || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    return typeof record.title === 'string' &&
        (typeof record.sessionTimestamp === 'number' || typeof record.order === 'number')
}
