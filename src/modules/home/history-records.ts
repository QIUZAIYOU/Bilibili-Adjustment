/**
 * 首页推荐历史的记录整理（纯函数；B 站 URL 结构判据一律取 regexps 注册表 → 可热更、便于单测）
 */
import { regexps } from '@/shared/regexps'
/** 同一视频的规范身份（去重用）：同一视频在任何链接形态/批次下必须得到同一个值 */
export const historyIdentity = (record: Record<string, unknown>): string => {
    const rawKey = record._key === undefined || record._key === null ? '' : String(record._key)
    // 存储 key 形如 `${bvid || aid || url}::${sessionTimestamp}`：前缀就是 API 返回的 bvid/aid，
    // 比解析 URL 更可靠（同一视频在不同批次可能一个走 bvid 链接、一个走 av 链接）
    const keyId = rawKey.split('::')[0]
    if (regexps.common.bvid.test(keyId)) return `video:${keyId.toLowerCase()}`
    if (regexps.common.aid.test(keyId)) return `aid:${keyId}`
    const url = typeof record.url === 'string' ? record.url : ''
    const bvid = url.match(regexps.common.bvidInUrl)?.[1] || url.match(regexps.common.bvidInQuery)?.[1]
    if (bvid) return `video:${bvid.toLowerCase()}`
    const aid = url.match(regexps.common.aidInUrl)?.[1]
    if (aid) return `aid:${aid}`
    // 番剧：ep（单集）/ss（季）分别归一，忽略 ?ep= 之类的定位参数
    const episode = url.match(regexps.common.bangumiEpisodeInUrl)?.[1]
    if (episode) return `bangumi:${episode.toLowerCase()}`
    // 无视频 id：去掉查询串/哈希/尾斜杠后比较（tracking 参数不同不算不同页面）
    const stripped = url.split(/[?#]/)[0].replace(/\/+$/, '')
    if (stripped) return `url:${stripped}`
    return `key:${keyId}`
}
/**
 * 归一化 + 排序：批次时间倒序（最新批次在最前）→ 批次内按页面顺序升序
 * @param {Array<{key: string, value: object}>} rawList storageService.getAllRaw('index') 的结果
 * @returns {Array<object>} 每项带 _key/_order/_sessionTimestamp
 */
const normalizeHistoryRecords = (rawList: unknown): Array<Record<string, unknown>> => {
    const list = Array.isArray(rawList) ? rawList : []
    return list
        .map((raw): Record<string, unknown> => {
            const item = raw as { key?: string; value?: Record<string, unknown> }
            const value = item.value ?? {}
            return {
                ...value,
                _key: item.key,
                _order: (value.order as number | undefined) ?? 0,
                _sessionTimestamp: (value.sessionTimestamp as number | undefined) ?? 0
            }
        })
        .sort((a, b) => ((b._sessionTimestamp as number) - (a._sessionTimestamp as number)) || ((a._order as number) - (b._order as number)))
}
/**
 * 排序首页推荐历史记录：**按批次分组，批内严格保持记录时的页面顺序**。
 *
 * 为什么不再跨批去重：旧实现按视频身份全局去重、只留最新那条，可 B 站换一换只换掉一部分
 * 卡片，重叠视频会被「吸」到新批次那一段、旧批次只剩独有视频散落到列表下方。用户按页面顺序
 * 找刚看过的视频时，同一批的视频被拆得到处都是，误以为没被记录。
 *
 * 现在的规则：
 * 1. 批次之间按 sessionTimestamp 倒序（最新一批在最前）；
 * 2. 同一批次内按 order 升序（就是当时页面上的排列顺序），整批连续不被打断；
 * 3. 只过滤「整批与上一批完全相同」的重复写入（点击瞬间+观察器可能记到同一批两次），
 *    但**不跨批删除单个视频**，保证每批都是记录那一刻的完整快照。
 *
 * @param {Array<{key: string, value: object}>} rawList storageService.getAllRaw('index') 的结果
 * @returns {Array<object>} 分组排序后的记录（每项带 _key/_order/_sessionTimestamp）
 */
export const sortAndDedupeHistoryRecords = (rawList: unknown): Array<Record<string, unknown>> => {
    const normalized = normalizeHistoryRecords(rawList)
    const batches = new Map<number, Array<Record<string, unknown>>>()
    for (const item of normalized) {
        const ts = item._sessionTimestamp as number
        const batch = batches.get(ts)
        if (batch) batch.push(item)
        else batches.set(ts, [item])
    }
    const result: Array<Record<string, unknown>> = []
    let previousSignature = ''
    for (const ts of [...batches.keys()].sort((a, b) => b - a)) {
        // 批内按页面顺序，且同批同视频只留一条（同一次采集的重复 key）
        const seenInBatch = new Set<string>()
        const batch = batches.get(ts)!
            .slice()
            .sort((a, b) => (a._order as number) - (b._order as number))
            .filter(item => {
                const identity = historyIdentity(item)
                if (seenInBatch.has(identity)) return false
                seenInBatch.add(identity)
                return true
            })
        // 重复写入的判据是「存储 key 集合相同」，不是视频身份相同：
        // 换一换只重排时相邻两批可能含同样的视频，但 key 带各自批次的 sessionTimestamp，不会相同。
        const signature = batch.map(item => String(item._key)).sort().join('|')
        if (signature === previousSignature) continue
        previousSignature = signature
        result.push(...batch)
    }
    return result
}
/** 待清理的重复记录（同一视频只保留最新一条，其余为待删项） */
export interface DuplicateHistoryRecord {
    /** IndexedDB 主键（删除用） */
    key: string
    /** 视频身份（historyIdentity 的结果） */
    identity: string
    title: string
    url: string
    /** 保留项的键与批次时间（用于日志里说明「为什么这两条算同一个视频」） */
    keptKey: string
    keptSessionTimestamp: number
}
/**
 * 找出库中「同一视频的旧记录」，交给调用方删除（纯函数，不碰 IndexedDB）
 * 保留规则与 sortAndDedupeHistoryRecords 完全一致：批次时间最新、同批次内页面顺序靠前的那条。
 * @param {Array<{key: string, value: object}>} rawList storageService.getAllRaw('index') 的结果
 * @returns {Array<DuplicateHistoryRecord>} 待删除记录（无 key 的记录无法删除，会被忽略）
 */
export const findDuplicateHistoryRecords = (rawList: unknown): DuplicateHistoryRecord[] => {
    const kept = new Map<string, Record<string, unknown>>()
    const duplicates: DuplicateHistoryRecord[] = []
    for (const item of normalizeHistoryRecords(rawList)) {
        const identity = historyIdentity(item)
        const first = kept.get(identity)
        if (!first) {
            kept.set(identity, item)
            continue
        }
        const key = item._key === undefined || item._key === null ? '' : String(item._key)
        if (!key) continue
        duplicates.push({
            key,
            identity,
            title: typeof item.title === 'string' ? item.title : '',
            url: typeof item.url === 'string' ? item.url : '',
            keptKey: first._key === undefined || first._key === null ? '' : String(first._key),
            keptSessionTimestamp: (first._sessionTimestamp as number | undefined) ?? 0
        })
    }
    return duplicates
}
