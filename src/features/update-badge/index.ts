/**
 * 设置入口的更新角标
 *
 * 首页、视频/番剧、动态页各有自己的设置按钮，但更新状态是全局的：抽到这里统一同步，
 * 避免每个页面各写一份选择器与事件订阅。
 */
import { eventBus } from '@/core/event-bus'
import { ConfigService } from '@/services/config.service'
import { updateService } from '@/services/update.service'
import { EVENT_NAMES } from '@/shared/constants'
import { shouldShowFeatureUpdateBadge } from '@/utils/update-policy'
import pkg from '../../../package.json' with { type: 'json' }
/** 角标类名（样式在 shared/styles/base.js，随首屏注入所有页面） */
export const SETTINGS_UPDATE_BADGE_CLASS = 'adj-has-feature-update'
/** 所有带脚本设置入口的按钮：首页悬浮按钮 + 视频/番剧/动态页侧栏按钮 */
const SETTINGS_BUTTON_SELECTOR = '.adj-palette-settings-btn, .bili-adjustment-icon.settings'
let bound = false
const isBadgeMode = async (): Promise<boolean> => await ConfigService.getValue('update_mode') !== 'popup'
/** 按当前提醒方式与待更新版本同步单个按钮的角标状态 */
export const syncSettingsUpdateBadge = async (button: Element | null | undefined): Promise<void> => {
    if (!button) return
    const show = shouldShowFeatureUpdateBadge(pkg.version, updateService.getPendingUpdateVersion()) && await isBadgeMode()
    button.classList.toggle(SETTINGS_UPDATE_BADGE_CLASS, show)
}
/** 重新同步页面上所有设置入口（切换提醒方式后立即生效） */
export const refreshSettingsUpdateBadges = (): void => {
    document.querySelectorAll(SETTINGS_BUTTON_SELECTOR).forEach(button => { void syncSettingsUpdateBadge(button) })
}
/** 更新检查可能在按钮插入之后才完成：挂一次事件，后续变更即时同步到现有按钮 */
export const bindSettingsUpdateBadge = (): void => {
    if (bound) return
    bound = true
    eventBus.on(EVENT_NAMES.UPDATE_AVAILABLE, refreshSettingsUpdateBadges)
    eventBus.on(EVENT_NAMES.CONFIG_CHANGED, (_ctx, payload) => {
        if ((payload as { key?: string } | undefined)?.key === 'update_mode') refreshSettingsUpdateBadges()
    })
}
