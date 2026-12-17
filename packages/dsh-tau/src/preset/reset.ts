/**
 * box-reset, as a dsh plugin that a harness's agent preset mounts: before
 * each step of a run's session that sends messages, it has the session's box
 * ready, set up again from the run's plan if it is gone, as after the session
 * was archived and unarchived (../runs/runs.ts), so that a failure to set it up
 * fails the step rather than a tool call; and it tells the model once, with a
 * notice before the step's messages, its harness's, that its box was set up
 * again and what it did there before is gone. The session's log records the
 * notice, so a projection of it knows which setup was told. A session that is
 * not a run's, as one a person gives the preset in the web UI, has no box, so
 * each of its steps fails, saying why.
 * @module @sleepymug/dsh-arun/preset/reset
 */

import type {Context} from '@deepseek-ai/cordis';
import type {PreStepDecision} from '@deepseek-ai/dsh-agent';
import {boundContextSummary, createUserMessage} from '@deepseek-ai/dsh-llm';
import type {ContextFormed} from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-session-projection';
import {z} from 'zod';
import type {} from '../services.ts';
import type {RunBoxes} from '../runs/ports.ts';

const KIND = 'arun-box';

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * A notice that the session's box was set up again; `resetAt` is when, as
     * the run's entry has it.
     */
    'arun-box': {kind: 'arun-box'; resetAt: string} & ContextFormed;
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
    arunBox: BoxNotices;
  }
}

export const name = 'box-reset';
export const inject: string[] = ['arunRuns', 'sessionProjections'];

/**
 * Why the step of a session that is not a run's fails, as of one a person gave
 * a run's preset.
 */
export const NOT_A_RUN: string =
  'This session is no run of an agent, which this agent preset is for: a run of one makes its session. ' +
  'Start a session with another preset.';

export async function apply(ctx: Context): Promise<void> {
  const notices = await ctx.sessionProjections.register({
    key: 'arunBox',
    stateVersion: 1,
    stateSchema,
    init: () => ({noticed: null}),
    apply: (state, event) =>
      event.type === 'user/message' && event.data.source.kind === KIND
        ? {noticed: event.data.source.resetAt}
        : state,
  });

  const runs: RunBoxes = ctx.arunRuns;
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
      await runs.boxFor(sessionId);
      const {resetAt} = await runs.entry(sessionId);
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
            text: harness.resetNotice,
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
