/**
 * 账号同步：B 站 UID 作为命名空间，随机 token 作为唯一凭证
 *
 * 服务端只看到 token 的 SHA-256 与 AES-GCM 密文；设置/黑名单在本地合并。
 * 首台设备开启时自动注册，第二台设备用配对码接入。
 */
import { ConfigService } from '@/services/config.service'
import { LoggerService } from '@/services/logger.service'
import { storageService } from '@/services/storage.service'
import { SENSITIVE_CONFIG_KEYS } from '@/shared/sensitive-keys'
import { eventBus } from '@/core/event-bus'
import { EVENT_NAMES } from '@/shared/constants'
import { httpPost } from '@/utils/http'
import type { HttpError } from '@/utils/http'
import { fetchCurrentUid, mergeBlocklistSnapshot, readBlocklistSnapshot } from '@/features/up-blocklist/store'
import {
    generateSyncToken,
    isValidSyncToken,
    encryptSyncPayload,
    decryptSyncPayload,
    pairCodeToToken,
    deriveTokenFromPairCode,
    normalizeCustomPairCode,
    validateCustomPairCode
} from '@/shared/sync-crypto'
import type { BlockedUp } from '@/features/up-blocklist/pure'
const API = 'https://www.asifadeaway.com/UserScripts/bilibili/api/sync.php'
const TOKEN_KEY = 'adj.sync.token'
const UID_KEY = 'adj.sync.uid'
const REVISION_KEY = 'adj.sync.revision'
const LAST_KEY = 'adj.sync.last'
const PAIR_CODE_KEY = 'adj.sync.pair'
const PUSH_DELAY = 1500
const LOCAL_ONLY_CONFIG_KEYS = new Set(['sync_enabled', 'account_status'])
const logger = new LoggerService('AccountSync', { notify: false })
export interface SyncPayload {
    v: 1
    settings: Record<string, { v: unknown, t: number }>
    blacklist: BlockedUp[]
    tombstones: Record<string, number>
    updatedAt: number
}
export interface SyncState {
    token: string
    uid: string
    revision: number
    lastSyncAt: number
    pairCode?: string
}
export interface SyncResult {
    ok: boolean
    message: string
    needsPair?: boolean
    state?: SyncState
}
interface ApiResponse {
    status: number
    data: { ok?: boolean, error?: string, revision?: number, blob?: string, updated_at?: number }
}
const readState = async (): Promise<SyncState | null> => {
    const [token, uid, revision, last] = await Promise.all([
        storageService.userGet(TOKEN_KEY),
        storageService.userGet(UID_KEY),
        storageService.userGet(REVISION_KEY),
        storageService.userGet(LAST_KEY)
    ])
    if (!isValidSyncToken(token) || typeof uid !== 'string' || !uid) return null
    return {
        token,
        uid,
        revision: Number(revision) || 0,
        lastSyncAt: Number(last) || 0
    }
}
const writeState = async (state: SyncState): Promise<void> => {
    await storageService.userBatchSet([
        { key: TOKEN_KEY, value: state.token },
        { key: UID_KEY, value: state.uid },
        { key: REVISION_KEY, value: state.revision },
        { key: LAST_KEY, value: state.lastSyncAt }
    ])
}
const clearState = async (): Promise<void> => {
    await storageService.batchRemove('user', [TOKEN_KEY, UID_KEY, REVISION_KEY, LAST_KEY, PAIR_CODE_KEY])
}
const request = async (body: Record<string, unknown>): Promise<ApiResponse> => {
    try {
        const response = await httpPost(API, body, { timeout: 12000 })
        return { status: response.status, data: response.data as ApiResponse['data'] }
    } catch (error) {
        const httpError = error as HttpError
        if (httpError.response) {
            return { status: httpError.response.status, data: httpError.response.data as ApiResponse['data'] }
        }
        logger.warn('账号同步丨网络请求失败', error instanceof Error ? error.message : error)
        throw new Error('网络连接失败，请检查网络后重试')
    }
}
/** 组装当前设备的完整同步载荷（设置只取 schema 认识且非敏感的键） */
export const buildSyncPayload = async (): Promise<SyncPayload> => {
    const raw = await storageService.getAllRaw('user')
    const settings: SyncPayload['settings'] = {}
    const known = ConfigService.DEFAULT_VALUES
    for (const entry of raw) {
        const key = String(entry.key)
        if (!known.has(key) || SENSITIVE_CONFIG_KEYS.has(key) || LOCAL_ONLY_CONFIG_KEYS.has(key)) continue
        settings[key] = { v: entry.value, t: Number(entry.timestamp) || Date.now() }
    }
    const snapshot = await readBlocklistSnapshot()
    return {
        v: 1,
        settings,
        blacklist: snapshot.items,
        tombstones: snapshot.tombstones,
        updatedAt: Date.now()
    }
}
/** 把远端设置合并到本地：按时间戳取新，敏感键永不覆盖 */
export const mergeSyncSettings = async (remote: SyncPayload['settings']): Promise<number> => {
    const raw = await storageService.getAllRaw('user')
    const local = new Map(raw.map(entry => [String(entry.key), Number(entry.timestamp) || 0]))
    const known = ConfigService.DEFAULT_VALUES
    const updates: Array<{ key: string, value: unknown }> = []
    for (const [key, record] of Object.entries(remote || {})) {
        if (!known.has(key) || SENSITIVE_CONFIG_KEYS.has(key) || LOCAL_ONLY_CONFIG_KEYS.has(key)) continue
        if (!record || typeof record !== 'object' || !('v' in record)) continue
        if ((Number(record.t) || 0) > (local.get(key) ?? 0)) updates.push({ key, value: record.v })
    }
    if (updates.length) await ConfigService.setValues(updates)
    return updates.length
}
const applyPayload = async (payload: SyncPayload): Promise<void> => {
    await mergeSyncSettings(payload.settings)
    await mergeBlocklistSnapshot(payload.blacklist || [], payload.tombstones || {})
}
const checkAccount = async (state: SyncState): Promise<SyncResult | null> => {
    const uid = await fetchCurrentUid()
    if (!uid) return { ok: false, message: '请先登录 B 站账号' }
    if (uid !== state.uid) {
        return { ok: false, message: '当前 B 站账号与同步账号不一致，请先关闭同步后用当前账号重新开启' }
    }
    return null
}
/** 拉取并合并远端数据 */
export const pullSync = async (): Promise<SyncResult> => {
    const state = await readState()
    if (!state) return { ok: false, message: '还没有开启同步' }
    const mismatch = await checkAccount(state)
    if (mismatch) return mismatch
    const response = await request({ action: 'pull', uid: state.uid, token: state.token })
    if (response.status !== 200 || !response.data.ok) {
        return { ok: false, message: response.status === 401 ? '同步密钥已失效，请重新配对' : '云端数据读取失败' }
    }
    const blob = response.data.blob || ''
    const payload = blob ? await decryptSyncPayload<SyncPayload>(state.token, state.uid, blob) : null
    if (blob && !payload) return { ok: false, message: '云端数据无法解密，已保留本地数据' }
    if (payload) await withApplying(() => applyPayload(payload))
    const next = { ...state, revision: Number(response.data.revision) || state.revision, lastSyncAt: Date.now() }
    await writeState(next)
    return { ok: true, message: '已同步云端数据', state: next }
}
/**
 * 正在进行的推送 / 飞行期间又有新变更的标记（互斥 + 合并末次）。
 *
 * 为什么需要：一次操作可能连着触发多个 CONFIG_CHANGED / UP_BLOCKLIST_CHANGED。
 * schedulePush 的 1500ms 防抖只重置定时器，挡不住「上一次 push 还在飞、下一次已经起跑」；
 * 两次并发 push 拿同一个 baseRevision，服务端乐观锁必然判一次 409 —— 控制台那行红字来源于此。
 * 现在：已有推送在飞时不再发新请求，只打标记；那次结束后补推一次，届时读到的是最新数据与 revision。
 */
