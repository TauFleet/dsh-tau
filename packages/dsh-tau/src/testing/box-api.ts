/**
 * A fake box's API, `fleet.box.v1.Box`, for tests, served from a folder in the
 * test's own process, as far as the runs, the box world and a harness use it:
 * trees put and got, what is at a path, what a folder holds, programs spawned,
 * as the test says each ends, and terminals.
 * @module @sleepymug/dsh-tau/testing/box-api
 */

import type {Stats} from 'node:fs';
import {lstat, readdir, readlink, stat} from 'node:fs/promises';
import {basename} from 'node:path';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError, type ConnectRouter} from '@connectrpc/connect';
import {
  Box,
  type FileInfo,
  FileInfoSchema,
  FileType,
  type GetRequest,
  type GetResponse,
  GetResponseSchema,
  type Program,
  type PutRequest,
  type SpawnRequest,
  type SpawnResponse,
  SpawnResponseSchema,
  type StatRequest,
  type TerminalRequest,
  type TerminalResponse,
  TerminalResponseSchema,
} from '@sleepymug/fleet-protocol/box';
import {
  packTree,
  pathEntry,
  unpackTree,
  writeTar,
} from '@sleepymug/fleet-protocol/pack';

/**
 * How a process a box spawns ends, after writing what it writes, as a test
 * says.
 */
export type Spawn = (
  program: {argv: string[]; cwd: string},
  write: (stream: 'stdout' | 'stderr', text: string) => void,
  signal: AbortSignal,
) => Promise<{code: number | null; signal: string | null}>;

/** The box an API is of. */
export interface ApiBox {
  /** Where a path in the box is, on this machine. */
  at: (path: string) => string;
  /** Asked as each call begins; throws unless the box is started. */
  reached: () => void;
  /** Put what the agent left in the box, unless it is there already. */
  leave: () => Promise<void>;
  /** Record a call, by its verb, which may fail it. */
  record: (verb: string, call: string) => void;
  spawn: Spawn;
}

/** A fake box's API, each call recorded. */
export class FakeBoxApi {
  constructor(private readonly box: ApiBox) {}

  /** Serve it on `router`. */
  routes(router: ConnectRouter): void {
    router.service(Box, {
      put: requests => this.put(requests),
      get: request => this.get(request),
      stat: request => this.stat(request),
      listDir: async ({path}) => {
        this.box.reached();
        const names = await readdir(this.box.at(path));
        return {entries: names.map(name => ({name}))};
      },
      spawn: (requests, {signal}) => this.spawn(requests, signal),
      terminal: requests => this.terminal(requests),
    });
  }

  private async put(requests: AsyncIterable<PutRequest>) {
    this.box.reached();
    const iterator = requests[Symbol.asyncIterator]();
    const first = await nextOf(iterator);
    const to = first?.case === 'path' ? first.value : '';
    this.box.record('put', `put ${to}`);
    await unpackTree(chunksOf(iterator), this.box.at(to));
    return {};
  }

  private async *get({path}: GetRequest): AsyncGenerator<GetResponse> {
    this.box.reached();
    this.box.record('get', `get ${path}`);
    await this.box.leave();
    const at = this.box.at(path);
    const info = await lstat(at).catch(() => undefined);
    if (info === undefined) {
      throw new ConnectError(`nothing at ${path}`, Code.NotFound);
    }
    const archive = info.isDirectory()
      ? packTree(at)
      : writeTar([(await pathEntry(at, basename(path))) as never]);
    for await (const chunk of archive) {
      yield create(GetResponseSchema, {chunk});
    }
  }

  private async stat({path, follow}: StatRequest): Promise<{info?: FileInfo}> {
    this.box.reached();
    await this.box.leave();
    const at = this.box.at(path);
    const found = follow ? stat(at) : lstat(at);
    const info = await found.catch(() => undefined);
    return info === undefined ? {} : {info: await fileInfo(at, info)};
  }

