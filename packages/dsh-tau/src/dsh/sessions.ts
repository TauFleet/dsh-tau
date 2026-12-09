/**
 * dsh's sessions, as the tau backend uses them (../tau/service.ts):
 * through dsh's session controller and workspace registry, as the web
 * client's own calls go, so that the web UI lists a tau's session, under
 * the caller's folder, and follows it; with dsh's full-access permission
 * preset, since its box is its own; and through dsh's agents, to learn when
 * a session's agent is done with its prompt, and how its run ended
 * (./outcome.ts). It imports only dsh's types.
 * @module @sleepymug/dsh-tau/dsh/sessions
 */

import type {Context} from '@deepseek-ai/cordis';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller';
import type {} from '@deepseek-ai/dsh-permission-presets';
import type {SessionId} from '@deepseek-ai/dsh-session';
import type {} from '@deepseek-ai/dsh-workspace';
import type {} from '@deepseek-ai/dsh-subagent';
import type {} from '@deepseek-ai/dsh-jobs';
import type {} from '../services.ts';
import {cleanupWork} from './cleanup.ts';
import type {Sessions} from '../tau/service.ts';
import {settleWork} from './settle.ts';
import {messageOf} from '../util/error.ts';
import {resultOf, summarize} from './outcome.ts';

/**
 * The permission preset of a tau's session, dsh's own: no sandbox, and approval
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

/** How a tau's sessions are made, and where what goes wrong is said. */
export interface DshSessionsOptions {
  /** The agent preset a tau's session is made with. */
  preset: string;
  log: (message: string) => void;
}

/** dsh's sessions, as the tau backend's {@link Sessions}. */
export function dshSessions(
  dsh: DshSessionsDeps,
  {preset, log}: DshSessionsOptions,
): Sessions {
  const finalSequences = new Map<string, number>();
  const finalAgents = new Map<string, Agent>();
  const cleanup = async (
    sessionId: string,
    sealing: boolean,
  ): Promise<void> => {
    const agent = dsh.agents.get(sessionId as SessionId);
    const expectedAgent = finalAgents.get(sessionId);
    const identityChanged = (): boolean =>
      dsh.agents.get(sessionId as SessionId) !== agent ||
      (expectedAgent !== undefined && expectedAgent !== agent);
    const expectedSequence =
      finalSequences.get(sessionId) ?? agent?.session.seq;
    const members = dsh.get('tauMembers');
    const owners = members?.members(sessionId) ?? [sessionId];
    const cancelJobs = async (): Promise<boolean> => {
      const jobs = dsh.get('jobs');
      if (jobs === undefined) return false;
      const live = owners.flatMap(owner =>
        jobs
          .list(owner as SessionId)
          .filter(
            job =>
              String(job.owner) === owner &&
              (job.status === 'running' || job.status === 'stopping'),
          )
          .map(job => ({job, owner: owner as SessionId})),
      );
      const results = await Promise.allSettled(
        live.map(async ({job, owner}) => {
          jobs.kill(job.id, owner, 'tau environment sealing or cancellation');
          const terminal = await jobs.wait(job.id, 30_000, owner);
          if (terminal.status === 'running' || terminal.status === 'stopping') {
            throw new Error(
              `background job ${job.id} did not stop before tau cleanup deadline`,
            );
          }
        }),
      );
      const failures = results.filter(result => result.status === 'rejected');
      if (failures.length > 0) {
        throw new Error(
          failures.map(result => messageOf(result.reason)).join('; '),
        );
      }
      return live.length > 0;
    };
    const failures: string[] = [];
    try {
      await cleanupWork(
        {
          revoke: async () => {
            if (sealing) {
              // seal() revokes synchronously; observe status/seq in the same
              // turn.
              const revoked = members?.seal(sessionId);
              const changed =
                identityChanged() ||
                (agent !== undefined &&
                  (agent.status !== 'idle' ||
                    agent.session.seq !== expectedSequence));
              await revoked;
              if (changed) {
                throw new Error(
                  'root activity changed between settlement and sealing',
                );
              }
            } else {
              const closed = members?.close(sessionId);
              agent?.cancel({kind: 'user'});
              await closed;
            }
          },
          drain: async () => {
            if (agent !== undefined) {
              await dsh.get('subagents')?.drainDescendants([agent]);
            }
          },
          idle: async () => {
            await agent?.whenIdle();
          },
          jobs: cancelJobs,
        },
        sealing,
      );
    } catch (error) {
      failures.push(messageOf(error));
    }
    if (sealing) {
      // Native child teardown can remove jobs before a live-job sweep sees
      // them.
      try {
        await members?.assertComplete(sessionId);
      } catch (error) {
        failures.push(messageOf(error));
      }
      if (
        identityChanged() ||
        (agent !== undefined &&
          (agent.status !== 'idle' || agent.session.seq !== expectedSequence))
      ) {
        failures.push(
          'root activity or Agent identity changed during sealing; refusing stale delivery',
        );
      }
    } else {
      finalSequences.delete(sessionId);
      finalAgents.delete(sessionId);
    }
    if (failures.length > 0) throw new Error(failures.join('; '));
  };
  return {
    async create(sessionId, project, title) {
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
      // A parent can be idle while its children are still working. Join their
      // settlement notices, then let the parent consume them and reach a stable
      // log position before interpreting its final turn.
      const agent = dsh.agents.get(sessionId as SessionId);
      if (agent === undefined) {
        // inspect() only reads old logs; it does not reconstruct collaborator
        // activations. Automatic process-restart continuation is not supported.
        throw new Error(
          'tau run interrupted: live root Agent is unavailable; automatic restart continuation is not supported',
        );
      }
      finalAgents.set(sessionId, agent);
      await settleWork(
        {
          idle: () => agent.whenIdle(),
          join: () =>
            dsh.get('subagents')?.waitForChildren(agent) ??
            Promise.resolve(false),
          sequence: () => agent.session.seq,
        },
        signal,
      );
      if (dsh.agents.get(sessionId as SessionId) !== agent) {
        throw new Error(
          'tau run interrupted: root Agent identity changed during settlement',
        );
      }
      // Capture before inspect's await: new input must not silently update the
      // delivery fence while the prior result snapshot is being read.
      finalSequences.set(sessionId, agent.session.seq);
      const {events} = await dsh.sessionController.inspect(
        sessionId as SessionId,
        signal,
      );
      if (dsh.agents.get(sessionId as SessionId) !== agent) {
        throw new Error(
          'tau run interrupted: root Agent identity changed while inspecting its result',
        );
      }
      return resultOf(summarize(events));
    },
    async history(sessionId, signal) {
      return [
        ...(await dsh.sessionController.inspect(sessionId as SessionId, signal))
          .events,
      ];
    },
    async seal(sessionId) {
      await cleanup(sessionId, true);
    },
    async archive(sessionId) {
      await cleanup(sessionId, false);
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
