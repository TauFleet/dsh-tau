/**
 * dsh-arun's browser half, which dsh's web client loads while the bundle is on
 * (scripts/client-bundle.mjs builds it): the box terminal, a tab type of the
 * right sidebar, whose tab opens a shell in the box of its session, a run's,
 * through the shells' routes (../shell/routes.ts). It imports nothing of
 * dsh-arun's host half, which the browser has not.
 * @module @sleepymug/dsh-arun/client
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-theme/client';
import {PluginArtworkTerminal} from '@deepseek-ai/dsh-client-ui-primitives';
import xtermCss from '@xterm/xterm/css/xterm.css';
import {SHELL_NS, shellEn, shellZh} from './locales.ts';
import type {ShellKey} from './locales.ts';
import {httpShellApi} from './shell/api.ts';
import {ShellTabs} from './shell/controller.ts';
import {ShellBody, type ShellBodyInjected} from './shell/shell-body.tsx';
import type {Store} from './store.ts';
import {addStyles} from './styles.ts';

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'arun.shell': ShellKey;
  }
}

/** The box terminal's tab type, its id and kind in the right sidebar. */
const SHELL_TAB = '@sleepymug/dsh-arun/shell';
const SHELL_KIND = 'arun-shell';

export const inject: string[] = [
  'slots',
  'locale',
  'sidebarRight',
  'sidebarRightTabs',
];

export function apply(ctx: Context): void {
  addStyles({'@xterm/xterm/css/xterm.css': xtermCss});
  ctx.effect(
    () => ctx.locale.register(SHELL_NS, {en: shellEn, zh: shellZh}),
    'arun-shell: dictionaries',
  );
  const t = ctx.locale.bind(SHELL_NS);
  const tabs = new ShellTabs(httpShellApi(document.baseURI));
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
    'arun-shell: tab type',
  );
  ctx.effect(
    () =>
      ctx.sidebarRight.registerCloseHandler(SHELL_KIND, (sessionId, tab) => {
        void tabs.close(sessionId, tab.id).catch(() => {});
      }),
    'arun-shell: close',
  );
  let revision = 0;
  const listeners = new Set<() => void>();
  const themeRevision: Store<number> = {
    getSnapshot: () => revision,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  ctx.effect(
    () =>
      ctx.on('theme/change', () => {
        revision += 1;
        for (const listener of listeners) {
          listener();
        }
      }),
    'arun-shell: theme',
  );
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: SHELL_TAB,
            locale: SHELL_NS,
            inject: (sessionId): ShellBodyInjected => ({
              keyedHooks: {
                arunShell: key => tabs.get(sessionId, key).store,
              },
              hooks: {themeRevision},
              shell: key => tabs.get(sessionId, key),
            }),
          },
          ShellBody,
        ),
      ),
    'arun-shell: body',
  );
}
