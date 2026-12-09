import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dshSessions, type DshSessionsDeps} from './sessions.ts';
import {TauService} from '../tau/service.ts';
import type {RunLifecycle} from '../tau/ports.ts';
import type {Entry} from '../tau/registry.ts';
import type {Outcome} from '@sleepymug/tau/core';
import {HOST} from '../tau/registry.ts';
import {systemPlatform} from '../platform.ts';

function cleanupFixture(liveJob: boolean) {
  const events: string[] = [];
  const jobs = new Map<string, {id: string; owner?: string; status: string}>([
    ['foreign', {id: 'foreign', owner: 'other-root', status: 'running'}],
    ['unowned', {id: 'unowned', status: 'running'}],
  ]);
  if (liveJob) {
    jobs.set('owned', {id: 'owned', owner: 'child-a', status: 'running'});
  }
  const agent = {
    status: 'idle',
    session: {seq: 1},
    cancel: () => {
      events.push('cancel-root');
    },
    whenIdle: async () => {
      events.push('idle');
    },
  };
  const race = {duringDrain: false, teardown: false};
  const registry = {
    list: () => [...jobs.values()],
    kill: (id: string, owner: string) => {
      assert.equal(id, 'owned');
      assert.equal(owner, 'child-a');
      events.push('kill-owned');
      const job = jobs.get(id);
      assert.ok(job);
      job.status = 'killed';
    },
    wait: async (id: string, _timeout: number, owner: string) => {
      assert.equal(owner, 'child-a');
      events.push('wait-owned');
      return jobs.get(id);
    },
  };
  const services: Record<string, unknown> = {
    tauMembers: {
      members: (id: string) => {
        assert.equal(id, 'root-a');
        return ['root-a', 'child-a'];
      },
      seal: async () => {
        events.push('seal');
      },
      close: async () => {
        events.push('close');
      },
      assertComplete: async () => {
        if (race.teardown) throw new Error('historical worker teardown');
      },
    },
    jobs: registry,
    subagents: {
      waitForChildren: async () => false,
      drainDescendants: async (roots: unknown[]) => {
        assert.deepEqual(roots, [agent]);
        events.push('drain');
        if (race.duringDrain) agent.session.seq++;
      },
    },
  };
  const deps = {
    agents: {
      get: (id: string) => {
        assert.equal(id, 'root-a');
        return agent;
      },
    },
    get: (key: string) => services[key],
    workspaceRegistry: {
      archiveSession: async (id: string) => {
        assert.equal(id, 'root-a');
        events.push('archive');
      },
    },
    sessionController: {inspect: async () => ({events: []})},
  } as unknown as DshSessionsDeps;
  return {
    sessions: dshSessions(deps, {preset: 'tau', log: () => {}}),
    events,
    jobs,
    agent,
    race,
  };
}

test('archive closes and drains only this root before workspace archive', async () => {
  const f = cleanupFixture(true);
  await f.sessions.archive('root-a');
  assert.deepEqual(f.events, [
    'close',
    'cancel-root',
    'kill-owned',
    'wait-owned',
    'drain',
    'idle',
    'archive',
  ]);
  assert.equal(f.jobs.get('foreign')?.status, 'running');
  assert.equal(f.jobs.get('unowned')?.status, 'running');
});

test('seal reports cancelled uncollected jobs as failure, without archiving', async () => {
  const f = cleanupFixture(true);
  await assert.rejects(
    f.sessions.seal?.('root-a') as Promise<void>,
    /live background jobs/,
  );
  assert.deepEqual(f.events, [
    'seal',
    'kill-owned',
    'wait-owned',
    'drain',
    'idle',
  ]);
});

test('clean seal revokes and drains without cancelling another root or archiving', async () => {
  const f = cleanupFixture(false);
  await f.sessions.seal?.('root-a');
  assert.deepEqual(f.events, ['seal', 'drain', 'idle']);
});

test('new input between natural settlement and seal refuses stale delivery but still drains', async () => {
  const f = cleanupFixture(false);
  await f.sessions.settled('root-a', new AbortController().signal);
  f.agent.session.seq++;
  await assert.rejects(
    f.sessions.seal?.('root-a') as Promise<void>,
    /changed between settlement and sealing/,
  );
  assert.ok(f.events.includes('drain'));
});

test('new notices during drain refuse stale delivery; init without a token must also be idle', async () => {
  const f = cleanupFixture(false);
  f.race.duringDrain = true;
  await assert.rejects(
    f.sessions.seal?.('root-a') as Promise<void>,
    /changed during sealing/,
  );
  const active = cleanupFixture(false);
  active.agent.status = 'running';
  await assert.rejects(
    active.sessions.seal?.('root-a') as Promise<void>,
    /changed between settlement and sealing/,
  );
});

test('removed worker job teardown evidence still fails delivery and is not an archive failure', async () => {
  const f = cleanupFixture(false);
  f.race.teardown = true;
  await assert.rejects(
    f.sessions.seal?.('root-a') as Promise<void>,
    /historical worker teardown/,
  );
  await f.sessions.archive('root-a');
  assert.ok(f.events.includes('archive'));
});

