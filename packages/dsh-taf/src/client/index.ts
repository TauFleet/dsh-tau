/**
 * dsh-taf's browser half, which dsh's web client loads while the bundle is on
 * (scripts/client-bundle.mjs builds it): the TAF model page, dsh-tau's start
 * model page, on the Plugins page, for the taf-model row
 * (../taf/model-plugin.ts), which dsh-tau's browser half registers for it.
 * It imports nothing of dsh-taf's host half, which the browser has not.
 * @module @sleepymug/dsh-taf/client
 */

import type {Context} from '@deepseek-ai/cordis';
import {START_MODEL_INJECT, startModelPage} from '@sleepymug/dsh-tau/client';

export const inject: string[] = START_MODEL_INJECT;

export function apply(ctx: Context): void {
  startModelPage(ctx, {
    plugin: '@sleepymug/dsh-taf',
    row: 'taf-model',
    en: {
      summary: "The model every TAF's session starts on.",
      hint: "New TAF sessions start on this model, in place of dsh's default. Switch one's model in its chat box, as any session's.",
    },
    zh: {
      summary: '每个 TAF 会话起始使用的模型。',
      hint: '新的 TAF 会话以此模型起始，取代 dsh 的默认模型。可像其他会话一样在其对话框中切换模型。',
    },
  });
}
