import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
/** 跨页角标：首页、视频/番剧、动态页三种按钮都要按同一个更新状态同步 */
const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    url: 'https://www.bilibili.com/'
})
const target = globalThis as unknown as Record<string, unknown>
target.window = dom.window
target.document = dom.window.document
target.Element = dom.window.Element
target.HTMLElement = dom.window.HTMLElement
target.Node = dom.window.Node
target.location = dom.window.location
const { SETTINGS_UPDATE_BADGE_CLASS, syncSettingsUpdateBadge, bindSettingsUpdateBadge } = await import('@/features/update-badge')
const { updateService } = await import('@/services/update.service')
const { ConfigService } = await import('@/services/config.service')
const { eventBus } = await import('@/core/event-bus')
const { EVENT_NAMES } = await import('@/shared/constants')
let pendingVersion: string | null = null
let updateMode = 'badge'
Object.defineProperty(updateService, 'getPendingUpdateVersion', {
    configurable: true,
    value: () => pendingVersion
})
const originalGetValue = ConfigService.getValue.bind(ConfigService)
Object.defineProperty(ConfigService, 'getValue', {
    configurable: true,
    value: async (key: string) => key === 'update_mode' ? updateMode : originalGetValue(key)
})
function makeButtons (): { home: Element, video: Element, dynamic: Element } {
    document.body.innerHTML = `
        <div class="adj-palette-settings-btn"></div>
        <div class="fixed-sidenav-storage-item bili-adjustment-icon settings"></div>
        <div class="bili-dyn-sidebar__btn bili-adjustment-icon settings"></div>
    `
    return {
        home: document.querySelector('.adj-palette-settings-btn')!,
        video: document.querySelector('.fixed-sidenav-storage-item.bili-adjustment-icon.settings')!,
        dynamic: document.querySelector('.bili-dyn-sidebar__btn.bili-adjustment-icon.settings')!
    }
}
test('角标模式下有待更新版本就给三类设置按钮加角标', async () => {
    const { home, video, dynamic } = makeButtons()
    updateMode = 'badge'
    pendingVersion = '9.0.0'
    for (const button of [home, video, dynamic]) await syncSettingsUpdateBadge(button)
    for (const button of [home, video, dynamic]) assert.equal(button.classList.contains(SETTINGS_UPDATE_BADGE_CLASS), true)
})
test('弹窗模式或无待更新时移除角标', async () => {
    const { home, video, dynamic } = makeButtons()
    for (const button of [home, video, dynamic]) button.classList.add(SETTINGS_UPDATE_BADGE_CLASS)
    updateMode = 'popup'
    pendingVersion = '9.0.0'
    for (const button of [home, video, dynamic]) await syncSettingsUpdateBadge(button)
    for (const button of [home, video, dynamic]) assert.equal(button.classList.contains(SETTINGS_UPDATE_BADGE_CLASS), false)
    updateMode = 'badge'
    pendingVersion = null
    for (const button of [home, video, dynamic]) await syncSettingsUpdateBadge(button)
    for (const button of [home, video, dynamic]) assert.equal(button.classList.contains(SETTINGS_UPDATE_BADGE_CLASS), false)
})
test('更新事件到达后批量补角标', async () => {
    const { home, video, dynamic } = makeButtons()
    updateMode = 'badge'
    pendingVersion = '9.0.0'
    bindSettingsUpdateBadge()
    await eventBus.emit(EVENT_NAMES.UPDATE_AVAILABLE)
    await new Promise(resolve => setTimeout(resolve, 0))
    for (const button of [home, video, dynamic]) assert.equal(button.classList.contains(SETTINGS_UPDATE_BADGE_CLASS), true)
})
