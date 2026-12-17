import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {followMembers} from './members.ts';

test('a session dsh makes for an agent another session started joins that session, as dsh creates or resumes its agent', async () => {
  const ctx = new Context();
  const joined: Array<[string, string]> = [];
  followMembers(ctx, {
    join: (sessionId, parentId) => {
      joined.push([sessionId, parentId]);
      return parentId;
    },
  });
  const created = (header: {id: string; parentSession?: string}) =>
    (ctx as unknown as {emit(name: string, payload: unknown): void}).emit(
      'agent/created',
      {agent: {session: {header}}, source: 'startup'},
    );
  created({id: 'session-run'});
  created({id: 'session-child', parentSession: 'session-run'});
  assert.deepEqual(joined, [['session-child', 'session-run']]);
});
