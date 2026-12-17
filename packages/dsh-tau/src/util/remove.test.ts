import assert from 'node:assert/strict';
import {chmod, mkdir, mkdtemp, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {removeTree} from './remove.ts';

test('a folder is removed with what it holds, folders its owner cannot write to as well', async () => {
  const root = await mkdtemp(join(tmpdir(), 'remove-'));
  const intent = join(root, 'call', 'intent');
  await mkdir(join(intent, 'refs'), {recursive: true});
  await writeFile(join(intent, 'refs', 'spec.md'), 'spec');
  await chmod(join(intent, 'refs'), 0o555);
  await chmod(intent, 0o555);
  await removeTree(join(root, 'call'));
  await assert.rejects(stat(join(root, 'call')), {code: 'ENOENT'});
  await removeTree(root);
});

test('a read-only folder beside many others is removed with them, as rm goes on removing those after it fails on it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'remove-'));
  const workspace = join(root, 'workspace');
  for (let run = 1; run <= 3; run++) {
    for (let task = 0; task < 20; task++) {
      const folder = join(workspace, 'Design', 'runs', `${run}`, `${task}`);
      await mkdir(join(folder, 'src'), {recursive: true});
      await writeFile(join(folder, 'src', 'top.sv'), 'module top; endmodule');
    }
  }
  await mkdir(join(workspace, 'intent'));
  await writeFile(join(workspace, 'intent', 'brainstorm.md'), '# A FIFO');
  await chmod(join(workspace, 'intent'), 0o555);
  await removeTree(workspace);
  await assert.rejects(stat(workspace), {code: 'ENOENT'});
  await removeTree(root);
});
