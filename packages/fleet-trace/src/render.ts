/**
 * What the model was sent, as files to read: of one request, the system
 * prompt as it is, each tool as the model gets it, and the conversation,
 * each call with its arguments and each result as sent.
 * @module @sleepymug/fleet-trace/render
 */

import {mkdirSync, writeFileSync} from 'node:fs';
import {extname, join} from 'node:path';
import {text} from './model.ts';

interface Message {
  role: string;
  content?: unknown;
  tool_calls?: Array<{
    id: string;
    function: {name: string; arguments: string};
  }>;
  tool_call_id?: string;
}

interface Request {
  messages?: Message[];
  tools?: Array<{function: {name: string}}>;
}

/**
 * Write a request's system prompt to `system-prompt.md`, each tool to
 * `tools/<name>.json`, and the rest of its messages to `conversation.md`.
 */
export function render(request: Request, out: string): void {
  const messages = request.messages ?? [];
  const system = messages.filter(message => message.role === 'system');
  writeFileSync(
    join(out, 'system-prompt.md'),
    `${system.map(text).join('\n')}\n`,
  );
  mkdirSync(join(out, 'tools'), {recursive: true});
  for (const tool of request.tools ?? []) {
    writeFileSync(
      join(out, 'tools', `${tool.function.name}.json`),
      `${JSON.stringify(tool, null, 2)}\n`,
    );
  }
  const parts = messages.flatMap(partsOf);
  writeFileSync(join(out, 'conversation.md'), parts.join('\n'));
}

/** The conversation's parts a message is; none of a system prompt. */
function partsOf(message: Message): string[] {
  switch (message.role) {
    case 'user':
      return [`## user\n\n${text(message)}\n`];
    case 'assistant':
      return assistantParts(message);
    case 'tool':
      return [resultPart(message)];
    default:
      return [];
  }
}

/** What an assistant's message says, if anything, then each call it makes. */
function assistantParts(message: Message): string[] {
  const parts: string[] = [];
  const said = text(message);
  if (said !== '') parts.push(`## assistant\n\n${said}\n`);
  for (const {id, function: called} of message.tool_calls ?? []) {
    parts.push(
      `## assistant calls ${called.name} (${id})\n\n${argumentsOf(called.arguments)}`,
    );
  }
  return parts;
}

/** A tool's result, as sent, and indented if it is JSON. */
function resultPart(message: Message): string {
  const result = text(message);
  const failed = result.startsWith('Error: ') ? ', an error' : '';
  return `## tool result (${message.tool_call_id ?? '?'})${failed}\n\n${fenced(result)}${indented(result)}`;
}

/**
 * A call's arguments; a command, which may carry a program, or what a call
 * writes, in a block of its own, in its language.
 */
function argumentsOf(json: string): string {
  const args = JSON.parse(json) as Record<string, unknown>;
  if (typeof args.command === 'string') {
    const {command, ...rest} = args;
    return `${fencedJson(rest)}\n${fenced(command, 'sh')}`;
  }
  if (typeof args.content !== 'string') return fencedJson(args);
  const {content, ...rest} = args;
  const path = rest.file_path;
  const language = typeof path === 'string' ? extname(path).slice(1) : '';
  return `${fencedJson(rest)}\n${fenced(content, language)}`;
}

/**
 * A result that is JSON, an error's after its `Error: `, indented, after the
 * result as sent.
 */
function indented(result: string): string {
  try {
    const value: unknown = JSON.parse(result.replace(/^Error: /u, ''));
    return `\nindented:\n\n${fencedJson(value)}`;
  } catch {
    return '';
  }
}

/** A value as JSON, indented, in a fenced block. */
function fencedJson(value: unknown): string {
  return fenced(JSON.stringify(value, null, 2), 'json');
}

/** A fenced block, its fence longer than any run of backticks in the text. */
function fenced(body: string, language = ''): string {
  const runs = [...body.matchAll(/`+/gu)].map(match => match[0].length);
  const fence = '`'.repeat(Math.max(2, ...runs) + 1);
  return `${fence}${language}\n${body.replace(/\n$/u, '')}\n${fence}\n`;
}
