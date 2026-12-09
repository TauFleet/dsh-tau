// Real shared-file/process evidence for native lifecycle tests; no EDA/domain dependency.
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {hostname} from 'node:os';
import {join} from 'node:path';

const {files} = JSON.parse(readFileSync(process.env.TAU_CONTEXT, 'utf8'));
const project = files.project;
mkdirSync(project, {recursive: true});
const [command, role, id] = process.argv.slice(2);
const file = name => join(project, name);
const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
const write = (name, value) =>
  writeFileSync(file(name), JSON.stringify(value, null, 2) + '\n');
const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
};
const sameHost = value => assert.equal(value.hostname, hostname());
async function barrier(predicate, label, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() >= deadline)
      throw new Error(`fixture barrier timed out: ${label}`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

if (command === 'record') {
  assert.match(id, /^[A-Za-z0-9_-]+$/u);
  assert.ok(['child', 'target', 'survivor'].includes(role));
  write(`${role}-agent.json`, {id});
  console.log(`${role.toUpperCase()}_AGENT_ID=${id}`);
} else if (command === 'first') {
  assert.equal(existsSync(file('continuation.json')), false);
  write('continuation.json', {
    hostname: hostname(),
    counter: 1,
    history: ['first'],
  });
  console.log('FIRST_TURN_FILE_PASS');
} else if (command === 'second') {
  const state = read('continuation.json');
  sameHost(state);
  assert.equal(state.counter, 1);
  assert.deepEqual(state.history, ['first']);
  write('continuation.json', {
    ...state,
    counter: 2,
    history: [...state.history, 'second'],
  });
  console.log('SECOND_TURN_FILE_PASS');
} else if (command === 'collect-continuation') {
  const state = read('continuation.json');
  sameHost(state);
  assert.equal(state.counter, 2);
  assert.deepEqual(state.history, ['first', 'second']);
  writeFileSync(
    files.report,
    JSON.stringify(
      {
        ok: true,
        mechanism: 'native-cold-continuation',
        childId: read('child-agent.json').id,
        hostname: hostname(),
        state,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('COLD_CONTINUATION_DELIVERY_PASS');
} else if (command === 'block') {
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.on(signal, () => {
      write('blocker.stopped.json', {
        hostname: hostname(),
        pid: process.pid,
        signal,
      });
      process.exit(signal === 'SIGTERM' ? 143 : 130);
    });
  write('blocker.started.json', {hostname: hostname(), pid: process.pid});
  await barrier(
    () => existsSync(file('blocker.release')),
    'blocker should be interrupted',
  );
  write('blocker.unexpected.json', {
    error: 'blocker was released without cancellation',
  });
  throw new Error('blocker must not finish normally');
} else if (command === 'survive') {
  write('survivor.started.json', {hostname: hostname(), pid: process.pid});
  await barrier(
    () => existsSync(file('survivor.release')),
    'survivor release after target termination',
  );
  const stopped = read('blocker.stopped.json');
  sameHost(stopped);
  assert.equal(alive(stopped.pid), false);
  write('survivor.result.json', {
    ok: true,
    hostname: hostname(),
    pid: process.pid,
    survivedTargetInterrupt: true,
  });
  console.log('SURVIVOR_WORK_PASS');
} else if (command === 'wait-ready') {
  await barrier(
    () =>
      existsSync(file('blocker.started.json')) &&
      existsSync(file('survivor.started.json')),
    'both children running',
  );
  const blocked = read('blocker.started.json');
  const survivor = read('survivor.started.json');
  sameHost(blocked);
  sameHost(survivor);
  assert.equal(alive(blocked.pid), true);
  assert.equal(alive(survivor.pid), true);
  assert.notEqual(read('target-agent.json').id, read('survivor-agent.json').id);
  write('both-running.json', {
    ok: true,
    hostname: hostname(),
    targetPid: blocked.pid,
    survivorPid: survivor.pid,
  });
  console.log('BOTH_NATIVE_CHILDREN_RUNNING');
} else if (command === 'release-survivor') {
  const stopped = read('blocker.stopped.json');
  sameHost(stopped);
  assert.equal(alive(stopped.pid), false);
  assert.equal(alive(read('survivor.started.json').pid), true);
  write('survivor.release', {afterTargetStopped: true});
  console.log('TARGET_STOPPED_SURVIVOR_STILL_RUNNING');
} else if (command === 'collect-interrupt') {
  const stopped = read('blocker.stopped.json');
  const survivor = read('survivor.result.json');
  sameHost(stopped);
  sameHost(survivor);
  assert.equal(alive(stopped.pid), false);
  assert.equal(survivor.ok, true);
  assert.equal(survivor.survivedTargetInterrupt, true);
  assert.equal(existsSync(file('blocker.unexpected.json')), false);
  assert.ok(['SIGTERM', 'SIGINT'].includes(stopped.signal));
  assert.equal(read('both-running.json').ok, true);
  writeFileSync(
    files.report,
    JSON.stringify(
      {
        ok: true,
        mechanism: 'targeted-native-interrupt',
        hostname: hostname(),
        targetId: read('target-agent.json').id,
        survivorId: read('survivor-agent.json').id,
        stopped,
        survivor,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('TARGETED_INTERRUPT_DELIVERY_PASS');
} else {
  throw new Error('unknown lifecycle fixture command');
}
