/**
 * 账号同步面板（DOM 版）
 *
 * 只在设置页「管理同步」里打开；不引入 Vue，避免把运行时拖进首屏。
 */
import { ConfigService } from '@/services/config.service'
import { enableSync, pairSync, pullSync, pushSync, getSyncState, disableSync } from '@/services/sync.service'
import { formatGeneratedPairCode } from '@/shared/sync-crypto'
import { enablePopoverLightDismiss } from '@/utils/common'
export interface AccountSyncPanelOptions {
    onClose?: () => void
    /** 从设置页进入时传 false，复用设置弹窗那层遮罩 */
    showOverlay?: boolean
}
export interface AccountSyncPanelHandle {
    show: () => void
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
}
const formatLast = (ts: number): string => {
    if (!ts) return '还没有同步记录'
    const diff = Date.now() - ts
    if (diff < 60_000) return '刚刚同步'
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前同步`
    return new Date(ts).toLocaleString()
}
export const createAccountSyncPanel = (options: AccountSyncPanelOptions = {}): AccountSyncPanelHandle => {
    const popover = el('div', 'adj-sync-popover')
    popover.setAttribute('popover', '')
    popover.setAttribute('aria-label', '账号同步')
    if (options.showOverlay === false) popover.setAttribute('data-adj-overlay', 'false')
    const header = el('div', 'adj-sync-header')
    const titleWrap = el('div', 'adj-sync-title-wrap')
    const back = el('button', 'adj-sync-back', '← 返回设置')
    back.type = 'button'
    back.addEventListener('click', () => popover.hidePopover())
    const title = el('strong', 'adj-sync-title', '账号同步')
    titleWrap.append(back, title)
    const close = el('button', 'adj-sync-close', '×')
    close.type = 'button'
    close.setAttribute('aria-label', '关闭')
    header.append(titleWrap, close)
    const body = el('div', 'adj-sync-body')
    const status = el('p', 'adj-sync-status', '')
    popover.append(header, body, status)
    document.body.appendChild(popover)
    let busy = false
    let generatedCode = ''
    let lightDismissCleanup: (() => void) | null = null
    const setStatus = (text: string, kind: 'info' | 'error' | 'ok' = 'info'): void => {
        status.textContent = text
        status.dataset.kind = kind
    }
    const button = (text: string, primary = false): HTMLButtonElement => {
        const node = el('button', primary ? 'adj-sync-btn primary' : 'adj-sync-btn', text)
        node.type = 'button'
        return node
    }
    const run = async (task: () => Promise<void>): Promise<void> => {
        if (busy) return
        busy = true
        popover.classList.add('is-busy')
        try {
            await task()
        } catch (error) {
            setStatus(error instanceof Error ? error.message : '同步失败，请稍后重试', 'error')
        } finally {
            busy = false
            popover.classList.remove('is-busy')
        }
    }
    const render = async (): Promise<void> => {
        body.replaceChildren()
        const state = await getSyncState()
        if (!state) {
            const intro = el('p', 'adj-sync-desc', '用当前 B 站账号作为同步标识。开启后设置和黑名单会加密上传，换电脑时用配对码接入。')
            const custom = el('input', 'adj-sync-input adj-sync-custom')
            custom.type = 'password'
            custom.placeholder = '配对码（可选，至少 12 位）'
            custom.autocomplete = 'new-password'
            custom.spellcheck = false
            const customHint = el('p', 'adj-sync-hint', '配对码至少 12 位；留空则自动生成一个。')
            const tip = el('p', 'adj-sync-tip', '配对码是解密同步数据的唯一凭证，请牢记或保存好；忘记后只能关闭同步重新开启。')
            const enable = button('开启同步', true)
            enable.addEventListener('click', () => void run(async () => {
                const customValue = custom.value
                const usesCustomCode = customValue.trim().length > 0
                const result = await enableSync(customValue)
                if (result.ok) {
                    generatedCode = formatGeneratedPairCode(result.state?.token, usesCustomCode)
                    await ConfigService.setValue('sync_enabled', true)
                    setStatus(result.message, 'ok')
                } else {
                    setStatus(result.needsPair ? '这个账号已有存档，请在下方输入配对码' : result.message, result.needsPair ? 'info' : 'error')
                }
                await render()
            }))
            const pairRow = el('div', 'adj-sync-row')
            const input = el('input', 'adj-sync-input')
            input.type = 'password'
            input.placeholder = '输入配对码'
            input.autocomplete = 'new-password'
            input.spellcheck = false
            const pair = button('配对')
            pair.addEventListener('click', () => void run(async () => {
                const result = await pairSync(input.value)
                if (result.ok) {
                    generatedCode = ''
                    await ConfigService.setValue('sync_enabled', true)
                    setStatus(result.message, 'ok')
                } else setStatus(result.message, 'error')
                await render()
            }))
            pairRow.append(input, pair)
            body.append(intro, custom, customHint, tip, enable, pairRow)
            return
        }
        const info = el('div', 'adj-sync-account')
        info.append(
            el('div', 'adj-sync-uid', `B 站 UID：${state.uid}`),
            el('div', 'adj-sync-last', formatLast(state.lastSyncAt))
        )
        const sync = button('立即同步', true)
        sync.addEventListener('click', () => void run(async () => {
            const pulled = await pullSync()
            const pushed = pulled.ok ? await pushSync() : pulled
            setStatus(pushed.message, pushed.ok ? 'ok' : 'error')
            await render()
        }))
        const code = generatedCode
        const codeBox = el('div', 'adj-sync-code')
        codeBox.append(
            el('div', 'adj-sync-code-label', '新配对码（只显示这一次）'),
            el('code', 'adj-sync-code-value', code),
            el('p', 'adj-sync-hint', '请现在牢记或保存好。关闭弹窗后不会再显示，忘记只能关闭同步重新开启。')
        )
        const tip = el('p', 'adj-sync-tip', '配对码是解密同步数据的唯一凭证，请牢记或保存好；忘记后只能关闭同步重新开启。')
        const off = button('关闭同步')
        off.addEventListener('click', () => void run(async () => {
            const result = await disableSync(false)
            await ConfigService.setValue('sync_enabled', false)
            setStatus(result.message, 'ok')
            await render()
        }))
        const remove = button('删除云端存档')
        remove.addEventListener('click', () => void run(async () => {
            if (!window.confirm('删除云端存档后，其他设备将无法再同步。确定删除？')) return
            const result = await disableSync(true)
            await ConfigService.setValue('sync_enabled', false)
            setStatus(result.message, 'ok')
            await render()
        }))
        body.append(info, tip, sync, ...(generatedCode ? [codeBox] : []), off, remove)
    }
    close.addEventListener('click', () => popover.hidePopover())
    popover.addEventListener('toggle', event => {
        if (event.newState === 'closed') {
            generatedCode = ''
            options.onClose?.()
        }
    })
    return {
        show: () => {
            if (!popover.isConnected) document.body.appendChild(popover)
            if (!popover.matches(':popover-open')) popover.showPopover()
            if (!lightDismissCleanup) {
                lightDismissCleanup = enablePopoverLightDismiss(popover, { showOverlay: options.showOverlay })
            }
            void render()
        }
    }
}
