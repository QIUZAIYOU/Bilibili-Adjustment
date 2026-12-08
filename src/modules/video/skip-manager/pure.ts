/**
 * 跳过片段（Skip Manager）纯逻辑与常量。
 * 从 ad-skip.js 顶部抽取，供命令式逻辑与 Vue 组件/store 共用，避免双实现漂移。
 * 均为同步纯函数，可在 Node 环境单测。
 */
/** 单个跳过片段（summary 为识别结果或手动备注） */
export interface SkipSegment {
    start: number
    end: number
    summary?: string
}
/** 缓存的跳过片段条目（与 createCacheEntry 结构一致） */
export interface SkipCacheEntry {
    bvid?: string
    segments?: SkipSegment[]
    uploader_uid?: number | null
    verified_by?: Array<number | null>
    version?: number
    last_updated?: number
    /** 负缓存过期时间（毫秒时间戳）：AI 确认「无广告」的本地缓存只短期有效，避免误判长期钉死 */
    expires_at?: number
    /** 锁定标记：服务端与本地面板分别用 1/0 与布尔表达 */
    locked?: boolean | number
    [key: string]: unknown
}
/** AI 确认「无广告」的本地负缓存有效期：24 小时（远短于服务端 7 天） */
export const NO_AD_CACHE_TTL_MS = 24 * 60 * 60 * 1000
/** 判断广告缓存是否已过期（无 expires_at 的历史数据视为永不过期，保持向后兼容） */
export const isAdCacheExpired = (entry: unknown, now = Date.now()): boolean => {
    if (!entry || typeof entry !== 'object') return false
    const expiresAt = (entry as { expires_at?: unknown }).expires_at
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return false
    return now >= expiresAt
}
/** 远程共享缓存 API */
export const SKIP_CACHE_API = 'https://www.asifadeaway.com/UserScripts/bilibili/api/ad-cache.php'
/** 创建标准缓存数据结构 */
export const createCacheEntry = (bvid: string, segments?: SkipSegment[] | null, uid: number | null = null): SkipCacheEntry => ({
    bvid,
    segments: segments || [],
    uploader_uid: uid,
    verified_by: uid ? [uid] : [],
    version: 1,
    last_updated: Date.now(),
    locked: false
})
/** 获取当前用户 UID（从 B 站 cookie 解析） */
export const getCurrentUid = (): number | null => {
    try {
        const match = document.cookie.match(/DedeUserID=(\d+)/)
        return match ? parseInt(match[1]) : null
    } catch {
        return null
    }
}
/**
 * 校验新片段是否与已有片段冲突
 * @param {{start:number,end:number}} newSeg
 * @param {Array<{start:number,end:number}>} existingSegments
 * @returns {string|null} 冲突原因，无冲突返回 null
 */
export const validateSegment = (newSeg: SkipSegment, existingSegments: SkipSegment[]): string | null => {
    for (const seg of existingSegments) {
        if (newSeg.start === seg.start && newSeg.end === seg.end) {
            return '与已有片段完全重叠'
        }
        if (newSeg.start >= seg.start && newSeg.end <= seg.end) {
            return '已包含在已有片段 ' + formatTime(seg.start) + '-' + formatTime(seg.end) + ' 内'
        }
        if (newSeg.start <= seg.start && newSeg.end >= seg.end) {
            return '已包含已有片段 ' + formatTime(seg.start) + '-' + formatTime(seg.end)
        }
        if (newSeg.start > seg.start && newSeg.start < seg.end) {
            return '开始时间落在已有片段 ' + formatTime(seg.start) + '-' + formatTime(seg.end) + ' 内'
        }
        if (newSeg.end > seg.start && newSeg.end < seg.end) {
            return '结束时间落在已有片段 ' + formatTime(seg.start) + '-' + formatTime(seg.end) + ' 内'
        }
    }
    return null
}
/**
 * 合并重叠或相邻的片段。
 *
 * 两个关键点（都曾是 bug）：
 *   1. **备注不能丢**：旧实现合并时只更新 end，直接丢弃 curr.summary。
 *      于是"重新识别出的带备注片段"与已有（备注为空/较旧）的重叠片段合并后，
 *      备注会消失——用户看到的就是"覆盖更新后已有片段仍不显示 summary"。
 *      现在合并时保留更完整的备注（非空优先，其次取更长的）。
 *   2. **不得污染入参**：合并会改写对象，必须先浅拷贝，
 *      否则调用方传入的数组元素会被就地修改。
 */
