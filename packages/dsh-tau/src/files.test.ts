import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {readAgent} from '@sleepymug/tau/api';
import {packCall} from '@sleepymug/tau/wire-tar';
import {admitFiles, fetchOutputs} from './files.ts';
import {FakeFleet} from './testing/fleet.ts';

/** A folder of the test's, removed after it. */
async function folder(t: {
  after(fn: () => Promise<void>): void;
}): Promise<string> {
  const work = await mkdtemp(join(tmpdir(), 'dsh-tau-files-'));
  t.after(() => rm(work, {recursive: true, force: true}));
  return work;
}

/** An agent that reads notes into a project it changes, and writes a report. */
const AGENT = readAgent({
  name: 'notes',
  files: {
    notes: {kind: 'dir', mode: 'in', description: 'The notes.'},
    project: {kind: 'dir', mode: 'replace', description: 'The project.'},
    report: {kind: 'file', mode: 'out', description: 'What changed.'},
  },
  args: {
    type: 'object',
    properties: {style: {type: 'string', description: 'How to write.'}},
  },
});

test("a call's files are laid out where the harness places each, a place in another's after it, and its args name their places", async t => {
  const work = await folder(t);
  await mkdir(join(work, 'notes'));
  await writeFile(join(work, 'notes', 'a.md'), 'A');
  await mkdir(join(work, 'site'));
  await writeFile(join(work, 'site', 'index.md'), '# Home');
  const call = packCall({
    agent: 'notes',
    envelope: {
      files: {
        notes: {mode: 'in', kind: 'dir', base: 'notes'},
        project: {mode: 'replace', kind: 'dir', base: 'site'},
        report: {mode: 'out', kind: 'file', base: 'report.md'},
      },
      args: {style: 'Add ${notes} to ${project}.'},
    },
    inputs: {notes: join(work, 'notes'), project: join(work, 'site')},
  });
  const layout = join(work, 'layout');

  const admitted = await admitFiles(call, AGENT, layout, (name, {base}) =>
    name === 'notes' ? `/work/site/${base}` : `/work/${base}`,
  );

  assert.deepEqual(admitted.places, {
    notes: '/work/site/notes',
    project: '/work/site',
    report: '/work/report.md',
  });
  assert.deepEqual(admitted.args, {
    style: 'Add /work/site/notes to /work/site.',
  });
  assert.equal(admitted.files['project']?.description, 'The project.');
  assert.deepEqual((await readdir(join(layout, 'work', 'site'))).sort(), [
    'index.md',
    'notes',
  ]);
  assert.equal(
    await readFile(join(layout, 'work', 'site', 'notes', 'a.md'), 'utf8'),
    'A',
  );
  assert.deepEqual(await readdir(work), ['layout', 'notes', 'site']);
});

test('a file given as a reference has a place its args name, with nothing laid out there, and nothing is got back from it', async t => {
  const work = await folder(t);
  const call = packCall({
    agent: 'notes',
    envelope: {
      files: {
        notes: {mode: 'in', kind: 'dir', base: 'notes', ref: 'vol:notes'},
        project: {mode: 'replace', kind: 'dir', base: 'project', ref: 'vol:p'},
        report: {mode: 'out', kind: 'file', base: 'report.md'},
      },
      args: {style: 'Add ${notes} to ${project}.'},
    },
    inputs: {},
  });
  const layout = join(work, 'layout');

  const {args, files} = await admitFiles(
    call,
    AGENT,
    layout,
    (name, {base}) => `/work/${base}`,
  );

  assert.deepEqual(args, {style: 'Add /work/notes to /work/project.'});
  assert.deepEqual(files['project'], {
    mode: 'replace',
    kind: 'dir',
    base: 'project',
    ref: 'vol:p',
    description: 'The project.',
    place: '/work/project',
  });
  assert.deepEqual(await readdir(join(layout, 'work')), []);

  const fleet = new FakeFleet(work);
  const id = await fleet.create({env: {}, grant: []});
  const box = fleet.box(id);
  await box.start();
  await mkdir(join(fleet.root(id), 'work', 'project'), {recursive: true});
  await writeFile(join(fleet.root(id), 'work', 'report.md'), 'Added A.');
  const into = join(work, 'into');
  assert.deepEqual(
    await fetchOutputs(
      {id, api: box.api, get: from => box.get(from)},
      files,
      into,
    ),
    {report: join(into, 'work', 'report.md')},
  );
  assert.deepEqual(await readdir(join(into, 'work')), ['report.md']);
});

test('an output is what is at its place in the box, less what the harness leaves out, its symlinks repaired as tau takes them', async t => {
  const work = await folder(t);
  const fleet = new FakeFleet(work);
  const id = await fleet.create({env: {}, grant: []});
  const box = fleet.box(id);
  await box.start();
  const site = join(fleet.root(id), 'work', 'site');
  await mkdir(join(site, 'notes'), {recursive: true});
  await writeFile(join(site, 'notes', 'a.md'), 'A');
  await mkdir(join(site, 'build'));
  await writeFile(join(site, 'build', 'lib.so'), 'ELF');
  await writeFile(join(site, 'index.md'), '# Home');
  // As a tool leaves them: a link to an absolute path in the output, one to
  // nothing, and one as tau takes it.
  await symlink('/work/site/build/lib.so', join(site, 'build', 'current.so'));
  await symlink('/work/site/build/gone.so', join(site, 'build', 'old.so'));
  await symlink('index.md', join(site, 'home.md'));
  const into = join(work, 'into');

  const outputs = await fetchOutputs(
    {id, api: box.api, get: from => box.get(from)},
    {
      notes: {mode: 'in', place: '/work/site/notes'},
      project: {mode: 'replace', place: '/work/site'},
    },
    into,
    {
      leave: (file, path) => file === 'project' && path === 'notes',
      links: 'repair',
    },
  );

  const project = join(into, 'work', 'site');
  assert.deepEqual(outputs, {project});
  assert.deepEqual((await readdir(project)).sort(), [
    'build',
    'home.md',
    'index.md',
  ]);
  assert.deepEqual((await readdir(join(project, 'build'))).sort(), [
    'current.so',
    'lib.so',
  ]);
  assert.equal(await readlink(join(project, 'build', 'current.so')), 'lib.so');
  assert.equal(await readlink(join(project, 'home.md')), 'index.md');
});
