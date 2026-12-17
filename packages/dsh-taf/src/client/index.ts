/**
 * dsh-taf's browser half, which dsh's web client loads while the bundle is on
 * (scripts/client-bundle.mjs builds it): the TAF model page, on the Plugins
 * page, for the taf-model row (../taf/model-plugin.ts), while dsh's settings
 * serve its row. The page edits its row's config through dsh's settings
 * (`ctx.configForms`) and offers the models of the chat box's picker,
 * `remote.session.modelCatalog()`, loaded again as the host's models or
 * settings change, or the connection is reset. It imports nothing of
 * dsh-taf's host half, which the browser has not.
 * @module @sleepymug/dsh-taf/client
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-remotes/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-settings/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {TafModelValue} from './catalog.ts';
import {TafModelController} from './controller.ts';
import {NS, en, zh} from './locales.ts';
import type {TafModelKey} from './locales.ts';
import {addStyles} from './styles.ts';
import {TafModelPage} from './taf-model-page.tsx';
import type {TafModelFace} from './taf-model-page.tsx';

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'taf.model': TafModelKey;
  }
}

/**
 * The row the page configures, as dsh-taf's cordis.patch.yml names it, and its
 * key on the Plugins page.
 */
const ROW = 'taf-model';
const KEY = `@sleepymug/dsh-taf#${ROW}`;

export const inject: string[] = [
  'slots',
  'locale',
  'remote',
  'remote.session',
  'configForms',
];

export function apply(ctx: Context): void {
  addStyles();
  ctx.effect(
    () => ctx.locale.register(NS, {en, zh}),
    'taf-model: dictionaries',
  );
  const controller = new TafModelController(
    ctx.configForms.get<TafModelValue>(ROW),
    ctx.remote.session,
  );
  ctx.effect(
    () => () => {
      controller.dispose();
    },
    'taf-model: page state',
  );
  ctx.effect(
    () =>
      ctx.remote.$on('llm/adapters-updated', () => {
        controller.refreshCatalog();
      }),
    'taf-model: adapter changes',
  );
  ctx.effect(
    () =>
      ctx.remote.$on('settings/document-updated', () => {
        controller.refreshCatalog();
      }),
    'taf-model: settings changes',
  );
  ctx.effect(
    () =>
      ctx.on('connection/reset', () => {
        controller.resetConnection();
      }),
    'taf-model: connection resets',
  );
  const face: TafModelFace & {hooks: {tafModel: typeof controller.store}} = {
    hooks: {tafModel: controller.store},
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
            TafModelPage,
          ),
        ),
      ),
    'taf-model: page',
  );
}
