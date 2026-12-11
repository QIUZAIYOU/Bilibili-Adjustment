/**
 * 隐藏分组展开 · 不闪屏探针
 *
 * 用法：ADJ_E2E_HEADLESS=1 node test/e2e/hidden-reveal.mjs
 *
 * 验证「标题连点 7 次展开隐藏分组」时弹窗始终留在文档里、逐帧都不空：
 * 旧实现是摘掉弹窗再重开，中间整屏会闪一下；新实现改成就地重建表单。
 */
import { launchBrowser, openWithUserscript, waitFor } from './harness.mjs'
const failures = []
const check = (label, ok, detail = '') => {
    console.log(`${ok ? '✔' : '✖'} ${label}${detail ? ' — ' + detail : ''}`)
    if (!ok) failures.push(label)
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const TITLE_CLICKS = 7
const browser = await launchBrowser()
const page = await openWithUserscript(browser, 'https://www.bilibili.com/', { config: {}, viewport: { width: 1600, height: 900 }})
try {
    await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('.adj-palette-settings-btn'))), { timeout: 30000, label: '首页设置按钮' })
    await page.evaluate(() => document.querySelector('.adj-palette-settings-btn')?.click())
    await waitFor(async () => page.evaluate(() => {
        const popover = document.querySelector('.adjustment-popover')
        return Boolean(popover) && popover.matches(':popover-open') && Boolean(document.querySelector('.adjustment-form .adjustment-section'))
    }), { timeout: 20000, label: '设置弹窗与分组' })
    await sleep(600)
    // 隐藏分组仍在 DOM 里，只是 display:none（导航 refresh 也按计算值判定）
    const before = await page.evaluate(() => ({
        sections: document.querySelectorAll('.adjustment-section').length,
        aiDisplay: (() => {
            const el = document.querySelector('.adjustment-section.ai_section')
            return el ? getComputedStyle(el).display : null
        })(),
        navHidden: Array.from(document.querySelectorAll('.adjustment-settings-nav-item'))
            .filter(item => item.textContent.trim() === '跳过片段')
            .map(item => item.classList.contains('is-hidden'))
    }))
    check('展开前：隐藏分组为 display:none', before.aiDisplay === 'none', `ai_section display=${String(before.aiDisplay)}（共 ${before.sections} 组）`)
    check('展开前：导航项「跳过片段」为 is-hidden', before.navHidden.length === 0 || before.navHidden.every(Boolean), JSON.stringify(before.navHidden))
    // 逐帧采样：只要有一帧弹窗脱离文档 / 不再是 open / 表单为空，就是闪屏
    await page.evaluate(() => {
        const popover = document.querySelector('.adjustment-popover')
        window.__adjFrames = { total: 0, detached: 0, notOpen: 0, emptyForm: 0, emptySamples: [], formIds: new Set() }
        const tick = () => {
            const stats = window.__adjFrames
            stats.total += 1
            if (!document.contains(popover)) stats.detached += 1
            else if (!popover.matches(':popover-open')) stats.notOpen += 1
            const form = popover.querySelector('.adjustment-form')
            const sections = form ? form.querySelectorAll('.adjustment-section').length : 0
            if (sections === 0) {
                stats.emptyForm += 1
                if (stats.emptySamples.length < 5) stats.emptySamples.push({ frame: stats.total, form: Boolean(form) })
            }
            if (form) stats.formIds.add(form.id)
            if (window.__adjFramesRunning) requestAnimationFrame(tick)
        }
        window.__adjFramesRunning = true
        requestAnimationFrame(tick)
    })
    // 连点标题 7 次（接近真人节奏）
    const tile = await page.$('.adjustment-popover-title')
    for (let i = 0; i < TITLE_CLICKS; i++) {
        await tile.click()
        await sleep(90)
    }
    await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('.adjustment-section.ai_section'))), { timeout: 15000, label: '隐藏分组出现' })
    await sleep(800)
    const frames = await page.evaluate(() => {
        window.__adjFramesRunning = false
        const stats = window.__adjFrames
        return { ...stats, formIds: Array.from(stats.formIds) }
    })
    check('逐帧采样有数据', frames.total > 10, `frames=${frames.total}`)
    check('展开过程中弹窗从未脱离文档（无空屏）', frames.detached === 0, `detached=${frames.detached}/${frames.total}`)
    check('展开过程中弹窗始终是 open 状态', frames.notOpen === 0, `notOpen=${frames.notOpen}`)
    check('展开过程中表单始终有内容（无空表单帧）', frames.emptyForm === 0, JSON.stringify(frames.emptySamples))
    check('挂载点没有被换掉', frames.formIds.length === 1 && frames.formIds[0] === 'VideoSettingsFormMount', JSON.stringify(frames.formIds))
    const after = await page.evaluate(() => {
        const popover = document.querySelector('.adjustment-popover')
        const nav = Array.from(document.querySelectorAll('.adjustment-settings-nav-item'))
        const skipNav = nav.find(item => item.textContent.trim() === '跳过片段')
        const ai = document.querySelector('.adjustment-section.ai_section')
        return {
            open: Boolean(popover?.matches(':popover-open')),
            formId: popover?.querySelector('.adjustment-form')?.id,
            aiDisplay: ai ? getComputedStyle(ai).display : null,
            aiHasControls: ai ? ai.querySelectorAll('.adjustment-section-content *').length : 0,
            skipNavHidden: skipNav ? skipNav.classList.contains('is-hidden') : null,
            pointerEvents: ['#app', '#bangumi-app', 'body'].map(selector => `${selector}=${document.querySelector(selector)?.style.pointerEvents || '(空)'}`).join(' '),
            scrollTop: popover?.scrollTop
        }
    })
    check('展开后：两组设置已显示', after.aiDisplay !== 'none' && after.aiHasControls > 0, `display=${String(after.aiDisplay)} controls=${after.aiHasControls}`)
    check('展开后：导航项「跳过片段」不再 is-hidden', after.skipNavHidden === false, String(after.skipNavHidden))
    check('展开后：弹窗仍打开、挂载点未变', after.open && after.formId === 'VideoSettingsFormMount', JSON.stringify({ open: after.open, formId: after.formId }))
    check('展开后：弹窗未被 pointer-events 锁死', after.pointerEvents !== 'none', String(after.pointerEvents))
    // 关闭后重开：隐藏分组应当再次消失（会话内状态只会被关闭重置）
    await page.evaluate(() => document.querySelector('.adjustment-popover')?.hidePopover())
    await sleep(600)
    check('关闭后弹窗已移除', await page.evaluate(() => !document.querySelector('.adjustment-popover')))
    await page.evaluate(() => document.querySelector('.adj-palette-settings-btn')?.click())
    await waitFor(async () => page.evaluate(() => {
        const popover = document.querySelector('.adjustment-popover')
        return Boolean(popover) && popover.matches(':popover-open') && Boolean(document.querySelector('.adjustment-form .adjustment-section'))
    }), { timeout: 20000, label: '重开设置弹窗' })
    await sleep(400)
    const reopened = await page.evaluate(() => {
        const ai = document.querySelector('.adjustment-section.ai_section')
        const skipNav = Array.from(document.querySelectorAll('.adjustment-settings-nav-item')).find(item => item.textContent.trim() === '跳过片段')
        return {
            aiDisplay: ai ? getComputedStyle(ai).display : null,
            skipNavHidden: skipNav ? skipNav.classList.contains('is-hidden') : null,
            pointerEvents: ['#app', '#bangumi-app', 'body'].map(selector => `${selector}=${document.querySelector(selector)?.style.pointerEvents || '(空)'}`).join(' ')
        }
    })
    check('重开后：隐藏分组再次隐藏', reopened.aiDisplay === 'none', `display=${String(reopened.aiDisplay)}`)
    check('重开后：导航项「跳过片段」重新 is-hidden', reopened.skipNavHidden === true, String(reopened.skipNavHidden))
    check('重开后：pointer-events 恢复为 none（弹窗内可交互）', reopened.pointerEvents.includes('=none'), reopened.pointerEvents)
} catch (error) {
    failures.push('异常：' + (error?.message || error))
    console.error(page.logs?.slice(-20).join('\n'))
} finally {
    await page.close().catch(() => {})
    await browser.close().catch(() => {})
}
if (failures.length) {
    console.error(`\n失败 ${failures.length} 项：${failures.join('、')}`)
    process.exit(1)
}
console.log('\n隐藏分组展开探针全部通过')