export const mergeSegments = (segments: SkipSegment[]): SkipSegment[] => {
    if (!Array.isArray(segments)) return []
    if (segments.length <= 1) return segments.map(seg => ({ ...seg }))
    const sorted = [...segments].sort((a, b) => a.start - b.start)
    const merged = [{ ...sorted[0] }]
    for (let i = 1; i < sorted.length; i++) {
        const last = merged[merged.length - 1]
        const curr = sorted[i]
        if (curr.start <= last.end) {
            last.end = Math.max(last.end, curr.end)
            // 合并时保留更完整的备注，避免新识别出的 summary 被旧片段覆盖掉
            if (!last.summary && curr.summary) {
                last.summary = curr.summary
            } else if (curr.summary && last.summary && String(curr.summary).length > String(last.summary).length) {
                last.summary = curr.summary
            }
        } else {
            merged.push({ ...curr })
        }
    }
    return merged
}
/**
 * 判断是否有权限更新缓存。
 *
 * 唯一保护机制是 locked（与服务端 ad-cache.php 一致：仅当 locked=1 且提交者不是上传者时才 423）。
 * 旧实现额外要求"必须是本人上传"，导致**他人上传但未锁定**的片段连编辑按钮都不显示——
 * 这与锁定功能的设计意图矛盾（未锁定的数据本就应人人可改，改后 version 自增）。
 *
 * 参数 currentUid 保留以兼容既有调用方。
 */
export const canUpdateCache = (cached: SkipCacheEntry | null | undefined, _currentUid?: number | null): boolean => {
    if (!cached) return true
    return !cached.locked
}
/** 格式化时间为 M:SS */
export const formatTime = (seconds: number): string => {
    const min = Math.floor(seconds / 60)
    const sec = Math.floor(seconds % 60)
    return min + ':' + (sec < 10 ? '0' : '') + sec
}
/** 解析时间字符串为秒数（支持 M:SS 或秒数） */
export const parseTime = (str: string): number | null => {
    const parts = str.split(':').map(Number)
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        return parts[0] * 60 + parts[1]
    }
    if (parts.length === 1 && !isNaN(parts[0])) {
        return parts[0]
    }
    return null
}
/** 解析跳过时长字符串为秒数（支持 "1m30s"、"30s"、"90" 等格式） */
export const parseDuration = (str: string): number | null => {
    str = str.trim().toLowerCase()
    // 优先匹配 m+s 组合（如 "1m30s"），避免被下方 endsWith('s') 分支误截
    const minuteMatch = str.match(/^(\d+)m(\d+)s?$/)
    if (minuteMatch) {
        return parseInt(minuteMatch[1]) * 60 + parseInt(minuteMatch[2])
    }
    // "30s" 格式
    if (str.endsWith('s')) {
        const num = parseFloat(str.slice(0, -1))
        return isNaN(num) ? null : num
    }
    // 纯数字
    const num = parseFloat(str)
    return isNaN(num) ? null : num
}
/** 片段起点容差（秒）：timeupdate 约 4Hz + 倍速/丢帧，等值比较必然漏跳（P0-2） */
export const SKIP_EPSILON = 0.25
/**
 * 创建跳过片段匹配器（P0-2）
 *
 * 替代 `Math.floor(currentTime) === start` 的整数等值判断：
 * 1) 窗口匹配：`t + epsilon >= start && t < end`，容忍小数起点与 seek 落在 start 之后；
 * 2) 单调状态：同一片段只跳一次（lastSkippedKey），跳过后时间轴前移，不会重复触发；
 * 3) 回跳重置：用户把进度拖回上一个已跳片段之前时，允许再次触发（避免"拖回去就不跳了"）；
 * 4) 倍速/丢帧安全：只要时间戳仍落在段内就会命中，不依赖恰好命中 start 的那一帧。
 *
 * 纯函数 + 闭包状态，可在 Node 环境单测（见 test/skip-matcher.test.js）。
 * @param {Array<{start:number,end:number}>} segments 片段（内部会 mergeSegments 归一）
 * @param {{epsilon?:number}} [options]
 */
