/** 设置页账号状态文案（纯函数，避免把格式化逻辑塞进 schema） */
export interface AccountStatusState {
    isLogin?: unknown
    isVip?: unknown
    vipDueDate?: unknown
}
const formatDate = (ts: number): string => {
    if (!Number.isFinite(ts) || ts <= 0) return ''
    const date = new Date(ts)
    if (Number.isNaN(date.getTime())) return ''
    const pad = (value: number): string => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
export const formatAccountStatus = (state: AccountStatusState): string => {
    if (!state.isLogin) return '未登录，脚本按普通用户处理'
    if (!state.isVip) return '已登录 · 普通用户'
    const due = formatDate(Number(state.vipDueDate))
    return due ? `已登录 · 大会员 · ${due} 到期` : '已登录 · 大会员'
}