  private async *spawn(
    requests: AsyncIterable<SpawnRequest>,
    signal: AbortSignal,
  ): AsyncGenerator<SpawnResponse> {
    this.box.reached();
    const first = await nextOf(requests[Symbol.asyncIterator]());
    const start = first?.case === 'start' ? first.value : undefined;
    const program = programOf(start?.program);
    this.box.record('spawn', `spawn ${JSON.stringify(program)}`);
    yield spawnResponse({case: 'started', value: {pid: 1}});
    const written: Array<{stream: 'stdout' | 'stderr'; text: string}> = [];
    const write = (stream: 'stdout' | 'stderr', text: string): void => {
      written.push({stream, text});
    };
    const end = await this.box.spawn(program, write, signal);
    for (const {stream, text} of written) {
      yield spawnResponse({case: stream, value: Buffer.from(text)});
    }
    const exit = {code: end.code ?? undefined, signal: end.signal ?? ''};
    yield spawnResponse({case: 'exit', value: exit});
  }

  /**
   * A terminal that writes back what is typed, and whose program exits, with
   * 0, as `exit` is typed.
   */
  private async *terminal(
    requests: AsyncIterable<TerminalRequest>,
  ): AsyncGenerator<TerminalResponse> {
    this.box.reached();
    const iterator = requests[Symbol.asyncIterator]();
    const first = await nextOf(iterator);
    const start = first?.case === 'start' ? first.value : undefined;
    const asked = {
      ...programOf(start?.program),
      cols: start?.size?.cols,
      rows: start?.size?.rows,
    };
    this.box.record('terminal', `terminal ${JSON.stringify(asked)}`);
    yield terminalResponse({case: 'started', value: {pid: 1}});
    for await (const request of restOf(iterator)) {
      if (request.case === 'resize') {
        const {cols, rows} = request.value;
        this.box.record('resize', `resize ${cols}x${rows}`);
      } else if (request.case === 'input') {
        if (Buffer.from(request.value).toString() === 'exit\n') {
          yield terminalResponse({case: 'exit', value: {code: 0, signal: ''}});
          return;
        }
        yield terminalResponse({case: 'output', value: request.value});
      }
    }
  }
}

/** What the next of a call's requests asks; undefined after the last. */
async function nextOf<R>(
  requests: AsyncIterator<{request: R}>,
): Promise<R | undefined> {
  const next = await requests.next();
  return next.done === true ? undefined : next.value.request;
}

/** What each request left of a call's asks. */
async function* restOf<R>(
  requests: AsyncIterator<{request: R}>,
): AsyncGenerator<R> {
  for (
    let next = await requests.next();
    next.done !== true;
    next = await requests.next()
  ) {
    yield next.value.request;
  }
}

/** The bytes of the archive a put's requests carry, after its first. */
async function* chunksOf(
  requests: AsyncIterator<PutRequest>,
): AsyncGenerator<Uint8Array> {
  for await (const request of restOf(requests)) {
    if (request.case === 'chunk') yield request.value;
  }
}

/** The program a call asks for, as a call is recorded. */
function programOf(program: Program | undefined): {
  argv: string[];
  cwd: string;
} {
  return {argv: program?.argv ?? [], cwd: program?.cwd ?? '/'};
}

/** What is at `at`, as `info` says it. */
async function fileInfo(at: string, info: Stats): Promise<FileInfo> {
  const type = typeOf(info);
  return create(FileInfoSchema, {
    type,
    size: BigInt(info.size),
    mode: info.mode & 0o7777,
    modified: timestampFromDate(info.mtime),
    target: type === FileType.SYMLINK ? await readlink(at) : '',
    version: `${info.ino}:${info.size}:${info.mtimeMs}`,
  });
}

function typeOf(info: Stats): FileType {
  if (info.isFile()) return FileType.FILE;
  if (info.isDirectory()) return FileType.DIRECTORY;
  return info.isSymbolicLink() ? FileType.SYMLINK : FileType.OTHER;
}

function spawnResponse(
  response: MessageInitShape<typeof SpawnResponseSchema>['response'],
): SpawnResponse {
  return create(SpawnResponseSchema, {response});
}

function terminalResponse(
  response: MessageInitShape<typeof TerminalResponseSchema>['response'],
): TerminalResponse {
  return create(TerminalResponseSchema, {response});
}
