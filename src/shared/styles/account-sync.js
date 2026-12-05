/** 账号同步面板（设置页子弹窗） */
export const accountSyncStyles = `
.adj-sync-popover {
    position: fixed;
    inset: 0;
    margin: auto;
    width: min(440px, calc(100vw - 32px));
    max-height: calc(76vh * var(--adj-ui-zoom-inv, 1));
    padding: var(--adj-space-lg);
    overflow-x: hidden;
    overflow-y: auto;
    color: var(--adj-text-primary);
    background: var(--adj-bg-page);
    border: 1px solid var(--adj-border-strong);
    border-radius: var(--adj-radius-lg);
    box-shadow: var(--adj-shadow-lg);
    font-size: var(--adj-font-sm);
}
.adj-sync-header { display: flex; align-items: center; justify-content: space-between; gap: var(--adj-space-sm); }
.adj-sync-title-wrap { display: flex; align-items: center; gap: var(--adj-space-sm); min-width: 0; }
.adj-sync-title { font-size: var(--adj-font-lg); }
.adj-sync-back { padding: 2px var(--adj-space-sm); color: var(--adj-text-soft); background: transparent; border: 1px solid var(--adj-border-strong); border-radius: var(--adj-radius-full); font: inherit; font-size: var(--adj-font-xs); white-space: nowrap; cursor: pointer; }
.adj-sync-back:hover { color: var(--adj-brand); border-color: var(--adj-brand); }
.adj-sync-close { padding: 0 var(--adj-space-xs); color: var(--adj-text-soft); background: none; border: 0; font-size: var(--adj-font-xl); line-height: 1; cursor: pointer; }
.adj-sync-close:hover { color: var(--adj-text-primary); }
.adj-sync-body { display: flex; flex-direction: column; gap: var(--adj-space-md); margin-top: var(--adj-space-md); }
.adj-sync-desc { margin: 0; color: var(--adj-text-secondary); line-height: 1.6; }
.adj-sync-status { min-height: 1.4em; margin: var(--adj-space-md) 0 0; color: var(--adj-text-soft); line-height: 1.5; }
.adj-sync-status[data-kind="error"] { color: var(--adj-danger); }
.adj-sync-status[data-kind="ok"] { color: var(--adj-brand); }
.adj-sync-account { display: flex; flex-direction: column; gap: var(--adj-space-xs); padding: var(--adj-space-md); background: var(--adj-bg-surface); border: 1px solid var(--adj-border); border-radius: var(--adj-radius-md); }
.adj-sync-uid { font-weight: 600; }
.adj-sync-last, .adj-sync-code-label { color: var(--adj-text-soft); }
.adj-sync-row { display: flex; gap: var(--adj-space-sm); min-width: 0; }
.adj-sync-input { flex: 1 1 0; min-width: 0; width: 100%; box-sizing: border-box; padding: var(--adj-space-sm); color: var(--adj-text-primary); background: var(--adj-bg-input); border: 1px solid var(--adj-border-strong); border-radius: var(--adj-radius-sm); font: inherit; }
.adj-sync-input:focus { border-color: var(--adj-brand); outline: none; }
.adj-sync-custom { flex: 0 0 auto; width: 100%; max-width: 100%; }
.adj-sync-hint { margin: calc(var(--adj-space-sm) * -1) 0 0; color: var(--adj-text-soft); font-size: var(--adj-font-xs); line-height: 1.5; }
.adj-sync-tip { margin: 0; padding: var(--adj-space-sm) var(--adj-space-md); color: var(--adj-text-soft); background: var(--adj-bg-surface); border-left: 2px solid var(--adj-brand); border-radius: var(--adj-radius-sm); font-size: var(--adj-font-xs); line-height: 1.6; }
.adj-sync-btn { padding: var(--adj-space-sm) var(--adj-space-md); color: var(--adj-text-primary); background: var(--adj-bg-surface); border: 1px solid var(--adj-border-strong); border-radius: var(--adj-radius-sm); font: inherit; cursor: pointer; }
.adj-sync-btn:hover { background: var(--adj-bg-surface-hover); }
.adj-sync-btn.primary { color: var(--adj-on-brand); background: var(--adj-brand); border-color: var(--adj-brand); }
.adj-sync-btn.primary:hover { background: var(--adj-brand-hover); }
.adj-sync-popover.is-busy .adj-sync-btn { opacity: 0.55; pointer-events: none; }
.adj-sync-code { display: flex; flex-direction: column; gap: var(--adj-space-xs); padding: var(--adj-space-md); background: var(--adj-bg-input); border: 1px dashed var(--adj-border-strong); border-radius: var(--adj-radius-md); }
.adj-sync-code-value { color: var(--adj-text-primary); font-family: var(--adj-font-mono, monospace); font-size: var(--adj-font-sm); line-height: 1.6; word-break: break-all; user-select: all; }
`
