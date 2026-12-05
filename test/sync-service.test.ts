import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import './browser-stubs.js'
import { installFakeGm, removeFakeGm } from './helpers/fake-gm'
const fake = installFakeGm('sync-service')
const { ConfigService } = await import('@/services/config.service')
const { buildSyncPayload, mergeSyncSettings } = await import('@/services/sync.service')
const { saveBlockedUp, removeBlockedUp } = await import('@/features/up-blocklist/store')
const { storageService } = await import('@/services/storage.service')
storageService.init = async () => {}
storageService.legacyUserEntries = async () => []
storageService.legacyUserSet = async () => {}
storageService.legacyUserGet = async () => undefined
after(() => {
    ConfigService.closeSyncChannel?.()
    removeFakeGm()
})
await ConfigService.initialize()
test('载荷只带已知且非敏感的设置，黑名单连同墓碑一起带上', async () => {
    await ConfigService.setValue('theme', 'night')
    await ConfigService.setValue('ai_apikey', 'sk-secret')
    await ConfigService.setValue('sync_enabled', true)
    await ConfigService.setValue('vip_due_date', 1798732800000)
    await saveBlockedUp({ uid: '123', name: '测试UP', face: '', fans: 0, sign: '', ts: 1000 })
    await removeBlockedUp('123')
    const payload = await buildSyncPayload()
    assert.equal((payload.settings.theme as { v: string }).v, 'night')
    assert.equal('ai_apikey' in payload.settings, false, '敏感键不得上传')
    assert.equal('sync_enabled' in payload.settings, false, '同步开关是本机状态，不上传')
    assert.equal('account_status' in payload.settings, false, '账号状态文案由本地配置派生，不上传')
    assert.equal((payload.settings.vip_due_date as { v: number }).v, 1798732800000, '会员到期时间要同步')
    assert.equal(payload.blacklist.length, 0)
    assert.ok(payload.tombstones['123'] > 0, '删除墓碑必须随载荷上传')
    assert.equal(fake.values.get('adj.cfg.theme')?.v, 'night')
})
test('远端设置按时间戳合并，敏感键与未知键一律忽略', async () => {
    await ConfigService.setValue('theme', 'night')
    await mergeSyncSettings({
        theme: { v: 'follow', t: Date.now() + 1000 },
        ai_apikey: { v: 'stolen', t: Date.now() + 2000 },
        not_a_setting: { v: true, t: Date.now() + 2000 }
    })
    assert.equal(await ConfigService.getValue('theme'), 'follow')
    assert.notEqual(await ConfigService.getValue('ai_apikey'), 'stolen')
    assert.equal(fake.values.get('adj.cfg.not_a_setting'), undefined)
})
test('远端旧条目会被本地墓碑挡住，新条目可以恢复', async () => {
    const tomb = (await buildSyncPayload()).tombstones['123']
    assert.ok(tomb > 0)
    await mergeSyncSettings({})
    const { mergeBlocklistSnapshot } = await import('@/features/up-blocklist/store')
    await mergeBlocklistSnapshot([{ uid: '123', name: '测试UP', face: '', fans: 0, sign: '', ts: tomb - 1000 }], {})
    assert.equal((await buildSyncPayload()).blacklist.length, 0, '旧条目不能复活')
    await mergeBlocklistSnapshot([{ uid: '123', name: '测试UP', face: '', fans: 0, sign: '', ts: tomb + 1000 }], {})
    assert.equal((await buildSyncPayload()).blacklist.length, 1, '更新的条目应恢复')
})
test('远端墓碑会删除本地条目', async () => {
    await saveBlockedUp({ uid: '456', name: '待删UP', face: '', fans: 0, sign: '', ts: 1000 })
    const { mergeBlocklistSnapshot } = await import('@/features/up-blocklist/store')
    await mergeBlocklistSnapshot([], { '456': 5000 })
    const payload = await buildSyncPayload()
    assert.equal(payload.blacklist.some(item => item.uid === '456'), false)
})