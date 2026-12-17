import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {EntryOptions} from '@deepseek-ai/cordis-plugin-loader';
import {rowsOf} from './box.ts';

/** The rows of the box's group, by their module. */
function modules(config: Parameters<typeof rowsOf>[0]): string[] {
  const [group] = rowsOf(config) as unknown as Array<{
    isolate: unknown;
    config: Array<{name: string}>;
  }>;
  assert.deepEqual(group?.isolate, {fs: true, subprocess: true, shell: true});
  return (group?.config ?? []).map(({name}) => name);
}

/** A row of the harness's own. */
const MINE: EntryOptions = {id: 'mine', name: '@me/mine'};

test("a preset's box is one group, isolating the box, with its file system, its processes, bash and the file tools, and what its config asks beside, the harness's own rows last", () => {
  assert.deepEqual(modules({}), [
    '@sleepymug/dsh-arun/world/box-fs',
    '@sleepymug/dsh-arun/world/box-subprocess',
    '@deepseek-ai/dsh-bash-local',
    '@sleepymug/dsh-arun/preset/tool-bash',
    '@deepseek-ai/dsh-tool-fs',
  ]);
  assert.deepEqual(
    modules({
      background: true,
      subagents: true,
      skills: ['/opt/skills'],
      plugins: [MINE],
    }).slice(5),
    [
      '@deepseek-ai/dsh-tool-jobs',
      '@deepseek-ai/dsh-tool-subagent',
      '@deepseek-ai/dsh-tool-subagent-control',
      '@deepseek-ai/dsh-skill-filesystem',
      '@deepseek-ai/dsh-tool-skill',
      '@me/mine',
    ],
  );
});
