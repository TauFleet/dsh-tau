/**
 * The box terminal's calls to the shells' routes on dsh's web connection,
 * below `api/tau/shell/`, as the page's own fetches, which carry its sign-in
 * (docs/dsh-tau/shell/index.md).
 * @module @sleepymug/dsh-tau/client/shell/api
 */

/** How a shell's program ended, as the host says it. */
export interface ShellEnd {
  code: number | null;
  signal: string | null;
  error?: string;
}

/** What a shell writes, then how it ended. */
export type ShellFrame = {output: string} | {exit: ShellEnd};

/** An open shell, and the tab that opened it. */
export interface ShellInfo {
  id: string;
  tab: string;
}

/** The shells' routes, as the box terminal calls them. */
export interface ShellApi {
  /** A session's open shells. */
  list(sessionId: string): Promise<ShellInfo[]>;
  /**
   * Open a shell for a tab of a session's.
   * @returns its id; undefined for a session that is not a tau's.
   */
  open(
    sessionId: string,
    tab: string,
    size: {cols: number; rows: number},
  ): Promise<string | undefined>;
  /**
   * Follow a shell until it ends, the connection drops, or the signal aborts,
   * telling `frame` each frame.
   * @returns false for a shell that is not open.
   */
  follow(
    id: string,
    signal: AbortSignal,
    frame: (frame: ShellFrame) => void,
  ): Promise<boolean>;
  input(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
}

/** A call the host refused, with what it said. */
export class ShellApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ShellApiError';
  }
}

/**
 * The routes over `fetch`, relative to `base`, the page's address, so that a
 * proxy's mount prefix is kept.
 */
export function httpShellApi(
  base: string,
  fetcher: typeof fetch = fetch,
): ShellApi {
  const url = (path: string): string =>
    new URL(`api/tau/shell/${path}`, base).href;
  const post = async (path: string, body: unknown): Promise<Response> =>
    await fetcher(url(path), {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(body),
    });
  const ok = async (response: Response): Promise<Response> => {
    if (response.ok) return response;
    const said = (await response.json().catch(() => undefined)) as
      {error?: string} | undefined;
    throw new ShellApiError(
      response.status,
      said?.error ?? `${response.status} ${response.statusText}`,
    );
  };
  return {
    async list(sessionId) {
      const response = await ok(
        await fetcher(url(`list?sessionId=${encodeURIComponent(sessionId)}`)),
      );
      return ((await response.json()) as {shells: ShellInfo[]}).shells;
    },
    async open(sessionId, tab, size) {
      const response = await post('open', {sessionId, tab, ...size});
      if (response.status === 404) return undefined;
      return ((await (await ok(response)).json()) as {id: string}).id;
    },
    async follow(id, signal, frame) {
      const response = await fetcher(
        url(`output?id=${encodeURIComponent(id)}`),
        {signal},
      );
      if (response.status === 404) return false;
      const body = (await ok(response)).body;
      if (body === null) return true;
      const reader = body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      try {
        for (;;) {
          const {done, value} = await reader.read();
          if (done) return true;
          rest += value;
          let end = rest.indexOf('\n');
          while (end !== -1) {
            frame(JSON.parse(rest.slice(0, end)) as ShellFrame);
            rest = rest.slice(end + 1);
            end = rest.indexOf('\n');
          }
        }
      } finally {
        reader.releaseLock();
      }
    },
    async input(id, data) {
      await ok(await post('input', {id, data}));
    },
    async resize(id, cols, rows) {
      await ok(await post('resize', {id, cols, rows}));
    },
    async close(id) {
      const response = await post('close', {id});
      if (response.status !== 404) await ok(response);
    },
  };
}
