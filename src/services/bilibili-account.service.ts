/** B 站当前登录账号资料：nav 接口只读解析，缓存 + 强制刷新 */
import { httpGet } from '@/utils/http'
import { ConfigService } from '@/services/config.service'
import { regexps } from '@/shared/regexps'
const NAV_API = 'https://api.bilibili.com/x/web-interface/nav'
export interface BilibiliAccountProfile {
    uid: string
    name: string
    face: string
    isLogin: boolean
    isVip: boolean
    vipDueDate: number
}
interface NavData {
    isLogin?: unknown
    mid?: unknown
    uname?: unknown
    face?: unknown
    vipStatus?: unknown
    vipDueDate?: unknown
    vip?: { status?: unknown, dueDate?: unknown }
}
let cached: BilibiliAccountProfile | null = null
let pending: Promise<BilibiliAccountProfile | null> | null = null
const toTimestamp = (value: unknown): number => {
    const ts = Number(value)
    return Number.isFinite(ts) && ts > 0 ? ts : 0
}
/** 解析 nav 响应；接口失败/未登录返回 null，字段缺失按非会员降级 */
export const parseBilibiliAccountProfile = (payload: unknown): BilibiliAccountProfile | null => {
    const root = payload as { code?: unknown, data?: NavData } | null
    if (!root || root.code !== 0 || !root.data) return null
    const data = root.data
    const uid = String(data.mid ?? '')
    const isLogin = data.isLogin === true && regexps.common.uid.test(uid)
    if (!isLogin) {
        return { uid: '', name: '', face: '', isLogin: false, isVip: false, vipDueDate: 0 }
    }
    const vipStatus = Number(data.vipStatus ?? data.vip?.status ?? 0)
    return {
        uid,
        name: String(data.uname ?? ''),
        face: String(data.face ?? ''),
        isLogin: true,
        isVip: vipStatus === 1,
        vipDueDate: toTimestamp(data.vipDueDate ?? data.vip?.dueDate)
    }
}
const requestProfile = async (): Promise<BilibiliAccountProfile | null> => {
    try {
        const response = await httpGet(NAV_API, { credentials: 'include', timeout: 5000 })
        return parseBilibiliAccountProfile(response.data)
    } catch {
        return null
    }
}
/** force 用于设置页打开时刷新；并发请求共用同一个 Promise */
export const fetchBilibiliAccountProfile = (force = false): Promise<BilibiliAccountProfile | null> => {
    if (!force && cached) return Promise.resolve(cached)
    if (!pending) {
        pending = requestProfile()
            .then(profile => {
                if (profile) cached = profile
                return profile
            })
            .finally(() => { pending = null })
    }
    return pending
}
export const resetBilibiliAccountProfileCache = (): void => {
    cached = null
    pending = null
}
/** 把账号状态写进配置；只写有变化的键，避免设置页每次打开都触发一次同步上传 */
export const refreshBilibiliAccountProfile = async (force = true): Promise<BilibiliAccountProfile | null> => {
    const profile = await fetchBilibiliAccountProfile(force)
    if (!profile) return null
    const [isLogin, isVip, vipDueDate] = await Promise.all([
        ConfigService.getValue('is_login'),
        ConfigService.getValue('is_vip'),
        ConfigService.getValue('vip_due_date')
    ])
    const next = {
        is_login: profile.isLogin,
        is_vip: profile.isVip,
        vip_due_date: profile.vipDueDate
    }
    if (isLogin === next.is_login && isVip === next.is_vip && Number(vipDueDate) === next.vip_due_date) return profile
    await ConfigService.setValues([
        { key: 'is_login', value: next.is_login },
        { key: 'is_vip', value: next.is_vip },
        { key: 'vip_due_date', value: next.vip_due_date }
    ])
    return profile
}
