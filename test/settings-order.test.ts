import { test } from 'node:test'
import assert from 'node:assert/strict'
import './browser-stubs.js'
import { videoSettingsConfig, revealHiddenSkipUi, resetHiddenSkipUi } from '../src/config/settings-config'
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
test('「跳过片段 / AI 识别」两组：默认隐藏，揭示后展开且配置项仍在', () => {
    const section = (id: string) => videoSettingsConfig.find(item => item.id === id)
    const visibleOf = (id: string): unknown => {
        const visible = section(id)?.visible
        return typeof visible === 'function' ? visible({}) : visible
    }
    assert.equal(visibleOf('ai_section'), false)
    assert.equal(visibleOf('ai_identify_section'), false)
    // 隐藏只是不渲染：schema 与默认值必须保留，ConfigService 仍按 id 取值
    assert.ok(section('ai_section')?.items?.some(item => item.id === 'auto_skip'))
    assert.ok(section('ai_section')?.items?.some(item => item.id === 'progress_segment_tint'))
    assert.ok(section('ai_identify_section')?.items?.some(item => item.id === 'ai_auto_identify'))
    revealHiddenSkipUi()
    assert.equal(visibleOf('ai_section'), true)
    assert.equal(visibleOf('ai_identify_section'), true)
    // 关闭设置弹窗会复位：下次打开又是隐藏的
    resetHiddenSkipUi()
    assert.equal(visibleOf('ai_section'), false)
    assert.equal(visibleOf('ai_identify_section'), false)
})
