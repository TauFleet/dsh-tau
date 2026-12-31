/**
 * box-reset, as a dsh plugin that a harness's agent preset mounts: before each
 * step of a run's session that sends messages, it has the session's box ready,
 * set up again from the run's plan if it is gone, as after the session was
 * archived and unarchived (../runs/runs.ts), so that a failure to set it up
 * fails the step rather than a tool call; and it tells the model once, with a
 * notice before the step's messages, its harness's, that its box was set up
 * again and what it did there before is gone, but in what is mounted there. The
 * session's log records the notice, so a projection of it knows which setup was
 * told. A session that is not a run's, as one a person gives the preset in the
 * web UI, has no box, so each of its steps fails, saying why.
 * @module @sleepymug/dsh-tau/preset/reset
 */

import type {Context} from '@deepseek-ai/cordis';
import type {PreStepDecision} from '@deepseek-ai/dsh-agent';
import {boundContextSummary, createUserMessage} from '@deepseek-ai/dsh-llm';
import type {ContextFormed} from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-session-projection';
import {z} from 'zod';
import type {} from '../services.ts';
import type {RunBoxes} from '../runs/ports.ts';
import type {RunEntry} from '../runs/registry.ts';
import {mountedToChange} from './prompt.ts';

const KIND = 'tau-box';

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * A notice that the session's box was set up again; `resetAt` is when, as
     * the run's entry has it.
     */
    'tau-box': {kind: 'tau-box'; resetAt: string} & ContextFormed;
  }
}

/** What a run's session's projection keeps of its box's notices. */
interface BoxNotices {
  /**
   * When the box was set up again, as the last notice told; null before any.
   */
  noticed: string | null;
}

const stateSchema: z.ZodType<BoxNotices> = z.object({
  noticed: z.string().nullable(),
});

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    tauBox: BoxNotices;
  }
}

export const name = 'box-reset';
export const inject: string[] = ['tauRuns', 'sessionProjections'];

/**
 * Why the step of a session that is not a run's fails, as of one a person gave
 * a run's preset.
 */
export const NOT_A_RUN: string =
  'This session is no run of an agent, which this agent preset is for: a run of one makes its session. ' +
  'Start a session with another preset.';

/**
 * What the model is told of its box set up again: its harness's `notice`, and
 * which of the run's `files` are as it left them, each mounted there.
 */
export function noticeFor(notice: string, files: RunEntry['files']): string {
  const kept = mountedToChange(Object.values(files));
  if (kept.length === 0) return notice;
  return `${notice} But what ${kept.join(' and ')} held as you left it is still there.`;
}

export async function apply(ctx: Context): Promise<void> {
  const notices = await ctx.sessionProjections.register({
    key: 'tauBox',
    stateVersion: 1,
    stateSchema,
    init: () => ({noticed: null}),
    apply: (state, event) =>
      event.type === 'user/message' && event.data.source.kind === KIND
        ? {noticed: event.data.source.resetAt}
        : state,
  });

  const runs: RunBoxes = ctx.tauRuns;
  ctx.on(
    'agent/pre-step',
    async ({agent, signal}, next): Promise<PreStepDecision> => {
      const decision = await next();
      // dsh skips a step with nothing to send; a notice must not turn it into a
      // model call.
      if (
        decision.kind === 'reject' ||
        signal.aborted ||
        decision.messages.length === 0
      ) {
        return decision;
      }
      const sessionId = agent.session.header.id;
      if (runs.runOf(sessionId) === undefined) throw new Error(NOT_A_RUN);
      await runs.boxFor(sessionId, signal);
      const {resetAt, files} = await runs.entry(sessionId);
      if (
        resetAt === undefined ||
        notices.stateOf(agent.session).noticed === resetAt
      ) {
        return decision;
      }
      // Set up again by its harness, which says what the model is told.
      const harness = runs.harnessOf(sessionId);
      if (harness === undefined) {
        throw new Error(
          `${sessionId}'s box was set up again, and its harness is not served now`,
        );
      }
      const notice = createUserMessage({
        content: [
          {
            type: 'text',
            text: noticeFor(harness.resetNotice, files),
          },
        ],
        source: {
          kind: KIND,
          form: 'notice',
          summary: boundContextSummary(
            "This session's box was set up again; what earlier turns did in it is gone.",
          ),
          resetAt,
        },
      });
      return {...decision, messages: [notice, ...decision.messages]};
    },
    {prepend: true},
  );
}
