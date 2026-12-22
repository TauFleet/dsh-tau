import assert from 'node:assert/strict';
import {test} from 'node:test';
import {rowsOf} from './base.ts';

test("a preset's base is box-prompt, with the base's config, box-reset, start-model and compaction, isolated in a group of its own", () => {
  const rows = rowsOf({after: 'mine:where'}) as unknown as Array<{
    id: string;
    name: string;
    config?: unknown;
    isolate?: unknown;
  }>;
  assert.deepEqual(
    rows.map(({id, name}) => [id, name]),
    [
      ['box-prompt', '@sleepymug/dsh-tau/preset/prompt'],
      ['box-reset', '@sleepymug/dsh-tau/preset/reset'],
      ['start-model', '@sleepymug/dsh-tau/preset/model'],
      ['compaction', 'cordis:group'],
    ],
  );
  assert.deepEqual(rows[0]?.config, {after: 'mine:where'});
  assert.deepEqual(rows[3]?.isolate, {
    compaction: true,
    toolResultPruner: true,
  });
});
