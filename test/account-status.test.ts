import { test } from 'node:test'
import assert from 'node:assert/strict'
import './browser-stubs.js'
import { formatAccountStatus } from '../src/utils/account-status'
const { parseBilibiliAccountProfile } = await import('@/services/bilibili-account.service')
test('账号状态文案：未登录 / 普通用户 / 大会员', () => {
    assert.equal(formatAccountStatus({ isLogin: false, isVip: true, vipDueDate: 0 }), '未登录，脚本按普通用户处理')
    assert.equal(formatAccountStatus({ isLogin: true, isVip: false, vipDueDate: 0 }), '已登录 · 普通用户')
    assert.equal(
        formatAccountStatus({ isLogin: true, isVip: true, vipDueDate: new Date(2027, 0, 1).getTime() }),
        '已登录 · 大会员 · 2027-01-01 到期'
    )
    assert.equal(formatAccountStatus({ isLogin: true, isVip: true, vipDueDate: 0 }), '已登录 · 大会员')
})
test('nav 资料解析：登录、大会员与到期时间', () => {
    const profile = parseBilibiliAccountProfile({
        code: 0,
        data: { isLogin: true, mid: 3493118980655263, uname: '测试', face: 'a.jpg', vipStatus: 1, vipDueDate: 1798732800000 }
    })
    assert.equal(profile?.uid, '3493118980655263')
    assert.equal(profile?.isLogin, true)
    assert.equal(profile?.isVip, true)
    assert.equal(profile?.vipDueDate, 1798732800000)
    assert.equal(profile?.name, '测试')
})
test('nav 资料解析：未登录/异常返回普通用户或 null', () => {
    const guest = parseBilibiliAccountProfile({ code: 0, data: { isLogin: false } })
    assert.equal(guest?.isLogin, false)
    assert.equal(guest?.isVip, false)
    assert.equal(parseBilibiliAccountProfile({ code: -101 }), null)
    assert.equal(parseBilibiliAccountProfile(null), null)
})
