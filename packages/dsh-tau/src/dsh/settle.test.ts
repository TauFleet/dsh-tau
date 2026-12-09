import assert from 'node:assert/strict';
import {test} from 'node:test';
import {settleWork} from './settle.ts';

const SIGNAL = new AbortController().signal;

test('an idle main agent without child work reaches a stable observation', async () => {
  let idles = 0;
  let joins = 0;
  await settleWork(
    {
      idle: async () => {
        idles++;
      },
      join: async () => {
        joins++;
        return false;
      },
      sequence: () => 1,
    },
    SIGNAL,
  );
  assert.equal(idles, 2);
  assert.equal(joins, 1);
});

test('child settlement notices and parent replies are joined before finishing', async () => {
  let sequence = 1;
  let joins = 0;
  let pendingReply = false;
  let replies = 0;
  await settleWork(
    {
      idle: async () => {
        if (pendingReply) {
          pendingReply = false;
          sequence++;
          replies++;
        }
      },
      join: async () => {
        joins++;
        if (joins > 2) return false;
        // The first completion wakes the parent, which can start another child.
        sequence++;
        pendingReply = true;
        return true;
      },
      sequence: () => sequence,
    },
    SIGNAL,
  );
  assert.equal(joins, 3);
  assert.equal(replies, 2);
  assert.equal(sequence, 5);
});

test('new main-session input during an empty child check forces another pass', async () => {
  let sequence = 1;
  let joins = 0;
  await settleWork(
    {
      idle: async () => {},
      join: async () => {
        if (++joins === 1) sequence++;
        return false;
      },
      sequence: () => sequence,
    },
    SIGNAL,
  );
  assert.equal(joins, 2);
});

test('cancellation interrupts an idle wait without waiting for its promise', async () => {
  const cancel = new AbortController();
  const waiting = settleWork(
    {
      idle: () => new Promise<void>(() => {}),
      join: async () => false,
      sequence: () => 1,
    },
    cancel.signal,
  );
  cancel.abort(new Error('stop the run'));
  await assert.rejects(waiting, /stop the run/u);
});

test('cancellation interrupts child joining and a failed join is not success', async () => {
  const cancel = new AbortController();
  const entered = Promise.withResolvers<void>();
  const waiting = settleWork(
    {
      idle: async () => {},
      join: () => {
        entered.resolve();
        return new Promise<boolean>(() => {});
      },
      sequence: () => 1,
    },
    cancel.signal,
  );
  await entered.promise;
  cancel.abort(new Error('cancel child wait'));
  await assert.rejects(waiting, /cancel child wait/u);
  await assert.rejects(
    settleWork(
      {
        idle: async () => {},
        join: async () => {
          throw new Error('child cleanup failed');
        },
        sequence: () => 1,
      },
      SIGNAL,
    ),
    /child cleanup failed/u,
  );
});
