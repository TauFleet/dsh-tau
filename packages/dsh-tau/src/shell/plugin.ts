/**
 * arun-shell, the shells of runs' boxes (./shells.ts) as a dsh plugin: their
 * routes on dsh's web connection (./routes.ts), which the web UI's box
 * terminal calls, as long as the plugin is loaded; as it unloads, every
 * shell is hung up.
 * @module @sleepymug/dsh-arun/shell/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-connection';
import {systemPlatform} from '../platform.ts';
import type {} from '../services.ts';
import {shellRoutes} from './routes.ts';
import {Shells} from './shells.ts';

export const name = 'arun-shell';
export const inject: string[] = ['arunRuns', 'connection'];

export function apply(ctx: Context): void {
  const shells = new Shells({
    runs: ctx.arunRuns,
    newId: systemPlatform().newId,
  });
  for (const route of shellRoutes(shells)) {
    ctx.effect(
      () => ctx.connection.fetch.register(route),
      `${name} ${route.path}`,
    );
  }
  ctx.effect(() => () => shells.closeAll(), `${name} shells`);
}
