/**
 * 黑名单存储与 UP 基本信息查询
 *
 * **必须存脚本管理器存储（跨 B 站子域共享）**：空间页在 space.bilibili.com，
 * 首页/搜索在 www/search，IndexedDB 按源隔离 —— 存 IndexedDB 会导致「首页加的名单，空间页不认识」。
 * 键前缀 `adj.blocklist.up.<uid>`，与用户配置共用脚本存储；读取时兼容旧版 IndexedDB 键并自动迁移。
 */
import { httpGet, httpPost } from '@/utils/http'
import { storageService } from '@/services/storage.service'
import { LoggerService } from '@/services/logger.service'
import { eventBus } from '@/core/event-bus'
import { EVENT_NAMES } from '@/shared/constants'
import { normalizeBlockedUp, isSelfUid, buildRelationModifyBody, parseRelationModifyResult } from './pure'
import type { BlockedUp, RelationModifyResult } from './pure'
import { fetchBilibiliAccountProfile } from '@/services/bilibili-account.service'
const logger = new LoggerService('UpBlocklist', { notify: false })
const KEY_PREFIX = 'adj.blocklist.up.'
const TOMBSTONE_PREFIX = 'adj.blocklist.del.'
const LEGACY_PREFIX = 'blocked-up:'
const CARD_API = 'https://api.bilibili.com/x/web-interface/card?mid='
const blockedKey = (uid: string): string => KEY_PREFIX + uid
/** 把旧版存在 IndexedDB 的名单迁到脚本存储（一次性；迁完不删，作为回滚源） */
const migrateLegacyEntries = async (existing: BlockedUp[]): Promise<BlockedUp[]> => {
    try {
        const raw = await storageService.getAllRaw('index')
        const legacy = raw
            .filter(item => String(item.key).startsWith(LEGACY_PREFIX))
            .map(item => normalizeBlockedUp(item.value))
            .filter((item): item is BlockedUp => Boolean(item))
        if (!legacy.length) return existing
        const known = new Set(existing.map(up => up.uid))
        const adds = legacy.filter(up => !known.has(up.uid))
        if (adds.length) {
            await storageService.userBatchSet(adds.map(up => ({ key: blockedKey(up.uid), value: up })))
            logger.info('UP 主黑名单丨已迁移旧名单', `${adds.length} 位`)
        }
        return existing.concat(adds)
    } catch {
        return existing
    }
}
/** 读取全部黑名单条目（按添加时间倒序） */
export const listBlockedUps = async (): Promise<BlockedUp[]> => {
    const all = await storageService.getAll('user') as Record<string, unknown>
    const entries = Object.entries(all)
        .filter(([key]) => key.startsWith(KEY_PREFIX))
        .map(([, value]) => normalizeBlockedUp(value))
        .filter((item): item is BlockedUp => Boolean(item))
        .sort((a, b) => b.ts - a.ts)
    const merged = await migrateLegacyEntries(entries)
    return merged.sort((a, b) => b.ts - a.ts)
}
export const saveBlockedUp = async (up: BlockedUp): Promise<void> => {
    await storageService.userSet(blockedKey(up.uid), up)
    await storageService.userRemove(TOMBSTONE_PREFIX + up.uid)
}
export const removeBlockedUp = async (uid: string): Promise<void> => {
    await storageService.userRemove(blockedKey(uid))
    await storageService.userSet(TOMBSTONE_PREFIX + uid, Date.now())
    await storageService.batchRemove('index', [LEGACY_PREFIX + uid])
}
/** 同步用的完整快照：条目 + 删除墓碑（防止另一台设备把已删条目同步回来） */
export const readBlocklistSnapshot = async (): Promise<{ items: BlockedUp[], tombstones: Record<string, number> }> => {
    const items = await listBlockedUps()
    const all = await storageService.getAll('user') as Record<string, unknown>
    const tombstones: Record<string, number> = {}
    for (const [key, value] of Object.entries(all)) {
        if (!key.startsWith(TOMBSTONE_PREFIX)) continue
        const ts = Number(value)
        if (Number.isFinite(ts)) tombstones[key.slice(TOMBSTONE_PREFIX.length)] = ts
    }
    return { items, tombstones }
}
/**
 * 合并远端黑名单：同 UID 以「条目 ts」与「删除墓碑时间」中较新的一个为准。
 * 只写有变化的键，返回是否发生改动。
 */
