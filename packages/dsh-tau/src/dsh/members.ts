/**
 * The members of the runs: each session dsh makes for an agent another
 * session started, as a subagent, whose header names that session its
 * parent, joins the run its parent is, or is a member of, as dsh creates its
 * agent, before its first step, and again as dsh resumes it, as after a
 * restart, so that it works in the run's box (../runs/runs.ts). dsh writes the
 * header itself, so it is all a member is known by.
 * @module @sleepymug/dsh-arun/dsh/members
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {RunLifecycle} from '../runs/ports.ts';

/**
 * @param dsh - the context whose agents are followed, for as long as it lives.
 */
export function followMembers(
  dsh: Context,
  runs: Pick<RunLifecycle, 'join'>,
): void {
  dsh.on('agent/created', ({agent}) => {
    const {id, parentSession} = agent.session.header;
    if (parentSession !== undefined) runs.join(id, parentSession);
    return undefined;
  });
}
