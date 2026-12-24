/**
 * A harness served on a test's runs, its service's calls as a caller makes
 * them, holding what the gateway would hold for it ({@link servedHarness}),
 * and what a test does with a run as a caller does: takes its result, puts
 * what it gave back where the caller has its outputs, and checks that its
 * status and the service's list agree ({@link finish}).
 */

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Outcome, Report, Targets} from '@sleepymug/tau/api';
import {unpackResult} from '@sleepymug/tau/wire-tar';
import type {RunService, RunStatus} from '../backend/service.ts';
import type {Admit, CallerId, Harness, Start} from '../harness.ts';
import type {Started} from '../runs/ports.ts';
import type {RunEntry} from '../runs/registry.ts';
import type {Runs} from '../runs/runs.ts';
import type {TestBackend} from './index.ts';

/** A client of the gateway's, as a host's command is, its user `me`. */
export const HOST: CallerId = {kind: 'client', user: 'me'};

const SIGNAL = new AbortController().signal;

/** A harness served on a test's runs, its service's calls by caller. */
export interface ServedHarness<T> {
  readonly backend: TestBackend;
  readonly runs: Runs;
  readonly harness: T;
  /** Submit a run of the harness's agent, for a call `admit` admits. */
  submit(
    caller: CallerId,
    start: Start,
    admit: Admit<unknown>,
  ): Promise<Started>;
  /** Set up a run's box, for a call `admit` admits, without its session. */
  create(
    caller: CallerId,
    start: Start,
    admit: Admit<unknown>,
  ): Promise<Started>;
  status(caller: CallerId, id: string): ReturnType<RunService['status']>;
  result(caller: CallerId, id: string): ReturnType<RunService['result']>;
  trace(
    caller: CallerId,
    id: string,
    signal: AbortSignal,
  ): ReturnType<RunService['trace']>;
  untilEnded(caller: CallerId, id: string, signal: AbortSignal): Promise<void>;
  release(caller: CallerId, id: string): Promise<void>;
  list(caller: CallerId): Promise<RunStatus[]>;
  reap(now: Date): Promise<void>;
  followArchive(archived: ReadonlySet<string>): Promise<void>;
  close(): Promise<void>;
}

/** What a test finishes a run through, as a caller does. */
export type Finishing = Pick<
  ServedHarness<unknown>,
  'untilEnded' | 'result' | 'status' | 'list'
>;

/** `harness`, served on `backend`'s runs, its service's calls by caller. */
export function servedHarness<T extends {readonly service: {name: string}}>(
  backend: TestBackend,
  harness: T,
): ServedHarness<T> {
  const served = harness as unknown as Harness;
  backend.serve(served);
  const {service, runs} = backend;
  const {name} = harness.service;
  const as = (caller: CallerId) => backend.callerOf(caller, name);
  return {
    backend,
    runs,
    harness,
    submit: (caller, start, admit) =>
      service.submit(served, as(caller), start, admit, SIGNAL),
    create: (caller, start, admit) =>
      runs.create(served, start, as(caller), admit, SIGNAL),
    status: (caller, id) => service.status(as(caller), id),
    result: (caller, id) => service.result(as(caller), id),
    trace: (caller, id, signal) => service.trace(as(caller), id, signal),
    untilEnded: (caller, id, signal) =>
      service.untilEnded(as(caller), id, signal),
    release: (caller, id) => service.release(as(caller), id),
    list: caller => service.list(as(caller)),
    reap: now => service.reap(now),
    followArchive: archived => service.followArchive(archived),
    close: () => backend.close(),
  };
}

/** A run's registry entry, as dsh-tau keeps it in a test's `work`. */
export async function entryOf(
  work: string,
  sessionId: string,
): Promise<RunEntry> {
  return JSON.parse(
    await readFile(join(work, 'runs', `${sessionId}.json`), 'utf8'),
  ) as RunEntry;
}

/**
 * Where the caller of each run a test started has its outputs, by its
 * session, which the test sets as it starts the run.
 */
export const deliveries: Map<string, Targets> = new Map();

/** How a run ended, as a report has it. */
export function resultOf({ok, text, failure}: Report): Outcome {
  return failure === undefined ? {ok, text} : {ok, text, failure};
}

/**
 * Put a run's result at its caller's paths, as a client's adaptor does, and
 * give back how it ended.
 */
export async function deliver(
  sessionId: string,
  archive: AsyncIterable<Uint8Array>,
): Promise<Outcome> {
  const targets = deliveries.get(sessionId);
  assert.ok(targets !== undefined, `no caller of ${sessionId}`);
  return resultOf(await unpackResult(archive, targets));
}

/**
 * Finish a run as a caller does: wait for it, take its result, numbered 1,
 * put what it gave back where its caller has its outputs, and give back how
 * it ended, which its status, and the service's list, agree with.
 */
export async function finish(
  service: Finishing,
  caller: CallerId,
  sessionId: string,
): Promise<Outcome> {
  await service.untilEnded(caller, sessionId, new AbortController().signal);
  const {result: number, archive} = await service.result(caller, sessionId);
  assert.equal(number, 1);
  const result = await deliver(sessionId, archive);
  const {text: _, ...ended} = result;
  const status = await service.status(HOST, sessionId);
  assert.deepEqual(status, {state: 'ended', result: 1, ...ended});
  const inList = await listed(service, sessionId);
  assert.deepEqual(inList.result, result);
  return result;
}

/** A run, as the service's list gives it to {@link HOST}. */
export async function listed(
  service: Pick<Finishing, 'list'>,
  sessionId: string,
): Promise<RunStatus> {
  const runs = await service.list(HOST);
  const found = runs.find(status => status.sessionId === sessionId);
  assert.ok(found !== undefined, `${sessionId} is not listed`);
  return found;
}
