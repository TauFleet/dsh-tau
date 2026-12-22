import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {systemPlatform} from './platform.ts';
import {serviceId} from './service-id.ts';

test("a home's service id is made once, and is the same each time after", async t => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tau-id-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const file = join(home, 'tau', 'service-id');
  const id = await serviceId(file, systemPlatform());
  assert.match(id, /^[A-Za-z0-9._-]+$/u);
  assert.equal(await serviceId(file, systemPlatform()), id);
});
