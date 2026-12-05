/**
 * 基础样式（所有页面都要用，随首屏加载）
 *
 * 拆分为独立的 base / video / home / dynamic 四个模块，是为了**让页型专属 CSS 落到各自的异步 chunk**：
 * 之前 styles/index.js 静态引入了四个页型的样式表，导致首页也白白加载播放页/动态页的 CSS
 * （首屏 chunk 里约 28% 是与当前页型无关的样式，2026-10-23 审查发现）。
 *
 * 约定：
 * - 每页都要用的 → base.js（main.ts 引入）
 * - 页型专属的 → video-page.js / home-page.js / dynamic-page.js（对应模块引入）
 */
import { commonStyles } from './common'
export const baseStyles = {
    BilibiliAdjustment: generateBilibiliAdjustmentStyle(),
    BodyOverflowHidden: commonStyles.bodyOverflowHidden,
    ResetPlayerLayout: commonStyles.resetPlayerLayout,
    UnlockWebPlayer: commonStyles.unlockWebPlayer,
    FreezeHeaderAndVideoTitle: commonStyles.freezeHeaderAndVideoTitle,
    videoCommentDescription: commonStyles.videoCommentDescription,
    videoSettingsOpenButton: commonStyles.videoSettingsOpenButton
}
function generateBilibiliAdjustmentStyle () {
    return `
        /* 弹窗等比缩放系数（JS 写入，见 src/shared/ui-scale.ts）：
           1920 宽 = 1，4K 放大到 2；inv 是倒数，供 92vw/88vh 这类视口上限换算回去 */
        :root {
            --adj-ui-zoom: 1;
            --adj-ui-zoom-inv: 1;
        }
        /* ========== 滚动条 ========== */
        /* 悬停加宽由 JS 驱动（scrollbar-hover.js）：目标元素打 data 属性后逐帧重写宽度规则（伪元素不支持自定义属性与 transition） */
        ::-webkit-scrollbar {
            width: 8px !important;
            height: 8px !important;
        }
        ::-webkit-scrollbar-track {
            background: transparent !important;
        }
        ::-webkit-scrollbar-thumb {
            border-radius: 4px !important;
            background-color: var(--adj-scrollbar-thumb) !important;
            border: 2px solid transparent !important;
            background-clip: padding-box !important;
        }
        ::-webkit-scrollbar-thumb:hover {
            background-color: var(--adj-scrollbar-thumb-hover) !important;
        }
        ::-webkit-scrollbar-corner {
            background: transparent !important;
        }

        /* Firefox 不支持 ::-webkit-scrollbar，用标准属性提供同等配色（Firefox 128+ 支持）；
           scrollbar-color 会被弹窗内所有滚动容器继承，因此只作用于脚本自己的弹窗，不影响 B 站页面 */
        .adjustment-popover,
        .adjustment-dialog {
            scrollbar-width: thin;
            scrollbar-color: var(--adj-scrollbar-thumb) transparent;
        }

        /* ========== 弹窗容器 ========== */
        .adjustment-popover {
            position: fixed;
            inset: 0;
            margin: auto;
            box-sizing: border-box;
            padding: 0;
            width: 550px;            /* 整窗等比放大：内部全是写死的 px，zoom 一次性把字号/内距/图标一起放大，
               4K 下与 1080p 的视觉占比一致（max-height 要乘回倒数，否则 88vh 会被放大溢出） */
            zoom: var(--adj-ui-zoom, 1);
            max-height: calc(88vh * var(--adj-ui-zoom-inv, 1));
            border: none;
            border-radius: 16px;
            font-size: 14px;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
            overscroll-behavior: contain;
            background: var(--adj-bg-page);
            overflow-y: auto;
            overflow-x: hidden;
            color: var(--adj-text-primary);
            border: 1px solid var(--adj-border);
            box-shadow: var(--adj-shadow-dialog);
            animation: adjustment-popover-in 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        }

        /* 子弹窗（账号同步/黑名单）打开时父设置只做背景：压暗，交互由 inert 禁用 */
        .adjustment-popover.is-subdialog-open {
            opacity: 0.45;
            transition: opacity 0.2s ease;
        }

        /* 弹窗内不出现浏览器默认聚焦轮廓（深色底上呈白边）：
           脚本为建立焦点陷阱会主动 focus 弹窗容器（tabindex=-1），此时浏览器可能绘制
           默认 outline；统一去掉容器与内部可聚焦元素的 outline。
           脚本自绘的焦点样式（如自绘下拉的品牌色 ring、输入框的校验边框）不受影响。 */
        .adjustment-popover:focus,
        .adjustment-popover:focus-visible,
        .adjustment-popover *:focus,
        .adjustment-popover *:focus-visible,
        .adjustment-dialog:focus,
        .adjustment-dialog:focus-visible,
        .adjustment-dialog *:focus,
        .adjustment-dialog *:focus-visible {
            outline: none;
        }

        /* 浏览器自动填充会以内建 UA 样式覆盖输入框背景与文字色
           （input:-internal-autofill-selected { background-color: … !important }），
           与主题配色冲突。用 inset box-shadow 顶掉背景 + 超长 transition 延缓背景重绘，
           并显式设置文字填充色，使自动填充后的输入框仍遵循主题。 */
        input:-webkit-autofill,
        input:-webkit-autofill:hover,
        input:-webkit-autofill:focus,
        input:-webkit-autofill:active {
            -webkit-box-shadow: 0 0 0 1000px var(--adj-bg-surface) inset !important;
            box-shadow: 0 0 0 1000px var(--adj-bg-surface) inset !important;
            -webkit-text-fill-color: var(--adj-text-primary) !important;
            caret-color: var(--adj-text-primary);
            transition: background-color 9999s ease-in-out 0s !important;
        }

        /* popover 关闭态的隐藏依赖 UA 样式 [popover]:not(:popover-open) { display: none }，
        该规则无 !important，任何作者级 display 设置（例如弹窗元素上直接写 display: flex）
        都会覆盖它导致关闭后弹窗仍可见；必须以 !important 显式兜底，
        弹窗元素上切勿再直接设置 display，如确需 flex 布局应改用内部容器 */
        .adjustment-popover:not(:popover-open) {
            display: none !important;
        }

        /* 入场只做透明度淡入：原实现为 scale(0.96) + translateY(10px)，当设置项增多、弹窗变高后，
           该变换会在打开瞬间造成最多约二十余像素的整体位移（高 800px 时 0.96 的缩放即带来 ~16px
           偏移），会被误判成「悬停开关时开关下移」。淡入不改变任何几何尺寸。 */
        @keyframes adjustment-popover-in {
            from {
                opacity: 0;
            }
            to {
                opacity: 1;
            }
        }

        /* 禁用 UA 默认 backdrop（它天生不接收指针事件，导致穿透），改用真实 DOM 遮罩 */
        .adjustment-popover::backdrop {
            display: none;
        }

        /* 真实 DOM 遮罩：插入在弹窗同级前面，拦截所有指针事件 */
        .adjustment-popover-overlay {
            position: fixed;
            inset: 0;
            z-index: var(--adj-z-overlay);
            background: var(--adj-bg-scrim);
            backdrop-filter: blur(2px);
            -webkit-backdrop-filter: blur(2px);
            pointer-events: auto;
            animation: adjustment-overlay-in 0.2s ease;
        }

        @keyframes adjustment-overlay-in {
            from { opacity: 0; }
            to { opacity: 1; }
        }

        .adjustment-popover {
            z-index: var(--adj-z-popover);
        }

        /* ========== 弹窗头部 ========== */
        .adjustment-popover-header {
            position: sticky;
            top: 0;
            z-index: var(--adj-z-header);
            padding: 24px 28px 20px;
            background: var(--adj-bg-page);
            border-bottom: 1px solid var(--adj-border);
        }

        .adjustment-popover-header-top {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
        }

        .adjustment-popover-version-wrap {
            position: relative;
            display: flex;
            flex-direction: column;
            align-items: flex-end;
            flex-shrink: 0;
        }

        .adjustment-popover-version {
            font-size: 11px;
            color: var(--adj-text-disabled);
            background: var(--adj-bg-surface);
            padding: 3px 10px;
            border-radius: 9999px;
            font-weight: 500;
            letter-spacing: 0.3px;
            border: 1px solid var(--adj-border);
            cursor: pointer;
            user-select: none;
        }

        .adjustment-popover-version:hover {
            color: var(--adj-text-soft);
            border-color: var(--adj-border-hover);
        }

        /* 只有「有待处理更新」（有新版本 / 内容补丁可更新）才把版本号染成成功色：
           默认必须是灰底灰边 —— 已经是最新版本却还绿着，会被误读成"还有更新" */
        .adjustment-popover-version.has-update {
            color: var(--adj-success);
            border-color: var(--adj-success);
        }

        .adjustment-popover-version.has-update:hover {
            background: var(--adj-bg-surface-hover);
            color: var(--adj-success);
            border-color: var(--adj-success);
        }

        /* 有新版本时常驻提示：用主题成功色（绿）区别于「检查中/已是最新」等临时状态 */
        .adjustment-popover-version-status.has-update {
            color: var(--adj-success);
            font-weight: 500;
            text-align: center;
        }

        .adjustment-popover-version-status {
            position: absolute;
            top: 100%;
            /* 以版本号（wrap 的唯一宽来源）中心为基准居中：右边缘贴 50% 再回移半宽，
               否则文字比徽章宽时会整段向左溢出、看着像没对齐 */
            right: 50%;
            transform: translateX(50%);
            margin-top: 4px;
            white-space: nowrap;
            font-size: 11px;
            color: var(--adj-text-soft);
            line-height: 1.4;
            text-align: right;
            opacity: 1;
            transition: opacity 0.3s ease;
        }

        .adjustment-popover-version-status.hidden {
            opacity: 0;
            pointer-events: none;
        }

        .adjustment-popover-version-status.update {
            color: var(--adj-warning);
        }

        .adjustment-popover-version-status.error {
            color: var(--adj-danger);
        }

        .adjustment-popover-title {
            font-weight: 700;
            font-size: 22px;
            color: var(--adj-text-strong);
            letter-spacing: -0.3px;
            line-height: 1.3;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .adjustment-popover-subtitle {
            font-size: 12px;
            margin-top: 6px;
            color: var(--adj-text-muted);
            font-weight: 400;
            line-height: 1.5;
        }

        /* ========== 推荐横幅 ========== */
        .adjustment-recommend {
            margin: 20px 28px;
            padding: 12px 16px;
            border: 1px solid var(--adj-border);
            border-radius: 8px;
            background: var(--adj-bg-surface);
            font-size: 12px;
            color: var(--adj-text-muted);
            display: flex;
            align-items: center;
            gap: 8px;
            line-height: 1.5;
        }

        .adjustment-recommend::before {
            content: '💡';
            font-size: 14px;
            flex-shrink: 0;
        }

        .adjustment-recommend a {
            color: var(--adj-brand);
            text-decoration: none;
            font-weight: 500;
            transition: all 0.15s ease;
            white-space: nowrap;
        }

        .adjustment-recommend a:hover {
            color: var(--adj-brand-hover);
            text-decoration: underline;
        }

        /* ========== 表单区域 ========== */
        .adjustment-form {
            display: flex;
            flex-direction: column;
            gap: 20px;
            padding: 0 28px 28px;
        }

        /* ========== 设置分组 ========== */
        .adjustment-section {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }

        .adjustment-section-title {
            margin-bottom: 10px;
            font-size: 16px;
            font-weight: 700;
            color: var(--adj-text-strong);
            padding: 0 0 10px 0;
            border-bottom: 2px solid var(--adj-brand);
            display: flex;
            align-items: center;
            gap: 10px;
            line-height: 1.3;
        }

        .adjustment-section-title::before {
            content: '';
            width: 4px;
            height: 18px;
            background: linear-gradient(180deg, var(--adj-brand) 0%, var(--adj-brand-hover) 100%);
            border-radius: 2px;
            flex-shrink: 0;
        }

        .adjustment-section-content {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }

        /* 紧凑网格布局：用于日志配置等一行多个开关 */
        .adjustment-section-content.compact-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 10px;
        }

        .adjustment-section-content.compact-grid .adjustment-setting-item.inline-checkbox {
            padding: 20px 12px;
        }

        /* ========== 设置项包装器 ========== */
        .adjustment-setting-item-wrapper {
            width: 100%;
            display: block;
        }

        /* ========== 设置项卡片 ========== */
        .adjustment-setting-item {
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 16px 20px;
            border-radius: 10px;
            background: var(--adj-bg-surface);
            border: 1px solid transparent;
            /* 只过渡外观属性：transition: all 会把任何属性变化都做成动画，易产生意外位移 */
            transition: border-color 0.15s ease, background-color 0.15s ease;
        }

        .adjustment-setting-item:hover {
            border-color: var(--adj-border-hover);
            background: var(--adj-bg-surface-hover);
        }

        /* 设置项主体：标签+控制 横向排列 */
        .adjustment-setting-main {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 20px;
            min-height: 32px;
        }

        /* 设置项信息区 */
        .adjustment-setting-info {
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .adjustment-setting-label {
            display: flex;
            align-items: center;
            font-size: 14px;
            color: var(--adj-text-primary);
            font-weight: 500;
            line-height: 1.4;
            word-wrap: break-word;
            overflow-wrap: break-word;
        }

        .adjustment-setting-desc {
            font-size: 12px;
            color: var(--adj-text-muted);
            line-height: 1.5;
        }

        .adjustment-setting-status {
            font-size: 13px;
            color: var(--adj-text-secondary);
            line-height: 1.5;
            text-align: right;
            white-space: nowrap;
        }

        /* 设置项控制区 */
        .adjustment-setting-control {
            flex-shrink: 0;
            display: flex;
            align-items: center;
            gap: 12px;
        }

        /* ========== 开关组件 ========== */
        .adjustment-switch {
            position: relative;
            width: 48px;
            height: 26px;
            border-radius: 13px;
            background: var(--adj-switch-track);
            cursor: pointer;
            transition: background-color 0.2s ease;
            flex-shrink: 0;
            -webkit-tap-highlight-color: transparent;
        }

        .adjustment-switch:hover {
            background: var(--adj-switch-track-hover);
        }

        .adjustment-switch.on {
            background: var(--adj-brand);
        }

        .adjustment-switch.on:hover {
            background: var(--adj-brand-hover);
        }

        .adjustment-switch input {
            position: absolute;
            /* 必须显式给出偏移：绝对定位元素不写 top/left 时会退回 static position，
               该位置由行盒决定，任何行内布局微变（hover 重排、滚动条加宽等）都会让它莫名偏移
               —— 这正是「开关 input 会下移几个像素、而带显式 top 的 knob 不动」的原因 */
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            margin: 0;
            padding: 0;
            opacity: 0;
            cursor: pointer;
            z-index: 2;
        }

        .adjustment-switch-knob {
            position: absolute;
            top: 2px;
            left: 2px;
            width: 22px;
            height: 22px;
            border-radius: 50%;
            background: var(--adj-on-brand);
            transition: left 0.3s cubic-bezier(0.68, -0.55, 0.265, 1.55);
            box-shadow: var(--adj-shadow-sm);
            pointer-events: none;
        }

        .adjustment-switch.on .adjustment-switch-knob {
            left: 24px;
        }

        /* ========== 子设置项容器 ========== */
        /* ========== 设置分组导航 ========== */
        /* 漂浮在弹窗左侧外侧（不占设置内容宽度）：弹窗固定 550px 宽且水平居中，
           故右边缘贴在弹窗左边缘外 12px 处 */
        .adjustment-settings-nav {
            position: fixed;
            /* top 由脚本按弹窗头部下边框实测对齐（这里只是脚本未接手时的兜底值） */
            top: 16vh;
            /* 275px = 弹窗基础宽 550/2，需随 zoom 同比放大（导航挂在 body、不被 zoom） */
            right: calc(50% + (275px * var(--adj-ui-zoom, 1)) + 10px);
            display: flex;
            flex-direction: column;
            gap: 2px;
            max-height: 70vh;
            overflow-y: auto;
            padding: 6px;
            background: var(--adj-bg-surface);
            border: 1px solid var(--adj-border);
            border-radius: 10px;
            box-shadow: var(--adj-shadow-dialog);
            z-index: var(--adj-z-popover);
        }

        .adjustment-settings-nav.is-closed {
            display: none;
        }

        .adjustment-settings-nav-item {
            padding: 6px 12px;
            border: none;
            border-radius: 6px;
            background: transparent;
            color: var(--adj-text-secondary);
            font-size: 12px;
            text-align: left;
            white-space: nowrap;
            cursor: pointer;
        }

        .adjustment-settings-nav-item:hover {
            background: var(--adj-bg-page);
            color: var(--adj-text-primary);
        }

        .adjustment-settings-nav-item.is-active {
            background: var(--adj-brand);
            color: var(--adj-on-brand);
        }

        /* 该分组的 section 当前不可见（开关未开启）时，导航项一并隐藏 */
        .adjustment-settings-nav-item.is-hidden {
            display: none;
        }

        /* 视口放不下（弹窗左侧空间不足）时隐藏，避免挤出屏幕 */
        @media (max-width: 900px) {
            .adjustment-settings-nav {
                display: none;
            }
        }

        .adjustment-setting-children {
            display: flex;
            gap: 12px;
            padding: 12px;
            background: var(--adj-bg-page);
            border-radius: 8px;
            border: 1px solid var(--adj-border);
            overflow-x: auto;
        }

        .adjustment-setting-children .adjustment-setting-item {
            flex: 1 1 auto;
            min-width: 140px;
            padding: 12px 16px;
            margin: 0;
        }

        /* 三级及以上子项容器：不再嵌套卡片（卡片套卡片会边框叠内边距、视觉拥挤），
           改用左侧竖线表示层级，背景透明、缩进收窄 */
        .adjustment-setting-children .adjustment-setting-children {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
            padding: 4px 0 4px 12px;
            background: transparent;
            border: none;
            border-left: 2px solid var(--adj-border-strong);
            border-radius: 0;
            overflow-x: visible;
        }

        /* ========== 紧凑开关项（用于日志等） ========== */
        .adjustment-setting-item.inline-checkbox {
            flex-direction: row;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 12px 16px;
            min-height: auto;
        }

        .adjustment-setting-item.inline-checkbox .adjustment-setting-label {
            font-size: 13px;
        }

        /* ========== 输入框 ========== */
        .adjustment-input {
            flex: 1;
            min-width: 0;
            box-sizing: border-box;
            padding: 8px 12px;
            border: 1px solid var(--adj-border);
            border-radius: 8px;
            background: var(--adj-bg-page);
            color: var(--adj-text-primary);
            font-size: 14px;
            outline: none;
            transition: all 0.15s ease;
            height: 36px;
            line-height: 1;
        }

        .adjustment-input:focus {
            border-color: var(--adj-brand);
            box-shadow: var(--adj-shadow-ring);
        }

        .adjustment-input::placeholder {
            color: var(--adj-text-faint);
        }

        /* ========== 下拉选择框 ========== */
        .adjustment-select {
            position: relative;
            flex: 1;
        }

        .adjustment-select select {
            width: 100%;
            height: 36px;
            padding: 0 32px 0 12px;
            border: 1px solid var(--adj-border);
            border-radius: 8px;
            background: var(--adj-bg-page);
            color: var(--adj-text-primary);
            font-size: 14px;
            outline: none;
            transition: all 0.15s ease;
            appearance: none;
            -webkit-appearance: none;
            -moz-appearance: none;
            cursor: pointer;
        }

        .adjustment-select select:focus {
            border-color: var(--adj-brand);
            box-shadow: var(--adj-shadow-ring);
        }

        .adjustment-select select option {
            background: var(--adj-bg-surface);
            color: var(--adj-text-primary);
            padding: 8px;
        }

        .adjustment-select::after {
            content: '';
            position: absolute;
            right: 12px;
            top: 50%;
            transform: translateY(-50%);
            width: 0;
            height: 0;
            border-left: 4px solid transparent;
            border-right: 4px solid transparent;
            border-top: 5px solid var(--adj-text-disabled);
            pointer-events: none;
        }

        /* ========== 单选按钮组 ========== */
        .adjustment-radio-group {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            align-items: center;
        }

        .adjustment-radio-item {
            display: flex;
            align-items: center;
            gap: 6px;
            cursor: pointer;
            padding: 6px 10px;
            border-radius: 6px;
            transition: all 0.15s ease;
            white-space: nowrap;
        }

        .adjustment-radio-item:hover {
            background: var(--adj-bg-surface-hover);
        }

        .adjustment-radio-item input[type="radio"] {
            width: 18px;
            height: 18px;
            margin: 0;
            cursor: pointer;
            accent-color: var(--adj-brand);
            flex-shrink: 0;
        }

        .adjustment-radio-item span {
            color: var(--adj-text-muted);
            font-size: 14px;
        }

        /* ========== 提示图标 ========== */
        .adjustment-tips-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 16px;
            height: 16px;
            cursor: help;
            margin-left: 6px;
            vertical-align: middle;
            flex-shrink: 0;
            color: var(--adj-brand);
            transition: all 0.15s ease;
        }

        .adjustment-tips-icon:hover {
            color: var(--adj-brand-hover);
            filter: drop-shadow(0 0 4px rgba(var(--adj-brand-rgb), 0.5));
        }

        .adjustment-tips-icon svg {
            width: 100%;
            height: 100%;
        }

        /* ========== Tooltip ========== */
        .adjustment-tooltip {
            position: fixed;
            z-index: var(--adj-z-tooltip);
            pointer-events: none;
            opacity: 0;
            transform: translateY(4px);
            transition: opacity 0.2s ease, transform 0.2s ease;
            max-width: 320px;
            padding: 10px 14px;
            border-radius: 8px;
            background: var(--adj-bg-tooltip);
            color: var(--adj-text-secondary);
            font-size: 13px;
            line-height: 1.6;
            border: 1px solid var(--adj-border);
            box-shadow: var(--adj-shadow-float);
            word-wrap: break-word;
            overflow-wrap: break-word;
        }

        .adjustment-tooltip a {
            color: var(--adj-brand);
            text-decoration: underline;
        }

        .adjustment-tooltip a:hover {
            color: var(--adj-brand-hover);
        }

        /* ========== 按钮组 ========== */
        .adjustment-buttonGroup {
            display: flex;
            align-items: center;
            justify-content: flex-end;
            gap: 12px;
            padding: 20px 28px;
            border-top: 1px solid var(--adj-border);
            background: var(--adj-bg-page);
            position: sticky;
            bottom: 0;
        }

        /* 统一本弹窗按钮组内按钮的高度基准：带边框的 danger/info 与无边框按钮相差 1px 边框，
           会让个别按钮看起来偏一行（垂直未对齐），这里统一盒模型与高度并清掉额外外边距 */
        .skip-manager-dialog .adjustment-buttonGroup .adjustment-button {
            height: 32px;
            box-sizing: border-box;
            margin: 0;
        }

        /* ========== 按钮 ========== */
        .adjustment-button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
            margin: 0;
            /* 审查 W2：底栏按钮已改为 <button> 以支持键盘操作，这里抹掉 UA 默认外观 */
            background: transparent;
            color: inherit;
            font-family: inherit;
            padding: 8px 16px;
            outline: none;
            border: 1px solid transparent;
            border-radius: 8px;
            text-align: center;
            white-space: nowrap;
            font-weight: 500;
            font-size: 14px;
            line-height: 1;
            cursor: pointer;
            transition: all 0.15s ease;
            height: 36px;
            -webkit-appearance: none;
            user-select: none;
        }

        .adjustment-button:active {
            transform: scale(0.97);
        }

        .adjustment-button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .adjustment-button.primary {
            background: var(--adj-brand);
            color: var(--adj-on-brand);
        }

        .adjustment-button.primary:hover {
            background: var(--adj-brand-hover);
            box-shadow: var(--adj-shadow-glow);
        }

        .adjustment-button.secondary {
            background: var(--adj-bg-surface);
            color: var(--adj-text-primary);
            border-color: var(--adj-border);
        }

        .adjustment-button.secondary:hover {
            background: var(--adj-bg-surface-hover);
            border-color: var(--adj-border-hover);
        }

        .adjustment-button.danger {
            background: rgba(var(--adj-danger-rgb), 0.15);
            border: 1px solid rgba(var(--adj-danger-rgb), 0.3);
            color: var(--adj-danger);
        }

        .adjustment-button.danger:hover {
            background: rgba(var(--adj-danger-rgb), 0.25);
        }

        /* 更新说明内容（update 弹窗组件作用域）：版本徽章 + 内容卡片 */
        .update-dialog .adjustment-update-contents {
            list-style: none;
            margin: 14px 0 0;
            padding: 0;
            display: flex;
            flex-direction: column;
            gap: 8px;
            /* 弹窗根带 zoom，视口上限乘回倒数 */
            max-height: calc(46vh * var(--adj-ui-zoom-inv, 1));
            overflow-y: auto;
        }

        .update-dialog .adjustment-update-item {
            display: flex;
            align-items: flex-start;
            gap: 10px;
            padding: 10px 12px;
            border: 1px solid var(--adj-border-strong);
            border-radius: 10px;
            background: var(--adj-bg-surface);
        }

        .update-dialog .adjustment-update-item.is-latest {
            border-color: rgba(var(--adj-brand-rgb), 0.5);
            background: rgba(var(--adj-brand-rgb), 0.08);
        }

        .update-dialog .adj-update-ver {
            flex-shrink: 0;
            font-family: monospace;
            font-size: 12px;
            font-weight: 600;
            line-height: 1.7;
            padding: 5px 6px;
            margin-right: 5px;
            border-radius: 6px;
            background: rgba(var(--adj-brand-rgb), 0.15);
            color: var(--adj-brand);
        }

        .update-dialog .adjustment-update-item.is-latest .adj-update-ver {
            background: var(--adj-brand);
            color: var(--adj-on-brand);
        }

        .update-dialog .adj-update-desc {
            flex: 1;
            min-width: 0;
            font-size: 13px;
            line-height: 1.7;
            color: var(--adj-text-secondary);
            word-break: break-word;
        }

        /* 设置弹窗开着时点版本号：更新提示改为贴着版本号的小卡片（而不是再开一个同尺寸模态叠上去）。
           外壳只负责定位（固定定位 + 宽度跟缩放走），视觉卡片放在内层并应用 zoom，
           这样卡片内部字号/间距与弹窗同一套比例，4K 下不会显得过小。 */
        .adj-update-card {
            position: fixed;
            inset: auto;
            margin: 0;
            padding: 0;
            border: 0;
            background: transparent;
            overflow: visible;
            width: calc(360px * var(--adj-ui-zoom, 1));
        }

        .adj-update-card::backdrop {
            background: transparent;
        }

        .adj-update-card-inner {
            zoom: var(--adj-ui-zoom, 1);
            box-sizing: border-box;
            width: 360px;
            max-height: calc(62vh * var(--adj-ui-zoom-inv, 1));
            overflow: hidden;
            display: flex;
            flex-direction: column;
            gap: 10px;
            padding: 14px 16px 12px;
            border: 1px solid var(--adj-border-strong);
            border-radius: 14px;
            background: var(--adj-bg-page);
            color: var(--adj-text-primary);
            box-shadow: var(--adj-shadow-dialog);
            animation: adjustment-popover-in 0.18s cubic-bezier(0.16, 1, 0.3, 1);
        }

        .adj-update-card-header {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .adj-update-card-title {
            font-size: 15px;
            font-weight: 600;
            line-height: 1.5;
            color: var(--adj-text-strong);
        }

        .adj-update-card-sub {
            font-size: 12px;
            line-height: 1.5;
            color: var(--adj-text-soft);
        }

        .adj-update-card-body {
            flex: 1 1 auto;
            min-width: 0;
            min-height: 0;
            overflow-y: auto;
        }

        .adj-update-card-actions {
            flex: none;
            display: flex;
            justify-content: flex-end;
            gap: 8px;
            padding-top: 10px;
        }

        /* 面板根节点是 .adjustment-form（设置弹窗里靠它提供 28px 侧内距），卡片自身已有内距，
           再叠一层会让「当前版本 / 更新项」比标题多缩进 28px —— 这里清零，与标题左对齐 */
        .adj-update-card .adjustment-form {
            padding: 0;
            gap: 10px;
        }

        .adj-update-card .adjustment-form-item {
            padding: 0;
        }

        .adj-update-card .adjustment-version {
            display: flex;
            flex-direction: column;
            gap: 2px;
            font-size: 12px;
            line-height: 1.6;
            color: var(--adj-text-secondary);
        }

        .adj-update-card .adjustment-update-contents {
            max-height: calc(26vh * var(--adj-ui-zoom-inv, 1));
            margin: 8px 0 0;
        }

        /* ========== 自定义确认弹窗 ========== */
        .adjustment-confirm-overlay {
            position: fixed;
            inset: 0;
            z-index: var(--adj-z-overlay);
            background: var(--adj-bg-scrim);
            backdrop-filter: blur(2px);
            display: flex;
            align-items: center;
            justify-content: center;
            animation: fadeIn 0.15s ease;
        }

        /* 以原生 popover（top layer）承载时，覆盖 UA 默认的 fit-content 居中为全屏遮罩 */
        .adjustment-confirm-overlay[popover] {
            width: 100vw;
            height: 100vh;
            margin: 0;
            padding: 0;
            border: none;
            border-radius: 0;
            overflow: auto;
        }

        .adjustment-confirm-overlay[popover]::backdrop {
            background: transparent;
        }

        .adjustment-confirm-dialog {
            /* 确认框同样跟随弹窗缩放（覆盖层不缩放，否则遮罩边缘会露白） */
            zoom: var(--adj-ui-zoom, 1);
            background: var(--adj-bg-surface);
            border: 1px solid var(--adj-border-strong);
            border-radius: 12px;
            padding: 24px;
            min-width: 300px;
            max-width: 400px;
            box-shadow: var(--adj-shadow-float);
        }

        .adjustment-confirm-msg {
            color: var(--adj-text-secondary);
            font-size: 14px;
            line-height: 1.6;
            margin-bottom: 20px;
        }

        .adjustment-confirm-btns {
            display: flex;
            gap: 10px;
            justify-content: flex-end;
        }

        .adjustment-confirm-btns .adjustment-button {
            min-width: 72px;
        }

        .adjustment-confirm-dialog.overwrite-select {
            width: min(480px, 82vw);
            max-width: 480px;
        }

        .adjustment-confirm-msg b {
            color: var(--adj-brand);
            font-size: 15px;
        }

        .ow-hint {
            color: var(--adj-text-soft);
            font-size: 12px;
            margin-top: 6px;
            line-height: 1.7;
        }

        .ow-list {
            max-height: 240px;
            overflow-y: auto;
            margin: 12px 0 4px;
            display: flex;
            flex-direction: column;
            gap: 6px;
        }

        .ow-item {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 6px 10px;
            border-radius: 6px;
            background: var(--adj-bg-hover);
            border: 1px solid var(--adj-border-subtle);
            cursor: pointer;
            font-size: 13px;
            color: var(--adj-text-secondary);
        }

        .ow-item:hover {
            background: var(--adj-bg-hover);
        }

        .ow-item input {
            accent-color: var(--adj-brand);
            flex-shrink: 0;
            cursor: pointer;
        }

        .ow-time {
            font-family: monospace;
            font-size: 12px;
            background: var(--adj-bg-hover);
            padding: 2px 8px;
            border-radius: 4px;
            color: var(--adj-text-strong);
            flex-shrink: 0;
        }

        .ow-summary {
            color: var(--adj-text-soft);
            font-size: 12px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        /* ========== 通用加载态（iframe 弹窗骨架屏） ========== */
        /* 用法：把 .adj-loading-overlay 作为「定位父容器」（通常给页面内容区加 position:relative）的最后一个子元素，
           内容区加载完成后加上 .adj-loading-overlay-hidden 揭开（首页视频预览、UP 主空间弹窗共用） */
        .adj-loading-overlay {
            position: absolute;
            inset: 0;
            z-index: var(--adj-z-popover);
            background: var(--adj-bg-page);
            transition: var(--adj-motion-normal);
        }
        .adj-loading-overlay-hidden {
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
        }
        /* 骨架屏：一块「画面」+ 一条「底部控制条」（高度对齐播放器控制条），整体扫光 */
        .adj-loading-skeleton {
            position: absolute;
            inset: var(--adj-space-lg);
            display: flex;
            flex-direction: column;
            gap: var(--adj-space-md);
        }
        .adj-loading-skeleton-screen {
            flex: 1 1 auto;
            border-radius: var(--adj-radius-lg);
        }
        .adj-loading-skeleton-bar {
            flex: none;
            height: 44px;
            border-radius: var(--adj-radius-sm);
        }
        .adj-loading-skeleton-screen,
        .adj-loading-skeleton-bar {
            background: linear-gradient(90deg, var(--adj-bg-surface) 25%, var(--adj-bg-surface-hover) 37%, var(--adj-bg-surface) 63%);
            background-size: 400% 100%;
            animation: adj-loading-sweep 1.4s ease-in-out infinite;
        }
        @keyframes adj-loading-sweep {
            from { background-position: 100% 50%; }
            to { background-position: 0 50%; }
        }
        /* 骨架屏之上：转圈 + 文案（居中） */
        .adj-loading-status {
            position: absolute;
            inset: 0;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: var(--adj-space-sm);
            color: var(--adj-text-secondary);
            font-size: var(--adj-font-base);
        }
        .adj-loading-spinner {
            width: 24px;
            height: 24px;
            border: 2px solid var(--adj-border-strong);
            border-top-color: var(--adj-brand);
            border-radius: 50%;
            animation: adj-loading-spin 0.8s linear infinite;
        }
        @keyframes adj-loading-spin {
            to { transform: rotate(360deg); }
        }
        /* 空间页骨架屏：按**弹窗里处理过**的版式搭，而不是空间页原版 ——
           原版头图 200px，但弹窗里站点头部已隐藏、#app 上移 107px，故头图只露出下沿 200-107=93px；
           信息行 73px 压在这 93px 的下沿，导航条 64px 紧接其后，内容区与导航条之间原有 30px 间距，
           左右留白 60px、卡片 5 列 —— 都按处理后的实测版式来（注意：本文件在模板字符串里，注释中不能出现反引号） */
        .adj-loading-space {
            position: absolute;
            inset: 0;
            overflow: hidden;
        }
        .adj-loading-space-banner {
            height: 93px;
        }
        .adj-loading-space-info {
            display: flex;
            align-items: center;
            gap: var(--adj-space-md);
            height: 73px;
            margin-top: -73px;
            padding: 0 60px;
        }
        .adj-loading-space-avatar {
            flex: none;
            width: 64px;
            height: 64px;
            border-radius: var(--adj-radius-full);
        }
        .adj-loading-space-line {
            height: 14px;
            border-radius: var(--adj-radius-xs);
        }
        .adj-loading-space-line-name {
            width: 180px;
        }
        .adj-loading-space-line-sub {
            width: 120px;
            height: 12px;
        }
        .adj-loading-space-nav {
            display: flex;
            align-items: center;
            gap: var(--adj-space-xl);
            height: 64px;
            padding: 0 60px;
        }
        .adj-loading-space-nav span {
            width: 56px;
            height: 16px;
            border-radius: var(--adj-radius-xs);
        }
        .adj-loading-space-grid {
            display: grid;
            grid-template-columns: repeat(5, 1fr);
            gap: var(--adj-space-lg) var(--adj-space-md);
            /* 与导航条之间留 30px：空间页里 main 与导航条原本就隔这么多 */
            padding: 30px 60px 0;
        }
        .adj-loading-space-card {
            aspect-ratio: 16 / 9;
            border-radius: var(--adj-radius-md);
        }
        .adj-loading-space-banner,
        .adj-loading-space-avatar,
        .adj-loading-space-line,
        .adj-loading-space-nav span,
        .adj-loading-space-card {
            background: linear-gradient(90deg, var(--adj-bg-surface) 25%, var(--adj-bg-surface-hover) 37%, var(--adj-bg-surface) 63%);
            background-size: 400% 100%;
            animation: adj-loading-sweep 1.4s ease-in-out infinite;
        }
        /* ========== 设置入口的功能级更新角标 ========== */
        /* 首页悬浮按钮、视频/番剧/动态页侧栏按钮共用；伪元素不挡点击，颜色走主题 token */
        .adj-palette-settings-btn,
        .bili-adjustment-icon.settings {
            position: relative;
            overflow: visible;
        }
        .adj-palette-settings-btn.adj-has-feature-update::after,
        .bili-adjustment-icon.settings.adj-has-feature-update::after {
            content: '';
            position: absolute;
            top: 0;
            right: 0;
            width: 12px;
            height: 12px;
            border-radius: 50%;
            background: var(--adj-danger);
            -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cdefs%3E%3Cmask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='12' height='12'%3E%3Crect width='12' height='12' fill='white'/%3E%3Cpath d='M6 2.8v4.2' stroke='black' stroke-width='1.6' stroke-linecap='round'/%3E%3Ccircle cx='6' cy='9.3' r='.8' fill='black'/%3E%3C/mask%3E%3C/defs%3E%3Ccircle cx='6' cy='6' r='6' fill='white' mask='url(%23m)'/%3E%3C/svg%3E") center / 100% 100% no-repeat;
            mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cdefs%3E%3Cmask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='12' height='12'%3E%3Crect width='12' height='12' fill='white'/%3E%3Cpath d='M6 2.8v4.2' stroke='black' stroke-width='1.6' stroke-linecap='round'/%3E%3Ccircle cx='6' cy='9.3' r='.8' fill='black'/%3E%3C/mask%3E%3C/defs%3E%3Ccircle cx='6' cy='6' r='6' fill='white' mask='url(%23m)'/%3E%3C/svg%3E") center / 100% 100% no-repeat;
            pointer-events: none;
            transform: translate(35%, -35%);
        }
    `.replace(/\s+/g, ' ').trim()
}
