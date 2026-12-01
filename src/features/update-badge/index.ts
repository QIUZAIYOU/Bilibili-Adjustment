/**
 * 设置入口的「功能级更新」角标
 *
 * 首页、视频/番剧、动态页各有自己的设置按钮，但更新状态是全局的：抽到这里统一同步，
 * 避免每个页面各写一份选择器与事件订阅。
 */
import { eventBus } from '@/core/event-bus'
import { updateService } from '@/services/update.service'
import { EVENT_NAMES } from '@/shared/constants'
import { shouldShowFeatureUpdateBadge } from '@/utils/update-policy'
import pkg from '../../../package.json' with { type: 'json' }
/** 角标类名（样式在 shared/styles/base.js，随首屏注入所有页面） */
export const SETTINGS_UPDATE_BADGE_CLASS = 'adj-has-feature-update'
/** 所有带脚本设置入口的按钮：首页悬浮按钮 + 视频/番剧/动态页侧栏按钮 */
const SETTINGS_BUTTON_SELECTOR = '.adj-palette-settings-btn, .bili-adjustment-icon.settings'
let bound = false
/** 按当前待更新版本同步单个按钮的角标状态 */
export const syncSettingsUpdateBadge = (button: Element | null | undefined): void => {
    if (!button) return
    button.classList.toggle(SETTINGS_UPDATE_BADGE_CLASS, shouldShowFeatureUpdateBadge(pkg.version, updateService.getPendingUpdateVersion()))
}
/** 更新检查可能在按钮插入之后才完成：挂一次事件，后续变更即时同步到现有按钮 */
export const bindSettingsUpdateBadge = (): void => {
    if (bound) return
    bound = true
    eventBus.on(EVENT_NAMES.UPDATE_AVAILABLE, () => {
        document.querySelectorAll(SETTINGS_BUTTON_SELECTOR).forEach(syncSettingsUpdateBadge)
    })
}