/** 推送本地完整载荷；revision 冲突时拉取合并后重试一次 */
export const pushSync = async (): Promise<SyncResult> => {
    if (pushInFlight) {
        pushQueued = true
        return pushInFlight
    }
    const task = runPush()
    pushInFlight = task
    try {
        return await task
    } finally {
        if (pushInFlight === task) pushInFlight = null
        // 飞行期间又有变更：补推一次（此时读到的是最新状态，不会与刚才那次撞 revision）
        const shouldRepeat = pushQueued
        pushQueued = false
        if (shouldRepeat && started) schedulePush()
    }
}
/** 真正的推送实现（不含互斥） */
const runPush = async (): Promise<SyncResult> => {
    let state = await readState()
    if (!state) return { ok: false, message: '还没有开启同步' }
    const mismatch = await checkAccount(state)
    if (mismatch) return mismatch
    for (let attempt = 0; attempt < 2; attempt++) {
        const payload = await buildSyncPayload()
        let blob: string
        try {
            blob = await encryptSyncPayload(state.token, state.uid, payload)
        } catch {
            return { ok: false, message: '本地数据加密失败' }
        }
        const response = await request({ action: 'push', uid: state.uid, token: state.token, baseRevision: state.revision, blob })
        if (response.status === 200 && response.data.ok) {
            state = { ...state, revision: Number(response.data.revision) || state.revision + 1, lastSyncAt: Date.now() }
            await writeState(state)
            return { ok: true, message: '已上传本地数据', state }
        }
        if (response.status !== 409) return { ok: false, message: response.status === 401 ? '同步密钥已失效，请重新配对' : '云端写入失败' }
        const pulled = await pullSync()
        if (!pulled.ok) return pulled
        state = (await readState()) || state
    }
    return { ok: false, message: '云端数据冲突，请稍后重试' }
}
/** 开启同步：首台设备自动注册；可自定义配对码，UID 已存在则要求输入配对码 */
export const enableSync = async (customCode = ''): Promise<SyncResult> => {
    const uid = await fetchCurrentUid()
    if (!uid) return { ok: false, message: '请先登录 B 站再开启同步' }
    const existing = await readState()
    if (existing && existing.uid === uid) return pullSync()
    let pairCode = ''
    let token: string
    if (normalizeCustomPairCode(customCode)) {
        const invalid = validateCustomPairCode(customCode)
        if (invalid) return { ok: false, message: invalid }
        pairCode = normalizeCustomPairCode(customCode)
        token = await deriveTokenFromPairCode(pairCode, uid)
    } else {
        token = isValidSyncToken(existing?.token) ? existing.token : generateSyncToken()
    }
    const payload = await buildSyncPayload()
    const blob = await encryptSyncPayload(token, uid, payload)
    const response = await request({ action: 'register', uid, token, blob })
    if (response.status === 409) {
        return { ok: false, needsPair: true, message: '这个 B 站账号已有云端存档，请输入配对码接入' }
    }
    if (response.status !== 200 || !response.data.ok) return { ok: false, message: '同步账号创建失败' }
    const state = {
        token,
        uid,
        revision: Number(response.data.revision) || 1,
        lastSyncAt: Date.now(),
        ...(pairCode ? { pairCode } : {})
    }
    await writeState(state)
    return { ok: true, message: pairCode ? '同步已开启，请记住你设置的配对码' : '同步已开启，本机数据已上传', state }
}
/** 第二台设备输入配对码接入；兼容旧的 52 位随机配对码 */
export const pairSync = async (code: string): Promise<SyncResult> => {
    const uid = await fetchCurrentUid()
    if (!uid) return { ok: false, message: '请先登录 B 站再配对' }
    const normalized = normalizeCustomPairCode(code)
    const legacyToken = pairCodeToToken(normalized)
    const isLegacy = normalized.length >= 40 && isValidSyncToken(legacyToken)
    if (!isLegacy) {
        const invalid = validateCustomPairCode(normalized)
        if (invalid) return { ok: false, message: invalid }
    }
    const token = isLegacy ? legacyToken : await deriveTokenFromPairCode(normalized, uid)
    const pairCode = isLegacy ? '' : normalized
    await writeState({ token, uid, revision: 0, lastSyncAt: 0, ...(pairCode ? { pairCode } : {}) })
    const pulled = await pullSync()
    if (!pulled.ok) {
        await clearState()
        return { ok: false, message: pulled.message.includes('密钥') ? '配对码不正确或已失效' : pulled.message }
    }
    return { ...pulled, message: '配对成功，已合并云端数据' }
}
/** 关闭同步；deleteRemote 为真时删除云端存档 */
export const disableSync = async (deleteRemote = false): Promise<SyncResult> => {
    const state = await readState()
    if (state && deleteRemote) {
        await request({ action: 'delete', uid: state.uid, token: state.token })
    }
    await clearState()
    return { ok: true, message: deleteRemote ? '同步已关闭，云端存档已删除' : '同步已关闭，本地数据保留' }
}
export const getSyncState = readState
let pushTimer: ReturnType<typeof setTimeout> | null = null
/** 正在进行的推送 / 飞行期间又有新变更的标记（互斥 + 合并末次，见 pushSync） */
let pushInFlight: Promise<SyncResult> | null = null
let pushQueued = false
let started = false
let applying = false
const schedulePush = (): void => {
    if (!started || applying) return
    if (pushTimer) clearTimeout(pushTimer)
    pushTimer = setTimeout(() => {
        pushTimer = null
        void ConfigService.getValue('sync_enabled').then(enabled => {
            if (!enabled || applying) return
            pushSync().catch(error => logger.warn('账号同步丨自动上传失败', error instanceof Error ? error.message : error))
        })
    }, PUSH_DELAY)
}
/** 页面启动时调用：仅在开启同步且已有账号时拉取并监听变更 */
export const startAccountSync = async (): Promise<void> => {
    if (started) return
    started = true
    eventBus.on(EVENT_NAMES.CONFIG_CHANGED, schedulePush)
    eventBus.on(EVENT_NAMES.UP_BLOCKLIST_CHANGED, schedulePush)
    try {
        const enabled = Boolean(await ConfigService.getValue('sync_enabled'))
        const state = await readState()
        if (!enabled || !state) return
        await pullSync()
    } catch (error) {
        logger.warn('账号同步丨启动失败', error instanceof Error ? error.message : error)
    }
}
export const stopAccountSync = (): void => {
    started = false
    if (pushTimer) clearTimeout(pushTimer)
    pushTimer = null
}
/** 远端合并期间不让本地事件触发回传，避免拉取→推送回环 */
export const withApplying = async <T>(task: () => Promise<T>): Promise<T> => {
    applying = true
    try {
        return await task()
    } finally {
        applying = false
    }
}
