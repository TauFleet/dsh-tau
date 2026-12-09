// Test fixture only: deterministic evidence checks, not an engineering executor.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {hostname, tmpdir} from 'node:os';
import {join} from 'node:path';

const {files, args} = JSON.parse(readFileSync(process.env.TAU_CONTEXT, 'utf8'));
const project = files.project;
const command = process.argv[2];
const executor = join(project, 'executor');
const review = join(project, 'review');

if (command === 'execute') {
  mkdirSync(executor, {recursive: true});
  const result = {
    mechanism: 'shared-session',
    hostname: hostname(),
    ok: true,
    eda: args.eda === true,
  };
  if (result.eda) {
    const source = join(executor, 'smoke.v');
    const scratch = mkdtempSync(join(tmpdir(), 'fleet-trace-shared-eda-'));
    writeFileSync(
      source,
      'module tb; initial begin $display("TAUFLEET_SHARED_EDA_PASS"); $finish; end endmodule\n',
    );
    try {
      const simv = join(scratch, 'simv');
      const compile = execFileSync('vcs', ['-full64', source, '-o', simv], {
        cwd: scratch,
        encoding: 'utf8',
        timeout: 180000,
        maxBuffer: 8 * 1024 * 1024,
      });
      writeFileSync(join(executor, 'compile.log'), compile);
      const simulation = execFileSync(simv, [], {
        cwd: scratch,
        encoding: 'utf8',
        timeout: 30000,
      });
      writeFileSync(join(executor, 'simulation.log'), simulation);
      assert.match(simulation, /TAUFLEET_SHARED_EDA_PASS/u);
    } finally {
      // Exact fixture-owned mkdtemp allocation; no supplied project path is removed.
      rmSync(scratch, {recursive: true, force: true});
    }
  }
  writeFileSync(
    join(executor, 'report.json'),
    JSON.stringify(result, null, 2) + '\n',
  );
  console.log('EXECUTOR_JOB_PASS');
} else if (command === 'review') {
  const result = JSON.parse(
    readFileSync(join(executor, 'report.json'), 'utf8'),
  );
  assert.equal(result.ok, true);
  assert.equal(result.hostname, hostname());
  assert.equal(result.eda, args.eda === true);
  if (result.eda) {
    assert.match(
      readFileSync(join(executor, 'simulation.log'), 'utf8'),
      /TAUFLEET_SHARED_EDA_PASS/u,
    );
  }
  mkdirSync(review, {recursive: true});
  writeFileSync(
    join(review, 'findings.json'),
    JSON.stringify(
      {
        ok: true,
        hostname: hostname(),
        scope: 'infrastructure evidence only',
        reviewed: 'executor/report.json',
      },
      null,
      2,
    ) + '\n',
  );
  console.log('REVIEW_EVIDENCE_PASS');
} else if (command === 'collect') {
  const execution = JSON.parse(
    readFileSync(join(executor, 'report.json'), 'utf8'),
  );
  const findings = JSON.parse(
    readFileSync(join(review, 'findings.json'), 'utf8'),
  );
  assert.equal(execution.ok, true);
  assert.equal(findings.ok, true);
  assert.equal(execution.hostname, hostname());
  assert.equal(findings.hostname, hostname());
  writeFileSync(
    files.report,
    JSON.stringify(
      {
        ok: true,
        hostname: hostname(),
        scripted: true,
        engineeringSignoff: false,
        execution,
        findings,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('SHARED_PLUGIN_COLLECTION_PASS');
} else {
  throw new Error('expected execute, review or collect');
}
