import { eventBus } from '@/core/event-bus'
import { storageService } from '@/services/storage.service'
import { LoggerService } from '@/services/logger.service'
import { SettingsDialogHost } from '@/components/settings-dialog'
import { elementSelectors } from '@/shared/element-selectors'
import { EVENT_NAMES } from '@/shared/constants'
import { createElementAndInsert, addEventListenerToElement, executeFunctionsSequentially, insertStyleToDocument, sanitizeHttpUrl } from '@/utils/common'
import { waitForCondition } from '@/utils/dom-wait'
import { bindSettingsUpdateBadge, syncSettingsUpdateBadge } from '@/features/update-badge'
import { regexps } from '@/shared/regexps'
import { getTemplates } from '@/shared/templates'
import { dynamicStyles } from '@/shared/styles/dynamic-page'
import { commentEnhanceFeatures } from './comment-enhance'
const logger = new LoggerService('DynamicModule')
const settingsComponent = new SettingsDialogHost()
/** 动态模块实例上下文（本对象字段 + 展开的 commentEnhanceFeatures） */
interface DynamicModuleContext {
    name: string
    userConfigs: Record<string, unknown>
    _cleanup: Array<() => void>
    _dynamicSidebarButtonInserted?: boolean
    preFunctions: () => Promise<void>
    registSettings: () => Promise<void>
    handleExecuteFunctionsSequentially: () => void
    insertSidebarButtons: () => Promise<void>
    changeCurrentHrefToVideoSubmissions: () => boolean | undefined
    /** 由 commentEnhanceFeatures 提供 */
    handleLoadComments: () => void
}
export default {
    name: 'dynamic',
    ...commentEnhanceFeatures,
    async install (this: DynamicModuleContext): Promise<void> {
        this._cleanup = []
        this._cleanup.push(eventBus.on(EVENT_NAMES.APP_READY, async () => {
            logger.info('动态模块｜已加载')
            await this.preFunctions()
        }))
    },
    async uninstall (this: DynamicModuleContext): Promise<void> {
        this._cleanup?.forEach(cleanup => cleanup())
        this._cleanup = []
        // 设置弹窗宿主：释放 Vue 实例与 resize/nav 监听（2026-10-23 审查发现）
        settingsComponent.destroy()
        document.getElementById('DynamicSettingsOpenButton')?.remove()
        document.getElementById('DynamicSettingsPopover')?.remove()
        insertStyleToDocument({ 'DynamicSettingStyle': '' })
    },
    async preFunctions (this: DynamicModuleContext): Promise<void> {
        this.userConfigs = await storageService.getAll('user') as Record<string, unknown>
        await this.registSettings()
        if (document.visibilityState === 'visible') {
            logger.info('标签页｜已激活')
            insertStyleToDocument({ 'DynamicSettingStyle': dynamicStyles.DynamicSetting })
            this.handleExecuteFunctionsSequentially()
        }
    },
    async registSettings (this: DynamicModuleContext): Promise<void> {
        await settingsComponent.init(this.userConfigs)
    },
    changeCurrentHrefToVideoSubmissions (this: DynamicModuleContext): boolean | undefined {
        const dynamic_video_link = this.userConfigs.dynamic_video_link as string | undefined
        // 若链接为空则跳过跳转，防止 location.href = '' 无限刷新
        if (!dynamic_video_link) {
            logger.warn('动态页｜「投稿视频」链接为空，跳过跳转，请重新设置')
            return false
        }
        const currentHref = location.href
        const indexLink = 'https://t.bilibili.com/pages/nav/index'
        if (
            currentHref === indexLink ||
            regexps.dynamic.newIndexLink.test(currentHref) ||
            regexps.dynamic.indexVoteLink.test(currentHref) ||
            regexps.dynamic.webVoteLink.test(currentHref) ||
            regexps.dynamic.indexLotteryLink.test(currentHref) ||
            regexps.dynamic.webLotteryLink.test(currentHref) ||
            regexps.dynamic.moreDataLink.test(currentHref) ||
            regexps.dynamic.DetailLink.test(currentHref) ||
            regexps.dynamic.TopicDetailLink.test(currentHref)
        ) {
            return false
        }
        // 跳转前收口协议：dynamic_video_link 来自配置（可被用户导入的配置文件覆盖），
        // 未校验时 javascript: / data: 会被浏览器执行（2026-10-23 审查发现）
        const safeLink = sanitizeHttpUrl(dynamic_video_link)
        if (!safeLink) {
            logger.warn('动态页｜「投稿视频」链接不是合法的 http(s) 地址，跳过跳转')
            return false
        }
        if (currentHref !== safeLink) {
            location.href = safeLink
        } else {
            logger.info('动态页｜已切换至投稿视频')
        }
    },
    async insertSidebarButtons (this: DynamicModuleContext): Promise<void> {
        const insert = () => {
            if (this._dynamicSidebarButtonInserted) return true
            const dynamicSidebar = elementSelectors.get('dynamicSidebar')
            if (!dynamicSidebar) return false
            const dynamicSettingsOpenButton = createElementAndInsert(getTemplates.dynamicSettingsOpenButton, dynamicSidebar, 'prepend') as Element
            bindSettingsUpdateBadge()
            syncSettingsUpdateBadge(dynamicSettingsOpenButton)
            const cleanup = addEventListenerToElement(dynamicSettingsOpenButton, 'click', async () => {
                await settingsComponent.openSettings()
            })
            this._cleanup.push(cleanup)
            this._dynamicSidebarButtonInserted = true
            logger.debug('侧边栏工具丨插入成功')
            return true
        }
        // 立即尝试一次；未命中则条件等待（选择器 wait + Observer 兜底），
        // 替代原先「wait(4s) + 6 次 sleep(1000)」的粗放轮询（P1-4.4）
        if (insert()) return
        await elementSelectors.wait('dynamicSidebar', 4000)
        if (insert()) return
        const stopWaiting = waitForCondition({
            probe: () => elementSelectors.get('dynamicSidebar'),
            onFound: () => insert(),
            timeout: 10000
        })
        this._cleanup.push(stopWaiting)
        logger.debug('动态页侧边栏未就绪，已挂起等待（最长 10s）')
    },
    handleExecuteFunctionsSequentially (this: DynamicModuleContext): void {
        const functions = [
            this.insertSidebarButtons,
            this.changeCurrentHrefToVideoSubmissions,
            this.handleLoadComments
        ]
        executeFunctionsSequentially(functions)
    }
}
