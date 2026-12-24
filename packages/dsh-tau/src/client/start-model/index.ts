/**
 * A harness's start model page, on the Plugins page, for the row of its
 * bundle's that configures the model its runs' sessions start on
 * (../../start-model.ts), while dsh's settings serve the row. The page edits
 * the row's config through dsh's settings (`ctx.configForms`) and offers the
 * models of the chat box's picker, `remote.models.catalog()`, loaded
 * again as the host's models or settings change, or the connection is reset.
 * A harness's browser half registers it with its own plugin's context, which
 * injects `START_MODEL_INJECT`, so the page is the harness's plugin's, and
 * goes with it.
 * @module @sleepymug/dsh-tau/client/start-model
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-remotes/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-settings/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {StartModelValue} from './catalog.ts';
import {StartModelController} from './controller.ts';
import {enOf, namespaceOf, zhOf} from './locales.ts';
import type {StartModelCopy, StartModelKey} from './locales.ts';
import {StartModelPage} from './page.tsx';
import type {StartModelFace} from './page.tsx';
import {addStartModelStyles} from './styles.ts';

export type {StartModelCopy, StartModelKey} from './locales.ts';

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    [namespace: `tau.start-model.${string}`]: StartModelKey;
  }
}

/** What the plugin that registers a start model page injects. */
export const START_MODEL_INJECT: string[] = [
  'slots',
  'locale',
  'remote',
  'remote.models',
  'configForms',
];

/** A harness's start model page. */
export interface StartModelPageOptions {
  /**
   * The harness's package, the bundle that declares the row, whose browser
   * half registers the page.
   */
  readonly plugin: string;
  /** The row the page configures, as the bundle's patch names it. */
  readonly row: string;
  /** What the harness says of its row, in English and in Chinese. */
  readonly en: StartModelCopy;
  readonly zh: StartModelCopy;
}

/**
 * Register a harness's start model page with its plugin's context, for as
 * long as the context is.
 */
export function startModelPage(
  ctx: Context,
  {plugin, row, en, zh}: StartModelPageOptions,
): void {
  const ns = namespaceOf(row);
  addStartModelStyles(plugin);
  ctx.effect(
    () => ctx.locale.register(ns, {en: enOf(row, en), zh: zhOf(row, zh)}),
    `${row}: dictionaries`,
  );
  const controller = new StartModelController(
    ctx.configForms.get<StartModelValue>(row),
    ctx.remote.models,
  );
  ctx.effect(
    () => () => {
      controller.dispose();
    },
    `${row}: page state`,
  );
  followHost(ctx, row, controller);
  const face = faceOf(controller);
  ctx.effect(
    () =>
      ctx.configForms.whileServed([row], () =>
        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              key: `${plugin}#${row}`,
              locale: ns,
              inject: () => face,
            },
            StartModelPage,
          ),
        ),
      ),
    `${row}: page`,
  );
}

/**
 * Have the page's state load the catalog again as the host's models or
 * settings change, and start over as the connection is reset.
 */
function followHost(
  ctx: Context,
  row: string,
  controller: StartModelController,
): void {
  ctx.effect(
    () =>
      ctx.remote.$on('llm/adapters-updated', () => {
        controller.refreshCatalog();
      }),
    `${row}: adapter changes`,
  );
  ctx.effect(
    () =>
      ctx.remote.$on('settings/document-updated', () => {
        controller.refreshCatalog();
      }),
    `${row}: settings changes`,
  );
  ctx.effect(
    () =>
      ctx.on('connection/reset', () => {
        controller.resetConnection();
      }),
    `${row}: connection resets`,
  );
}

/** What the page is injected with: its state, and what it does to it. */
function faceOf(controller: StartModelController): StartModelFace & {
  hooks: {startModel: StartModelController['store']};
} {
  return {
    hooks: {startModel: controller.store},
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
}