for (const fail of [false, true]) {
  test(
    `service seals outside its queue before packing${fail ? ' and converts seal failure to failed result' : ''}`,
    {timeout: 2000},
    async () => {
      const events: string[] = [];
      const entry: Entry = {
        sessionId: 'root-a',
        box: 'box',
        project: '/project',
        cwd: '/tau/workspace',
        title: 'task',
        prompt: 'do work',
        promptRequestId: 'request',
        files: {},
        createdAt: 'now',
      };
      let done!: () => void;
      const finished = new Promise<void>(resolve => {
        done = resolve;
      });
      let packedOk: boolean | undefined;
      const runs = {
        create: async () => ({
          sessionId: 'root-a',
          box: 'box',
          prompt: 'do work',
        }),
        entry: async () => entry,
        start: async () => {},
        prompted: async () => {
          entry.promptedAt = 'now';
        },
        isTau: (id: string) => id === 'root-a',
        list: async () => [entry],
        pack: async (_id: string, result: {ok: boolean}) => {
          events.push('pack');
          packedOk = result.ok;
          return result;
        },
        ended: async (_id: string, result: Outcome) => {
          events.push('ended');
          entry.ended = {at: 'now', result};
          done();
        },
        runEnded: async () => {
          events.push('stop');
        },
      } as unknown as RunLifecycle;
      const service: TauService = new TauService({
        runs,
        platform: systemPlatform(() => {}),
        sessions: {
          create: async () => {},
          prompt: async () => {},
          archive: async () => {},
          history: async () => [],
          settled: async () => {
            events.push('settled');
            return {ok: true, text: 'done'};
          },
          seal: async id => {
            events.push('seal');
            // This operation queues behind the run: a seal inside serial
            // deadlocks.
            assert.equal((await service.status(HOST, id)).state, 'running');
            if (fail) throw new Error('cleanup failed');
          },
        },
      });
      await service.submit(
        HOST,
        {title: 'task', project: '/project'},
        (async function* () {})(),
      );
      await finished;
      assert.deepEqual(events.slice(0, 4), [
        'settled',
        'seal',
        'pack',
        'ended',
      ]);
      assert.equal(packedOk, !fail);
      await service.close();
    },
  );
}

/**
 * Observe identity loss without ever implicitly resuming the historical root.
 */
function identityFixture() {
  const calls = {inspect: 0, prompt: 0, resume: 0};
  const hooks: {idle?: () => void; inspect?: () => void} = {};
  const root = {
    status: 'idle',
    session: {seq: 1},
    whenIdle: async () => {
      hooks.idle?.();
    },
  };
  let live: typeof root | undefined = root;
  const deps = {
    agents: {get: () => live},
    get: (name: string) =>
      name === 'subagents'
        ? {
            waitForChildren: async () => false,
            drainDescendants: async () => {},
          }
        : undefined,
    sessionController: {
      inspect: async () => {
        calls.inspect++;
        hooks.inspect?.();
        return {
          events: [{type: 'turn/end', data: {reason: {kind: 'completed'}}}],
        };
      },
      prompt: async () => {
        calls.prompt++;
      },
      resolveAgent: async () => {
        calls.resume++;
      },
    },
  } as unknown as DshSessionsDeps;
  return {
    calls,
    hooks,
    root,
    setLive: (agent: typeof root | undefined) => {
      live = agent;
    },
    sessions: dshSessions(deps, {preset: 'tau', log: () => {}}),
  };
}

test('missing live root fails closed without inspecting completed historical logs or replaying', async () => {
  const f = identityFixture();
  f.setLive(undefined);
  await assert.rejects(
    f.sessions.settled('root', new AbortController().signal),
    /interrupted: live root Agent is unavailable/,
  );
  assert.deepEqual(f.calls, {inspect: 0, prompt: 0, resume: 0});
});

test('exact root identity must survive settlement even if a replacement has the same seq', async () => {
  const f = identityFixture();
  f.hooks.idle = () => {
    f.setLive({...f.root});
  };
  await assert.rejects(
    f.sessions.settled('root', new AbortController().signal),
    /identity changed during settlement/,
  );
  assert.equal(f.calls.inspect, 0);
});

test('root loss while inspecting its completed log refuses historical success', async () => {
  const f = identityFixture();
  f.hooks.inspect = () => {
    f.setLive(undefined);
  };
  await assert.rejects(
    f.sessions.settled('root', new AbortController().signal),
    /identity changed while inspecting/,
  );
});

test('seal rejects same-id same-seq Agent replacement after successful natural settlement', async () => {
  const f = identityFixture();
  assert.equal(
    (await f.sessions.settled('root', new AbortController().signal)).ok,
    true,
  );
  f.setLive({...f.root});
  await assert.rejects(
    f.sessions.seal?.('root') as Promise<void>,
    /changed between settlement and sealing/,
  );
});

test('init-only completion may seal without a model-settlement token or live Agent', async () => {
  const f = identityFixture();
  f.setLive(undefined);
  await f.sessions.seal?.('root');
  assert.deepEqual(f.calls, {inspect: 0, prompt: 0, resume: 0});
});
