/**
 * The client's styles, each stylesheet in a style element of its own, which a
 * plugin adds to the document once, and the web client's module loader
 * removes with the plugin, by its `data-plugin`; and the box terminal's, as
 * dsh's own panes style theirs.
 * @module @sleepymug/dsh-tau/client/styles
 */

/** The box terminal's class names. */
export const shellClasses = {
  root: 'tau-shell',
  status: 'tau-shell-status',
  screen: 'tau-shell-screen',
};

/** The box terminal's stylesheet, by its name. */
export const shellSheet: Record<string, string> = {
  '@sleepymug/dsh-tau/shell.css': `
.${shellClasses.root}{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.${shellClasses.status}{display:flex;align-items:center;gap:8px;padding:6px 10px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.${shellClasses.screen}{flex:1;min-height:0;padding:4px 0 0 8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
`,
};

/**
 * Add each stylesheet of `sheets`, by its name, in a style element of its own,
 * which the module loader removes with `plugin`, unless the document has it.
 */
export function addStyles(
  plugin: string,
  sheets: Record<string, string>,
): void {
  if (typeof document === 'undefined') return;
  for (const [name, css] of Object.entries(sheets)) {
    if (
      document.querySelector(
        `style[data-plugin-css=${JSON.stringify(name)}]`,
      ) !== null
    ) {
      continue;
    }
    const tag = document.createElement('style');
    tag.dataset['plugin'] = plugin;
    tag.dataset['pluginCss'] = name;
    tag.textContent = css;
    document.head.appendChild(tag);
  }
}
