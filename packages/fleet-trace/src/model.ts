/**
 * The scripted model: an OpenAI-compatible chat endpoint on localhost, which
 * dsh's `llm-pi-ai` reaches as the provider `mock`. It answers the
 * scenario's conversation, a request with tools carrying the prompt, the
 * tau's or the session's, with the scenario's next step, one per tool result
 * it has had back, and its final text after the last; the conversation of a
 * run the scenario starts, a request with tools carrying one of the
 * scenario's phrases, likewise, with that phrase's script; any other
 * request, such as dsh's for a session title, with a word. Until it is told
 * the prompt, which a run's start answers with, it holds every request. It
 * writes each request it gets, whole, to its folder.
 * @module @sleepymug/fleet-trace/model
 */

import {writeFileSync} from 'node:fs';
import {createServer, type Server, type ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';
import {join} from 'node:path';

/** One step of a scenario: a call of a tool, with its arguments. */
export interface Step {
  tool: string;
  args: Record<string, unknown>;
  /** Wait for a user-role native completion notice matching this regexp. */
  waitFor?: string;
  /** Assert the preceding real tool result, instead of blindly advancing. */
  expectToolText?: string;
  /** Capture regexp group 1 from the latest matching tool result into args. */
  captures?: Record<string, string>;
  /** Repeat a waiting tool (e.g. job_output) until its result matches. */
  untilToolText?: string;
  /** Bounded retries for untilToolText; defaults to 16. */
  maxRepeats?: number;
}

/**
 * What the model does in a run the scenario's run starts, whose prompt holds
 * `match`.
 */
export interface Script {
  match: string;
  steps: Step[];
  final: string;
}

interface Message {
  role: string;
  content?: unknown;
  tool_call_id?: string;
}

/** Resolve explicit captures without interpreting other scenario strings. */
export function capturedArgs(
  step: Step,
  results: readonly string[],
): Record<string, unknown> {
  const values = new Map<string, string>();
  for (const [name, pattern] of Object.entries(step.captures ?? {})) {
    const found = [...results]
      .reverse()
      .map(value => new RegExp(pattern, 'u').exec(value))
      .find(match => match?.[1] !== undefined);
    if (found?.[1] === undefined) {
      throw new Error(`scripted capture did not match: ${name}`);
    }
    values.set(name, found[1]);
  }
  const expand = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(
        /\{\{capture:([a-zA-Z0-9_-]+)\}\}/gu,
        (_all, name: string) => {
          const found = values.get(name);
          if (found === undefined) {
            throw new Error(`undefined scripted capture: ${name}`);
          }
          return found;
        },
      );
    }
    if (Array.isArray(value)) return value.map(expand);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, expand(item)]),
      );
    }
    return value;
  };
  return expand(step.args) as Record<string, unknown>;
}

/** The scripted model, listening until it is closed. */
export class ScriptedModel {
  /**
   * The requests written, in order: their files, and whether each was the
   * run's.
   */
  readonly requests: Array<{file: string; run: boolean}> = [];
  /** Failed scripted assertions are surfaced, not hidden as success. */
  readonly errors: string[] = [];
  /**
   * The tau's prompt, which marks the run's conversation, once the run is
   * started.
   */
  private readonly known = Promise.withResolvers<string>();

  private constructor(
    private readonly server: Server,
    private readonly steps: readonly Step[],
    private readonly final: string,
    private readonly dir: string,
    private readonly scripts: readonly Script[],
  ) {}

