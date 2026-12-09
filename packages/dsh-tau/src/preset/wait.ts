/** A scoped wait tool for native collaborators on the pinned DSH runtime. */
import type {Context} from '@deepseek-ai/cordis';
import {defineTool} from '@deepseek-ai/dsh-tools';
import type {} from '@deepseek-ai/dsh-subagent';
import type {} from '../services.ts';
import {abortable} from '../util/abort.ts';

/** Wait without cancelling a child when the caller's wait expires. */
export async function waitForWork(
  join: () => Promise<boolean>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<{timedOut: boolean}> {
  signal.throwIfAborted();
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 3600000
  ) {
    throw new Error('timeout_ms must be an integer from 1 through 3600000');
  }
  const timeout = new Error('collaborator wait timeout');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeout), timeoutMs);
  try {
    await abortable(join(), AbortSignal.any([signal, controller.signal]));
    return {timedOut: false};
  } catch (error) {
    if (error === timeout && !signal.aborted) return {timedOut: true};
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const name = 'tau-wait';
export const inject: string[] = ['tools', 'subagents', 'tauBoxes'];

/**
 * DSH rc4 has child joins but no model-facing wait_agent in its control tool.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(
    defineTool({
      name: 'wait_agent',
      description:
        'Wait for native child work and its completion notices. A timeout stops only this wait, not the child. Continue collecting results after the notice; waiting is not engineering acceptance.',
      parameters: {
        timeout_ms: {
          type: 'integer',
          description:
            'Maximum wait in milliseconds, 1 through 3600000; defaults to 30000.',
        },
      },
      output: {
        schema: {
          type: 'object',
          properties: {timedOut: {type: 'boolean', required: true}},
          additionalProperties: false,
        },
        render: (_args, result) => [
          {type: 'text', text: JSON.stringify(result)},
        ],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const agent = exec.agent;
        if (
          agent === undefined ||
          ctx.tauBoxes.rootOf(agent.session.header.id) === undefined
        ) {
          throw new Error('wait_agent requires an authorized TAU session');
        }
        return waitForWork(
          () => ctx.subagents.waitForChildren(agent),
          args.timeout_ms ?? 30000,
          exec.signal,
        );
      },
    }),
  );
}
