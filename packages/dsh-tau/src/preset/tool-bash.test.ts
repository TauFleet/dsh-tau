import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {ToolDefinition} from '@deepseek-ai/dsh-tools';
import * as toolBash from './tool-bash.ts';

/** bash as dsh's tool-bash declares it, with `properties`. */
function bash(properties: Record<string, unknown>): ToolDefinition {
  return {
    name: 'bash',
    description: "dsh's bash.",
    parameters: {type: 'object', properties},
  } as unknown as ToolDefinition;
}

const TIMEOUT = {
  type: 'number',
  description: 'The executor applies its configured default and cap.',
};

test('in a box, bash says what it does there, and that a command past its timeout is killed', () => {
  const tool = toolBash.boxed(
    bash({command: {type: 'string'}, timeoutMs: TIMEOUT}),
    false,
  );
  assert.equal(tool.description, `${toolBash.BASH} ${toolBash.FOREGROUND}`);
  assert.deepEqual(tool.parameters, {
    type: 'object',
    properties: {
      command: {type: 'string'},
      timeoutMs: {type: 'number', description: toolBash.BASH_TIMEOUT},
    },
  });
});

test('in a box, bash with background jobs says a long command runs as one, and keeps dsh’s word on a timeout that moves it there', () => {
  const properties = {
    command: {type: 'string'},
    timeoutMs: TIMEOUT,
    run_in_background: {type: 'boolean'},
  };
  const tool = toolBash.boxed(bash(properties), true);
  assert.equal(tool.description, `${toolBash.BASH} ${toolBash.BACKGROUND}`);
  assert.deepEqual(tool.parameters, {type: 'object', properties});
});
