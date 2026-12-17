import assert from 'node:assert/strict';
import {basename} from 'node:path';
import {test} from 'node:test';
import type {Mode} from '@sleepymug/tau/api';
import {placer} from './layout.ts';

/** Place the files of one run, each `[name, mode, the caller's path]`. */
function places(files: Array<[string, Mode, string]>): string[] {
  const place = placer();
  return files.map(([name, mode, host]) =>
    place(name, {mode, base: basename(host)}),
  );
}

test('each file goes in the folder of its mode, under its base name', () => {
  assert.deepEqual(
    places([
      ['notes', 'in', '/a/notes.md'],
      ['site', 'replace', '/b/site'],
      ['report', 'out', '/c/out/report.md'],
    ]),
    ['/taf/in/notes.md', '/taf/workspace/site', '/taf/out/report.md'],
  );
});

test('a file whose base name is taken in its folder goes in a folder of its own there, named for the file', () => {
  assert.deepEqual(
    places([
      ['a', 'in', '/a/notes.md'],
      ['b', 'in', '/b/notes.md'],
      ['c', 'in', '/c/notes.md'],
      ['d', 'out', '/d/notes.md'],
      ['e', 'in', '/e/.env'],
      ['f', 'in', '/f/.env'],
    ]),
    [
      '/taf/in/notes.md',
      '/taf/in/b/notes.md',
      '/taf/in/c/notes.md',
      '/taf/out/notes.md',
      '/taf/in/.env',
      '/taf/in/f/.env',
    ],
  );
});

test('a folder of its own takes no name another file has, nor does a later file take its name', () => {
  assert.deepEqual(
    places([
      ['a', 'in', '/a/b'],
      ['b', 'in', '/b/b'],
      ['c', 'in', '/c/b'],
      ['d', 'in', '/d/c'],
    ]),
    ['/taf/in/b', '/taf/in/b-1/b', '/taf/in/c/b', '/taf/in/d/c'],
  );
});
