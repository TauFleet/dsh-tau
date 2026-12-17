/**
 * dsh's sessions, as the runs' service uses them (../backend/service.ts):
 * through dsh's session controller and workspace registry, as the web
 * client's own calls go, so that the web UI lists a run's session, under
 * the run's project, and follows it; with dsh's full-access permission
 * preset, since its box is its own; and through dsh's agents, to learn when
 * a session's agent is done with its prompt, and how its run ended
 * (./outcome.ts). It imports only dsh's types.
 * @module @sleepymug/dsh-arun/dsh/sessions
 */

import type {Context} from '@deepseek-ai/cordis';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller';
import type {SessionWireEvent} from '@deepseek-ai/dsh-api-session-controller/types';
import type {} from '@deepseek-ai/dsh-permission-presets';
import type {SessionId} from '@deepseek-ai/dsh-session';
import type {SubagentRuntime} from '@deepseek-ai/dsh-subagent';
import type {} from '@deepseek-ai/dsh-workspace';
import type {Sessions} from '../backend/service.ts';
import {abortable} from '../util/abort.ts';
import {messageOf} from '../util/error.ts';
import {resultOf, summarize} from './outcome.ts';

/**
 * The permission preset of a run's session, dsh's own: no sandbox, and approval
 * `never`.
 */
const FULL_ACCESS = 'danger-full-access';

/** For a prompt, which goes through once sent, whoever waits for it. */
const UNCANCELLED = new AbortController().signal;

/**
 * What of dsh's the sessions are made through: its services, and `get`, for the
 * permission presets, which a profile may not have.
 */
export type DshSessionsDeps = Pick<
  Context,
  'workspaceRegistry' | 'sessionController' | 'agents' | 'get'
>;

/** Where what goes wrong with the sessions is said. */
export interface DshSessionsOptions {
  log: (message: string) => void;
}

/** How many messages a page of a session's log is read with. */
const PAGE_MESSAGES = 200;

/**
 * A session's whole log, as it is now: the session controller's `events`,
 * whose pages hold every event between their messages, read back from its
 * end, page by page, at the cut the first page reports, until none is left.
 */
async function logOf(
  dsh: Pick<Context, 'sessionController'>,
  sessionId: string,
  signal: AbortSignal,
): Promise<SessionWireEvent[]> {
  const address = {kind: 'session', sessionId: sessionId as SessionId} as const;
  let page = await dsh.sessionController.events(
    {address, maxMessages: PAGE_MESSAGES},
    signal,
  );
  const throughSeq = page.cursor;
  const pages = [page.records];
  while (page.hasMore && page.records.length > 0) {
    page = await dsh.sessionController.events(
      {
        address,
        throughSeq,
        beforeSeq: page.records[0].event.seq,
        maxMessages: PAGE_MESSAGES,
      },
      signal,
    );
    pages.unshift(page.records);
  }
  return pages.flat().map(record => record.event);
}

/**
 * Wait until a session's agent is done with its prompt and with all its
 * subagents started: as dsh's own one-shot host does, until the agent is
 * idle, dsh's subagents join no work of its tree still going, and its log has
 * not moved meanwhile, since a subagent's end, told to it, wakes it again. An
 * accepted prompt has woken the agent already, so idle means it is done with
 * it. Without dsh's subagents, the agent's idle is the end.
 */
export async function settle(
  agent: Agent,
  subagents: SubagentRuntime | undefined,
  signal: AbortSignal,
): Promise<void> {
  for (;;) {
    await abortable(agent.whenIdle(), signal);
    const seq = agent.session.seq;
    const joined =
      subagents !== undefined &&
      (await abortable(subagents.waitForTreeWork(agent), signal));
    if (!joined && agent.status === 'idle' && agent.session.seq === seq) {
      return;
    }
  }
}

/** dsh's sessions, as the runs' service's {@link Sessions}. */
export function dshSessions(
  dsh: DshSessionsDeps,
  {log}: DshSessionsOptions,
): Sessions {
  return {
    async create(sessionId, project, preset, title) {
      // The same folder's workspace each time, which the session controller
      // attaches the session to.
      const workspace = await dsh.workspaceRegistry.create(project);
      await dsh.sessionController.create({
        sessionId: sessionId as SessionId,
        workspaceId: workspace.id,
        agentPreset: preset,
      });
      // Full access, and nothing asks a person: the box is the session's own,
      // and its tools go nowhere else.
      const agent = dsh.agents.get(sessionId as SessionId);
      if (agent !== undefined) {
        dsh.get('permissionPresets')?.set(agent.session, FULL_ACCESS);
      }
      // A title only helps people find the session in the web UI; the session
      // goes on without it.
      await dsh.sessionController
        .rename({sessionId: sessionId as SessionId, title})
        .catch((error: unknown) => {
          log(`could not title ${sessionId}: ${messageOf(error)}`);
        });
    },
    async prompt(sessionId, requestId, text) {
      await dsh.sessionController.prompt(
        {
          requestId: requestId as SessionRequestId,
          sessionId: sessionId as SessionId,
          mode: 'queue',
          content: [{type: 'text', text}],
        },
        UNCANCELLED,
      );
    },
    async settled(sessionId, signal) {
      const agent = dsh.agents.get(sessionId as SessionId);
      if (agent !== undefined) {
        await settle(agent, dsh.get('subagents'), signal);
      }
      return resultOf(summarize(await logOf(dsh, sessionId, signal)));
    },
    async history(sessionId, signal) {
      return logOf(dsh, sessionId, signal);
    },
    async archive(sessionId) {
      try {
        await dsh.workspaceRegistry.archiveSession(sessionId as SessionId, {
          stopActivity: true,
        });
      } catch (error) {
        // A session whose first start never made it.
        if (
          error instanceof Error &&
          error.name === 'WorkspaceUnknownSessionError'
        ) {
          return;
        }
        throw error;
      }
    },
  };
}