export const mergeBlocklistSnapshot = async (
    remoteItems: BlockedUp[],
    remoteTombstones: Record<string, number>
): Promise<boolean> => {
    const local = await readBlocklistSnapshot()
    const itemMap = new Map<string, BlockedUp>()
    for (const up of local.items.concat(remoteItems)) {
        const normalized = normalizeBlockedUp(up)
        if (!normalized) continue
        const prev = itemMap.get(normalized.uid)
        if (!prev || normalized.ts > prev.ts) itemMap.set(normalized.uid, normalized)
    }
    const tombMap: Record<string, number> = { ...local.tombstones }
    for (const [uid, ts] of Object.entries(remoteTombstones)) {
        if (Number.isFinite(ts) && (!tombMap[uid] || ts > tombMap[uid])) tombMap[uid] = ts
    }
    const writes: Array<{ key: string, value: unknown }> = []
    const removes: string[] = []
    const localItems = new Map(local.items.map(item => [item.uid, item]))
    const uids = new Set<string>([...itemMap.keys(), ...Object.keys(tombMap)])
    for (const uid of uids) {
        const up = itemMap.get(uid)
        const tomb = tombMap[uid]
        if (up && (!tomb || up.ts > tomb)) {
            const current = localItems.get(uid)
            if (!current || current.ts !== up.ts) writes.push({ key: blockedKey(uid), value: up })
            if (local.tombstones[uid]) {
                await storageService.userRemove(TOMBSTONE_PREFIX + uid)
                delete tombMap[uid]
            }
        } else if (tomb) {
            if (localItems.has(uid)) removes.push(uid)
            if (local.tombstones[uid] !== tomb) writes.push({ key: TOMBSTONE_PREFIX + uid, value: tomb })
        }
    }
    if (writes.length) await storageService.userBatchSet(writes)
    if (removes.length) await storageService.batchRemove('user', removes.map(uid => blockedKey(uid)))
    const changed = writes.length > 0 || removes.length > 0
    if (changed) eventBus.emit(EVENT_NAMES.UP_BLOCKLIST_CHANGED, { uid: removes[0] ?? '' })
    return changed
}
/**
 * 用 B 站名片接口补「基本信息」：昵称/头像/粉丝/签名。
 * 失败返回 null（调用方拒绝添加）——拿不到昵称就无法在卡片上匹配，存进去也不会生效。
 */
export const fetchUpCard = async (uid: string): Promise<BlockedUp | null> => {
    try {
        const response = await httpGet(`${CARD_API}${encodeURIComponent(uid)}`, { credentials: 'include', timeout: 8000 })
        const payload = response.data as { code?: number, data?: { card?: Record<string, unknown> }}
        if (!payload || payload.code !== 0) return null
        const card = payload.data?.card
        if (!card) return null
        return normalizeBlockedUp({
            uid: String(card.mid ?? uid),
            name: card.name,
            face: card.face,
            fans: card.fans,
            sign: card.sign,
            ts: Date.now()
        })
    } catch {
        return null
    }
}
const RELATION_API = 'https://api.bilibili.com/x/relation/modify'
/**
 * 当前登录账号 UID（用于禁止拉黑自己）
 *
 * 复用账号资料服务的缓存；未登录、超时、接口异常一律返回 null，
 * 调用方按“无法判定”处理，不影响正常添加别人。
 */
export const fetchCurrentUid = async (): Promise<string | null> => {
    const profile = await fetchBilibiliAccountProfile()
    return profile?.isLogin ? profile.uid || null : null
}
/** 只读 Cookie（官方写接口需要 bili_jct） */
const readCookie = (name: string): string => {
    try {
        const prefix = `${name}=`
        const item = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(prefix))
        return item ? decodeURIComponent(item.slice(prefix.length)) : ''
    } catch {
        return ''
    }
}
/** 调 B 站官方拉黑接口（act=5）；失败只返回原因，不影响脚本名单 */
export const blockOfficialUser = async (uid: string): Promise<RelationModifyResult> => {
    const csrf = readCookie('bili_jct')
    if (!csrf) return { ok: false, alreadyBlocked: false, message: '未登录，未同步官方拉黑' }
    try {
        const response = await httpPost(RELATION_API, buildRelationModifyBody(uid, csrf), {
            credentials: 'include',
            timeout: 8000,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        })
        const payload = response.data as { code?: unknown, message?: unknown } | null
        return parseRelationModifyResult(payload?.code, payload?.message)
    } catch (error) {
        logger.warn('黑名单丨官方拉黑请求失败', error instanceof Error ? error.message : error)
        return { ok: false, alreadyBlocked: false, message: '官方拉黑请求失败，请稍后重试' }
    }
}
export interface AddBlockedUpResult {
    ok: boolean
    message: string
    up?: BlockedUp
}
/**
 * 把 UID 加入脚本黑名单（自己/重复/名片失败都会拒绝）
 *
 * 设置页弹窗与空间弹窗共用；`syncOfficial` 为真时同时调官方拉黑，官方失败不回滚脚本名单。
 */
export const addBlockedUpByUid = async (uid: string, options: { syncOfficial?: boolean } = {}): Promise<AddBlockedUpResult> => {
    const currentUid = await fetchCurrentUid()
    if (isSelfUid(currentUid, uid)) return { ok: false, message: '这是当前登录的账号，不能加入黑名单' }
    const existing = await listBlockedUps()
    if (existing.some(up => up.uid === uid)) return { ok: false, message: '这位 UP 已经在名单里了' }
    const info = await fetchUpCard(uid)
    if (!info) return { ok: false, message: '没查到这位 UP，检查 UID 是否正确' }
    await saveBlockedUp(info)
    eventBus.emit(EVENT_NAMES.UP_BLOCKLIST_CHANGED, { uid })
    if (!options.syncOfficial) return { ok: true, message: `已添加：${info.name}`, up: info }
    const official = await blockOfficialUser(uid)
    return {
        ok: true,
        message: `已添加：${info.name}（${official.message}）`,
        up: info
    }
}
