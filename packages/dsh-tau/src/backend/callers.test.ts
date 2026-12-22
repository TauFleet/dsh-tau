import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {HandlerContext} from '@connectrpc/connect';
import {encodeCaller, HEADERS} from '@sleepymug/fleet-protocol/wire';
import {callerFrom} from './callers.ts';

/** A call's context, from box `id`, made under `parents`, as fleet says. */
function fromBox(id: string, parents: string[]): HandlerContext {
  return {
    requestHeader: new Headers({
      [HEADERS.caller]: encodeCaller({
        from: {case: 'box', value: {id, labels: {}, owner: 'dsh', parents}},
        caps: ['run/1'],
      }),
    }),
  } as unknown as HandlerContext;
}

test("a run's box, and a box made under it, on down, call as the run, its user's, from the box; another box as itself, its owner's; each holding the caps the gateway says", () => {
  const runOfBox = (box: string) =>
    box === 'box-run' ? {run: 'session-1', user: 'ann'} : undefined;
  const run = {kind: 'run', run: 'session-1', user: 'ann', caps: ['run/1']};
  assert.deepEqual(callerFrom(fromBox('box-run', []), runOfBox), {
    ...run,
    box: 'box-run',
  });
  assert.deepEqual(callerFrom(fromBox('box-a', ['box-run']), runOfBox), {
    ...run,
    box: 'box-a',
  });
  assert.deepEqual(
    callerFrom(fromBox('box-b', ['box-a', 'box-run']), runOfBox),
    {...run, box: 'box-b'},
  );
  assert.deepEqual(callerFrom(fromBox('box-c', ['box-other']), runOfBox), {
    kind: 'box',
    box: 'box-c',
    owner: 'dsh',
    caps: ['run/1'],
  });
});
