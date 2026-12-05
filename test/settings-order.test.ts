import { test } from 'node:test'
import assert from 'node:assert/strict'
import './browser-stubs.js'
import { videoSettingsConfig } from '../src/config/settings-config'
test('设置分组顺序：账号 → 同步 → 黑名单 → 播放器', () => {
    const ids = videoSettingsConfig.map(section => section.id)
    const account = ids.indexOf('account_section')
    const sync = ids.indexOf('sync_section')
    const blocklist = ids.indexOf('up_blocklist_section')
    assert.notEqual(account, -1)
    assert.equal(sync, account + 1, `实际顺序：${ids.join(' → ')}`)
    assert.equal(blocklist, account + 2, `实际顺序：${ids.join(' → ')}`)
    assert.equal(ids[blocklist + 1], 'player_section')
})
