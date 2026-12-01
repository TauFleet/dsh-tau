/**
 * dsh-tau's browser half, which dsh's web client loads while the bundle is on
 * (scripts/client-bundle.mjs builds it): the tau model page, on the Plugins
 * page, for the tau-model row (../tau/model-plugin.ts), and the tau lanes
 * page, for the tau-lanes row (../tau/lanes-plugin.ts), each while dsh's
 * settings serve its row. The model page edits its row's config through dsh's
 * settings (`ctx.configForms`) and offers the models of the chat box's picker,
 * `remote.session.modelCatalog()`, loaded again as the host's models or
 * settings change, or the connection is reset. And the box terminal, a tab
 * type of the right sidebar, whose tab opens a shell in the box of its
 * session, a tau's, through the shells' routes (../shell/routes.ts). It
 * imports nothing of dsh-tau's host half, which the browser has not.
 * @module @sleepymug/dsh-tau/client
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-remotes/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-settings/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-theme/client';
import {PluginArtworkTerminal} from '@deepseek-ai/dsh-client-ui-primitives';
import xtermCss from '@xterm/xterm/css/xterm.css';
import type {TauModelValue} from './catalog.ts';
import {TauModelController} from './controller.ts';
import {TauLanesController} from './lanes-controller.ts';
import type {TauLanesValue} from './lanes-controller.ts';
import {
  LANES_NS,
  NS,
  SHELL_NS,
  en,
  lanesEn,
  lanesZh,
  shellEn,
  shellZh,
  zh,
} from './locales.ts';
import type {TauLanesKey, TauModelKey, TauShellKey} from './locales.ts';
import {httpShellApi} from './shell/api.ts';
import type {Store} from './controller.ts';
import {ShellTabs} from './shell/controller.ts';
import {ShellBody, type ShellBodyInjected} from './shell/shell-body.tsx';
import {addStyles} from './styles.ts';
import {TauModelPage} from './tau-model-page.tsx';
import type {TauModelFace} from './tau-model-page.tsx';
import {TauLanesPage} from './tau-lanes-page.tsx';
import type {TauLanesFace} from './tau-lanes-page.tsx';

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'tau.model': TauModelKey;
    'tau.lanes': TauLanesKey;
    'tau.shell': TauShellKey;
  }
}

/** The box terminal's tab type, its id and kind in the right sidebar. */
const SHELL_TAB = '@sleepymug/dsh-tau/shell';
const SHELL_KIND = 'tau-shell';

/**
 * The rows the pages configure, as dsh-tau's cordis.patch.yml names them, and
 * their keys on the Plugins page.
 */
const ROW = 'tau-model';
const KEY = `@sleepymug/dsh-tau#${ROW}`;
const LANES_ROW = 'tau-lanes';
const LANES_KEY = `@sleepymug/dsh-tau#${LANES_ROW}`;

export const inject: string[] = [
  'slots',
  'locale',
  'remote',
  'remote.session',
  'configForms',
  'sidebarRight',
  'sidebarRightTabs',
];

export function apply(ctx: Context): void {
  addStyles({'@xterm/xterm/css/xterm.css': xtermCss});
  ctx.effect(
    () => ctx.locale.register(NS, {en, zh}),
    'tau-model: dictionaries',
  );
  const controller = new TauModelController(
    ctx.configForms.get<TauModelValue>(ROW),
    ctx.remote.session,
  );
  ctx.effect(
    () => () => {
      controller.dispose();
    },
    'tau-model: page state',
  );
  ctx.effect(
    () =>
      ctx.remote.$on('llm/adapters-updated', () => {
        controller.refreshCatalog();
      }),
    'tau-model: adapter changes',
  );
  ctx.effect(
    () =>
      ctx.remote.$on('settings/document-updated', () => {
        controller.refreshCatalog();
      }),
    'tau-model: settings changes',
  );
  ctx.effect(
    () =>
      ctx.on('connection/reset', () => {
        controller.resetConnection();
      }),
    'tau-model: connection resets',
  );
  const face: TauModelFace & {hooks: {tauModel: typeof controller.store}} = {
    hooks: {tauModel: controller.store},
    load: () => {
      controller.load();
    },
    chooseModel: key => {
      controller.chooseModel(key);
    },
    chooseEffort: id => {
      controller.chooseEffort(id);
    },
    save: () => {
      void controller.save();
    },
    discard: () => {
      controller.discard();
    },
  };
  ctx.effect(
    () =>
      ctx.configForms.whileServed([ROW], () =>
        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              key: KEY,
              locale: NS,
              inject: () => face,
            },
            TauModelPage,
          ),
        ),
      ),
    'tau-model: page',
  );

  ctx.effect(
    () => ctx.locale.register(LANES_NS, {en: lanesEn, zh: lanesZh}),
    'tau-lanes: dictionaries',
  );
  const lanes = new TauLanesController(
    ctx.configForms.get<TauLanesValue>(LANES_ROW),
  );
  ctx.effect(
    () => () => {
      lanes.dispose();
    },
    'tau-lanes: page state',
  );
  ctx.effect(
    () =>
      ctx.on('connection/reset', () => {
        lanes.resetConnection();
      }),
    'tau-lanes: connection resets',
  );
  const lanesFace: TauLanesFace & {hooks: {tauLanes: typeof lanes.store}} = {
    hooks: {tauLanes: lanes.store},
    type: text => {
      lanes.type(text);
    },
    save: () => {
      void lanes.save();
    },
    discard: () => {
      lanes.discard();
    },
  };
  ctx.effect(
    () =>
      ctx.configForms.whileServed([LANES_ROW], () =>
        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              key: LANES_KEY,
              locale: LANES_NS,
              inject: () => lanesFace,
            },
            TauLanesPage,
          ),
        ),
      ),
    'tau-lanes: page',
  );

  applyShell(ctx);
}

/** The box terminal: its tab type, its body, and its shells' ends. */
function applyShell(ctx: Context): void {
  ctx.effect(
    () => ctx.locale.register(SHELL_NS, {en: shellEn, zh: shellZh}),
    'tau-shell: dictionaries',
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
    'tau-shell: tab type',
  );
  ctx.effect(
    () =>
      ctx.sidebarRight.registerCloseHandler(SHELL_KIND, (sessionId, tab) => {
        void tabs.close(sessionId, tab.id).catch(() => {});
      }),
    'tau-shell: close',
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
    'tau-shell: theme',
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
                tauShell: key => tabs.get(sessionId, key).store,
              },
              hooks: {themeRevision},
              shell: key => tabs.get(sessionId, key),
            }),
          },
          ShellBody,
        ),
      ),
    'tau-shell: body',
  );
}