/** 匹配结果 */
export interface SkipMatchResult {
    start: number
    end: number
    skipTo: number
    key: string
}
/** createSkipMatcher 的选项 */
export interface SkipMatcherOptions {
    epsilon?: number
    skipBackTolerance?: number
}
/** 跳过片段匹配器（纯函数 + 闭包状态） */
export interface SkipMatcher {
    sortedSegments: SkipSegment[]
    lastEnd: number
    match: (currentTime: number) => SkipMatchResult | null
    isFinishedAt: (currentTime: number) => boolean
    readonly skippedKey: string | null
}
export const createSkipMatcher = (segments: SkipSegment[], options: SkipMatcherOptions = {}): SkipMatcher => {
    const epsilon = typeof options.epsilon === 'number' ? options.epsilon : SKIP_EPSILON
    const skipBackTolerance = typeof options.skipBackTolerance === 'number' ? options.skipBackTolerance : 1
    const sortedSegments = mergeSegments(segments || [])
    const lastEnd = sortedSegments.length ? sortedSegments[sortedSegments.length - 1].end : 0
    let lastSkippedKey: string | null = null
    let lastSkippedStart = -1
    const reset = () => {
        lastSkippedKey = null
        lastSkippedStart = -1
    }
    return {
        sortedSegments,
        lastEnd,
        /**
         * 求当前时刻应跳转的目标
         * @param {number} currentTime 当前播放时间（秒，可为小数）
         * @returns {{start:number,end:number,skipTo:number,key:string}|null}
         */
        match (currentTime: number): SkipMatchResult | null {
            if (!sortedSegments.length) return null
            // 用户把进度拖回「本次已跳片段起点」之前 → 解除已跳过状态，允许再次触发；
            // 用起点（而非终点）判定，避免段内小幅回退导致重复 seek
            if (lastSkippedStart >= 0 && currentTime < lastSkippedStart - skipBackTolerance) {
                reset()
            }
            for (const segment of sortedSegments) {
                const key = `${segment.start}-${segment.end}`
                if (key === lastSkippedKey) continue
                if (currentTime + epsilon >= segment.start && currentTime < segment.end) {
                    lastSkippedKey = key
                    lastSkippedStart = segment.start
                    return { start: segment.start, end: segment.end, skipTo: segment.end, key }
                }
            }
            return null
        },
        /** 时间轴已越过最后一个片段：调用方据此移除监听 */
        isFinishedAt (currentTime: number): boolean {
            return sortedSegments.length > 0 && currentTime > lastEnd
        },
        /** 已跳过的片段 key 列表（诊断用） */
        get skippedKey () {
            return lastSkippedKey
        }
    }
}
/**
 * 视频加载完成时，判断「当前进度是否落在某个广告区间内」，并给出应跳转的目标秒数。
 *
 * 与 createSkipMatcher 的窗口匹配口径一致（`t + epsilon >= start && t < end`），
 * 但这是**一次性、无状态**判定 —— 专供刚拿到片段（缓存/AI）时立即检查当前进度用：
 * 进度记忆恢复、`#t=` 锚点、B 站官方续播都会把 currentTime 直接落到广告段内部，
 * 此时 timeupdate 可能尚未触发，若只在监听里等下一帧就会漏跳（用户反馈的「加载完成时进度在广告里没跳」）。
 *
 * 边界处理：
 * 1) 只跳「真正落在区间内」的进度：`t >= start && t < end`，容差仅用于起点侧（与 matcher 一致），
 *    否则刚跳到 end 时会被再次判为命中造成来回跳；
 * 2) 目标钳制到 duration，防止共享缓存里的异常 end 把播放器甩到结尾（与 handleTimeUpdate 一致）；
 * 3) 若某段命中但 skipTo <= currentTime（如 duration 小于 end），返回 null，宁可不跳也不倒退。
 *
 * @returns {number|null} 应跳转到的秒数；不需要跳转返回 null
 */
/**
 * 在**已排序/已合并**的片段里找加载判定目标（高频调用路径，避免重复 mergeSegments）。
 * 调用方需保证 segments 已归一，例如直接传 createSkipMatcher().sortedSegments。
 */
export const findSkipTargetInSortedSegments = (
    sortedSegments: SkipSegment[],
    currentTime: number,
    duration: number
): number | null => {
    if (!Number.isFinite(currentTime) || currentTime < 0) return null
    const maxTime = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY
    for (const segment of sortedSegments || []) {
        if (currentTime >= segment.start && currentTime < segment.end) {
            const skipTo = Math.min(segment.end, maxTime)
            return Number.isFinite(skipTo) && skipTo > currentTime ? skipTo : null
        }
    }
    return null
}
/**
 * 拿到片段后是否还要跑 AI 识别补全。
 *
 * 旧实现用「本次会话是否已应用过缓存」(_skipCacheApplied) 当门控并直接 return，
 * 而 loadCachedSkipSegments 在 AI 识别之前就会置位它，于是识别流程整个被跳过。
 * 是否补全只该取决于「本地缓存里有没有片段」。
 * @param {unknown[]} cachedSegments 本地缓存里已有的片段
 */
