/**
 * The box terminal's styles, as dsh's own panes style theirs, in one style
 * element the page adds to the document once, which the web client's module
 * loader removes with the plugin, by its `data-plugin`.
 * @module @sleepymug/dsh-tau/client/styles
 */

const PLUGIN = '@sleepymug/dsh-tau';
const TAG = `${PLUGIN}/shell.css`;

/** The box terminal's class names. */
export const shellClasses = {
  root: 'tau-shell',
  status: 'tau-shell-status',
  screen: 'tau-shell-screen',
};

const CSS = `
.${shellClasses.root}{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.${shellClasses.status}{display:flex;align-items:center;gap:8px;padding:6px 10px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.${shellClasses.screen}{flex:1;min-height:0;padding:4px 0 0 8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
`;

/**
 * Add the box terminal's style element, and the stylesheets given, each in
 * its own, unless the document has them.
 * @param sheets - more stylesheets by name, such as xterm's.
 */
export function addStyles(sheets: Record<string, string> = {}): void {
  if (typeof document === 'undefined') return;
  for (const [name, css] of [[TAG, CSS], ...Object.entries(sheets)]) {
    if (
      document.querySelector(
        `style[data-plugin-css=${JSON.stringify(name)}]`,
      ) !== null
    ) {
      continue;
    }
    const tag = document.createElement('style');
    tag.dataset['plugin'] = PLUGIN;
    tag.dataset['pluginCss'] = name;
    tag.textContent = css;
    document.head.appendChild(tag);
  }
}
