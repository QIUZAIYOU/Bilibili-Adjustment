/** 账号同步入口：样式只在这里注入，设置页按钮懒加载打开 */
import { insertStyleToDocument } from '@/utils/common'
import { accountSyncStyles } from '@/shared/styles/account-sync'
import { createAccountSyncPanel } from './panel'
import type { AccountSyncPanelHandle } from './panel'
let panel: AccountSyncPanelHandle | null = null
let onCloseCallback: (() => void) | null = null
let stylesInjected = false
const ensureStyles = (): void => {
    if (stylesInjected) return
    stylesInjected = true
    insertStyleToDocument({ AccountSyncStyle: accountSyncStyles })
}
export const openAccountSyncPanel = (options: { onClose?: () => void, showOverlay?: boolean } = {}): void => {
    ensureStyles()
    onCloseCallback = options.onClose ?? null
    if (!panel) {
        panel = createAccountSyncPanel({
            showOverlay: options.showOverlay,
            onClose: () => {
                const callback = onCloseCallback
                onCloseCallback = null
                callback?.()
            }
        })
    }
    panel.show()
}