export const shouldRunAiIdentify = (cachedSegments: unknown[] | null | undefined): boolean =>
    !Array.isArray(cachedSegments) || cachedSegments.length === 0
/**
 * 自动跳过监听是否该解绑（纯函数，便于单测）。
 *
 * 只认「播放真正结束」：旧实现用 currentTime > lastEnd 判断，进度一旦越过最后一个片段终点
 * 就摘掉全部监听，用户再拖回广告段或换到下一集前的那段时间里都不再判定。
 * @param {{ended?: boolean}} video 播放器状态
 */
export const shouldDetachSkipListeners = (video: { ended?: boolean } | null | undefined): boolean =>
    Boolean(video && video.ended)
export const findSkipTargetAtLoaded = (
    segments: SkipSegment[],
    currentTime: number,
    duration: number
): number | null => findSkipTargetInSortedSegments(mergeSegments(segments || []), currentTime, duration)
/** 判断一条字幕条目是否是中文 AI 字幕（lan 大小写不敏感，兼容 ai-zh / AI-ZH / zh-CN 等历史取值） */
export const isChineseAiSubtitle = (subtitle: unknown): boolean => {
    if (!subtitle || typeof subtitle !== 'object') return false
    const lan = (subtitle as { lan?: unknown }).lan
    if (typeof lan !== 'string') return false
    const normalized = lan.toLowerCase()
    return normalized === 'ai-zh' || normalized === 'zh-cn' || normalized === 'zh-hans' || normalized === 'zh'
}
/**
 * 归一化 AI / 用户输入的片段集合（报告 §4.6：结果经校验后再缓存与上传）
 *
 * 1) 丢弃非对象、缺字段、非数值、end <= start 的非法项；
 * 2) 数值统一为 Number（AI 偶尔返回字符串）；
 * 3) 合并重叠/相邻片段，保证缓存与上传数据干净。
 * @param {Array<{start:any,end:any,summary?:string}>} segments
 * @returns {Array<{start:number,end:number,summary?:string}>}
 */
export const sanitizeSegments = (segments: unknown): SkipSegment[] => {
    const list = Array.isArray(segments) ? segments : []
    const valid: SkipSegment[] = []
    for (const raw of list) {
        const item = raw as { start?: unknown; end?: unknown } | null | undefined
        if (!item || !Number.isFinite(Number(item.start)) || !Number.isFinite(Number(item.end))) continue
        const start = Number(item.start)
        const end = Number(item.end)
        if (!(end > start)) continue
        // 与原实现一致：保留条目上的其它字段（如 summary），仅归一化 start/end
        valid.push({ ...(item as Record<string, unknown>), start, end } as SkipSegment)
    }
    return mergeSegments(valid)
}
/**
 * 识别结果分类（纯函数，便于单测）：把「找到了广告片段」「确认无广告」「调用失败」分开。
 *
 * 背景（用户多次反馈「未识别到广告」）：旧实现把 AI 超时/鉴权失败/JSON 解析失败返回的 `[]`
 * 当成「确认无广告」写进本地 + 共享缓存，服务端还有 7 天负缓存 TTL，导致该视频长期不再尝试识别。
 * 区分口径：
 * - `ok=false`（调用抛错/返回非数组）→ `failed`，**不写缓存**，交给重试；
 * - `ok=true` 且没有有效片段 → `no-ad`，可以写缓存（确认为负缓存）；
 * - `ok=true` 且有有效片段 → `found`，写缓存并应用跳过。
 *
 * @param raw AI 返回的原始结果
 * @param ok  本次 AI 调用是否成功完成（未抛错且返回了数组）
 */
export type IdentifyOutcome = 'found' | 'no-ad' | 'failed'
export const classifyIdentifyResult = (raw: unknown, ok: boolean): IdentifyOutcome => {
    if (!ok || !Array.isArray(raw)) return 'failed'
    return sanitizeSegments(raw).length > 0 ? 'found' : 'no-ad'
}
