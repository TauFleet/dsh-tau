/**
 * dsh's sessions, for tests: a fake of the runs' service's {@link Sessions},
 * which records what is done with them, and whose agents are at work until
 * the test ends them.
 * @module @sleepymug/dsh-tau/testing/sessions
 */

import type {Outcome} from '@sleepymug/tau/api';
import type {Sessions} from '../backend/service.ts';
import {abortable} from '../util/abort.ts';

/**
 * dsh's sessions, as a record of what is done with them, with the call
 * `failing` names failing once. A session's agent is at work until the test
 * ends it, with {@link FakeSessions.end}.
 */
export class FakeSessions implements Sessions {
  /** What was done, in order, each as its verb and its arguments. */
  readonly calls: string[] = [];
  /** The verb of the call that fails next, once. */
  failing: string | undefined;
  private readonly ends = new Map<string, PromiseWithResolvers<Outcome>>();

  create(
    sessionId: string,
    project: string,
    preset: string,
    title: string,
  ): Promise<void> {
    return this.record(
      'create',
      `create ${sessionId} ${project} ${preset} ${title}`,
    );
  }

  prompt(sessionId: string, requestId: string, text: string): Promise<void> {
    return this.record('prompt', `prompt ${sessionId} ${requestId} ${text}`);
  }

  archive(sessionId: string): Promise<void> {
    return this.record('archive', `archive ${sessionId}`);
  }

  settled(sessionId: string, signal: AbortSignal): Promise<Outcome> {
    return abortable(this.ending(sessionId).promise, signal);
  }

  history(sessionId: string): Promise<unknown[]> {
    return Promise.resolve([
      {type: 'user/message', sessionId},
      {type: 'turn/end', sessionId},
    ]);
  }

  /** End a session's agent's work, as it ended. */
  end(sessionId: string, result: Outcome): void {
    this.ending(sessionId).resolve(result);
  }

  private ending(sessionId: string): PromiseWithResolvers<Outcome> {
    let ending = this.ends.get(sessionId);
    if (ending === undefined) {
      this.ends.set(sessionId, (ending = Promise.withResolvers()));
    }
    return ending;
  }

  private async record(verb: string, call: string): Promise<void> {
    this.calls.push(call);
    if (verb !== this.failing) return;
    this.failing = undefined;
    throw new Error(`${verb} failed`);
  }
}
