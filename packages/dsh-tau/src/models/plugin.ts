/**
 * arun-models, the route `fleet` (./adapter.ts), as a dsh plugin: it registers
 * the route with dsh's LLM layer, `ctx.llm`, for the models of fleet's gateway
 * that `ctx.fleet`'s user can use, so that any session, a run's or a person's,
 * may be on one of them, `fleet` and `<provider>/<model>`. A call for a run's
 * session names its run, as the gateway's `arun` does, by the harness whose
 * run it is (`ctx.arunRuns`). Images are dsh's attachment store's, if dsh has
 * one; where a session's tools read one, a run's session has not, since its
 * tools are in its box.
 * @module @sleepymug/dsh-arun/models/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-attachment';
import type {} from '@deepseek-ai/dsh-fs';
import {resolveImageAttachmentAccess} from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-llm';
import {systemPlatform} from '../platform.ts';
import type {} from '../services.ts';
import {FleetAdapter, ROUTE, runOfSession} from './adapter.ts';

export const name = 'arun-models';
export const inject: string[] = ['llm', 'fleet', 'arunRuns'];

export function apply(ctx: Context): void {
  const runs = ctx.arunRuns;
  const platform = systemPlatform();
  const adapter = new FleetAdapter({
    models: ctx.fleet.models,
    runOf: runOfSession(runs),
    images(session) {
      const store = ctx.get('attachments');
      if (store === undefined) return undefined;
      const host = session === undefined || runs.runOf(session) === undefined;
      return {
        store,
        access: ref =>
          host
            ? resolveImageAttachmentAccess(
                store,
                path => ctx.get('fs')?.processPathFromHostPath(path),
                ref,
              )
            : undefined,
      };
    },
    log: message => {
      platform.log(`the route ${ROUTE}: ${message}`);
    },
  });
  ctx.llm.registerAdapter([ROUTE], adapter);
}
