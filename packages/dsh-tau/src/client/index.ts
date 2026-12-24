/**
 * dsh-tau's browser half, which dsh's web client loads while the bundle is on
 * (scripts/client-bundle.mjs builds it): the box terminal, a tab type of the
 * right sidebar, whose tab opens a shell in the box of its session, a run's,
 * through the shells' routes (../shell/routes.ts); and, for each harness's
 * browser half, which requires this bundle, as its package names it among its
 * externals, the start model page, which it registers for its own row
 * (./start-model/). It imports nothing of dsh-tau's host half, which the
 * browser has not.
 * @module @sleepymug/dsh-tau/client
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type {Translate} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-theme/client';
import {PluginArtworkTerminal} from '@deepseek-ai/dsh-client-ui-primitives';
import xtermCss from '@xterm/xterm/css/xterm.css';
import {SHELL_NS, shellEn, shellZh} from './locales.ts';
import type {ShellKey} from './locales.ts';
import {httpShellApi} from './shell/api.ts';
import {ShellTabs} from './shell/controller.ts';
import {ShellBody, type ShellBodyInjected} from './shell/shell-body.tsx';
import type {Store} from './store.ts';
import {addStyles, shellSheet} from './styles.ts';

export {
  START_MODEL_INJECT,
  type StartModelCopy,
  type StartModelPageOptions,
  startModelPage,
} from './start-model/index.ts';

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'tau.shell': ShellKey;
  }
}

/** The package, whose plugin the box terminal's styles are. */
const PLUGIN = '@sleepymug/dsh-tau';

/** The box terminal's tab type, its id and kind in the right sidebar. */
const SHELL_TAB = '@sleepymug/dsh-tau/shell';
const SHELL_KIND = 'tau-shell';

export const inject: string[] = [
  'slots',
  'locale',
  'sidebarRight',
  'sidebarRightTabs',
];

export function apply(ctx: Context): void {
  addStyles(PLUGIN, {
    ...shellSheet,
    '@xterm/xterm/css/xterm.css': xtermCss,
  });
  ctx.effect(
    () => ctx.locale.register(SHELL_NS, {en: shellEn, zh: shellZh}),
    'tau-shell: dictionaries',
  );
  const t = ctx.locale.bind(SHELL_NS);
  const tabs = new ShellTabs(httpShellApi(document.baseURI));
  registerTab(ctx, t);
  ctx.effect(
    () =>
      ctx.sidebarRight.registerCloseHandler(SHELL_KIND, (sessionId, tab) => {
        void tabs.close(sessionId, tab.id).catch(() => {});
      }),
    'tau-shell: close',
  );
  registerBody(ctx, tabs, themeRevisionOf(ctx));
}

/** Register the box terminal's tab type, and its entry in the tabs' guide. */
function registerTab(ctx: Context, t: Translate<ShellKey>): void {
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: SHELL_TAB,
        kind: SHELL_KIND,
        multiple: true,
        title: () => t('title'),
        guide: [
          {
            id: 'new',
            order: 30,
            title: () => t('title'),
            description: () => t('description'),
            icon: PluginArtworkTerminal,
          },
        ],
      }),
    'tau-shell: tab type',
  );
}

/** A number that steps as dsh's theme changes. */
function themeRevisionOf(ctx: Context): Store<number> {
  let revision = 0;
  const listeners = new Set<() => void>();
  ctx.effect(
    () =>
      ctx.on('theme/change', () => {
        revision += 1;
        for (const listener of listeners) {
          listener();
        }
      }),
    'tau-shell: theme',
  );
  return {
    getSnapshot: () => revision,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Register the tab's body, each tab's with its shell of `tabs`. */
function registerBody(
  ctx: Context,
  tabs: ShellTabs,
  themeRevision: Store<number>,
): void {
  const injected = (sessionId: string): ShellBodyInjected => ({
    keyedHooks: {
      tauShell: key => tabs.get(sessionId, key).store,
    },
    hooks: {themeRevision},
    shell: key => tabs.get(sessionId, key),
  });
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: SHELL_TAB,
            locale: SHELL_NS,
            inject: injected,
          },
          ShellBody,
        ),
      ),
    'tau-shell: body',
  );
}