  /**
   * Listen on a free port of localhost; requests are written to `dir`.
   * @param scripts - what it does in the runs the run starts.
   */
  static async start(
    steps: readonly Step[],
    final: string,
    dir: string,
    scripts: readonly Script[] = [],
  ): Promise<ScriptedModel> {
    const server = createServer((request, response) => {
      let raw = '';
      request.on('data', (chunk: Buffer) => {
        raw += chunk.toString();
      });
      request.on('end', () => {
        void model.answer(raw, response).catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          model.errors.push(message);
          if (!response.headersSent) {
            response.writeHead(500, {'content-type': 'application/json'});
          }
          response.end(JSON.stringify({error: message}));
        });
      });
    });
    const model = new ScriptedModel(server, steps, final, dir, scripts);
    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', resolve);
    });
    return model;
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  /** Tell the model the tau's prompt, which marks the run's conversation. */
  set prompt(text: string) {
    this.known.resolve(text);
  }

  close(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise(resolve => {
      this.server.close(() => {
        resolve();
      });
    });
  }

  private async answer(raw: string, response: ServerResponse): Promise<void> {
    const body = JSON.parse(raw === '' ? '{}' : raw) as {
      messages?: Message[];
      tools?: unknown[];
    };
    const messages = body.messages ?? [];
    const prompt = await this.known.promise;
    // A turn of a conversation offers tools; dsh's other requests, such as for
    // a title, which may quote the prompt, do not.
    const turn = (body.tools ?? []).length > 0;
    const says = (phrase: string): boolean =>
      turn &&
      messages.some(
        message => message.role === 'user' && text(message).includes(phrase),
      );
    const run = says(prompt);
    const script = run
      ? {steps: this.steps, final: this.final}
      : this.scripts.find(({match}) => says(match));
    const file = join(
      this.dir,
      `${String(this.requests.length + 1).padStart(3, '0')}${run ? '-run' : script === undefined ? '' : '-child'}.json`,
    );
    writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
    this.requests.push({file, run});
    const id = `mock-${this.requests.length}`;
    const chunk = (delta: object, finish: string | null): string =>
      `data: ${JSON.stringify({id, object: 'chat.completion.chunk', created: 0, model: 'mock-model', choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`;
    // Synthetic waits do not advance the scenario; a notice may wake the parent
    // without adding a normal tool result. Spawn children have their own
    // histories.
    const allResults = messages.filter(
      message =>
        message.role === 'tool' &&
        !message.tool_call_id?.startsWith('trace_wait_'),
    );
    const results = allResults.filter(
      message => !message.tool_call_id?.startsWith('trace_retry_'),
    );
    const previous =
      results.length === 0 ? undefined : script?.steps[results.length - 1];
    const retry =
      previous?.untilToolText !== undefined &&
      !new RegExp(previous.untilToolText, 'u').test(
        text(allResults.at(-1) ?? {role: 'tool'}),
      );
    if (
      retry &&
      allResults.length - results.length >= (previous?.maxRepeats ?? 16)
    ) {
      throw new Error('scripted waiting tool exceeded its retry limit');
    }
    const step = retry ? previous : script?.steps[results.length];
    const waiting =
      step?.waitFor !== undefined &&
      !messages.some(
        message =>
          message.role === 'user' &&
          new RegExp(step.waitFor as string, 'u').test(text(message)),
      );
    if (
      waiting &&
      messages.some(
        message =>
          message.role === 'user' &&
          /Background subagent [^\n]+ failed before it finished/u.test(
            text(message),
          ),
      )
    ) {
      throw new Error(
        'native child failed before the expected scripted completion marker',
      );
    }
    if (
      !waiting &&
      step?.expectToolText !== undefined &&
      !new RegExp(step.expectToolText, 'u').test(
        text(allResults.at(-1) ?? {role: 'tool'}),
      )
    ) {
      throw new Error(
        `scripted preceding tool assertion failed: ${step.expectToolText}`,
      );
    }
    const args = waiting
      ? {timeout_ms: 10000}
      : step === undefined
        ? {}
        : capturedArgs(step, allResults.map(text));
    response.writeHead(200, {'content-type': 'text/event-stream'});
    if (step !== undefined) {
      const call = {
        index: 0,
        id: `${waiting ? 'trace_wait_' : retry ? 'trace_retry_' : 'call_'}${this.requests.length}`,
        type: 'function',
        function: {
          name: waiting ? 'wait_agent' : step.tool,
          arguments: JSON.stringify(args),
        },
      };
      response.write(chunk({role: 'assistant', tool_calls: [call]}, null));
      response.write(chunk({}, 'tool_calls'));
    } else {
      response.write(
        chunk({role: 'assistant', content: script?.final ?? 'Title'}, null),
      );
      response.write(chunk({}, 'stop'));
      const usage = {
        prompt_tokens: 100,
        completion_tokens: 10,
        total_tokens: 110,
      };
      response.write(
        `data: ${JSON.stringify({id, object: 'chat.completion.chunk', created: 0, model: 'mock-model', choices: [], usage})}\n\n`,
      );
    }
    response.end('data: [DONE]\n\n');
  }
}

/** A message's text, whether a string or a list of parts. */
export function text(message: Message): string {
  const {content} = message;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map(part =>
      typeof part === 'object' &&
      part !== null &&
      typeof (part as {text?: unknown}).text === 'string'
        ? (part as {text: string}).text
        : '',
    )
    .join('');
}
