import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {closeSync, constants, mkdtempSync, openSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

/**
 * The write end of a pipe whose reader is gone, as `| head` leaves it once it
 * read its lines: a named pipe in `dir`, opened at both ends, its reading end
 * closed.
 */
function readerGone(dir: string): number {
  const fifo = join(dir, 'pipe');
  execFileSync('mkfifo', [fifo]);
  const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
  const writer = openSync(fifo, constants.O_WRONLY);
  closeSync(reader);
  return writer;
}

test('the command whose reader of its errors is gone ends at once, 141, as SIGPIPE ends a program', t => {
  const dir = mkdtempSync(join(tmpdir(), 'epipe-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const writer = readerGone(dir);
  t.after(() => closeSync(writer));
  const ran = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('./cli.js', import.meta.url)),
      '/nonexistent/scenario.json',
    ],
    {stdio: ['ignore', 'ignore', writer]},
  );
  assert.equal(ran.status, 141);
});
