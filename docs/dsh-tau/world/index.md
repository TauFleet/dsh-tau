# dsh-tau/world

The world of a tau's session's tools: its bash and file tools work on the
files of its box and run its processes there, and on nothing of the
host's. dsh's web UI and host plane stay as dsh has them for every
session, a tau's too: the sidebar's files and terminal of a tau's session
are its project folder's, on the host, not its box's; the box terminal
opens a shell in the box from the web UI (docs/dsh-tau/shell/index.md).

## Provides

Two dsh services of the `tau` agent preset's own (docs/dsh-tau/tau/index.md),
in its `box` group, which isolates `fs`, `subprocess` and `shell`, so only
the preset's tools reach them, with dsh's local bash over them as their
`shell`:

| Row | Module | Service |
|---|---|---|
| `box-fs` | `@sleepymug/dsh-tau/world/box-fs` | `ctx.fs` of the boxes, and of nothing else |
| `box-subprocess` | `@sleepymug/dsh-tau/world/box-subprocess` | `ctx.subprocess` of the boxes, and of nothing else |

And one at the top, which dsh-tau's `cordis.patch.yml` mounts in place of
dsh-base's `spill-local`, which it disables:

| Row | Module | Service |
|---|---|---|
| `tau-world-spill` | `@sleepymug/dsh-tau/world/spill` | `ctx.spillStore`, a `SpillStore`, dsh's local one for every session that is not a tau's |

## Design

- **Whose call it is:** the session of the agent whose turn makes the
  call (`ctx.agents.currentInitiator()`), and no other. A call is a box's
  when that session is a tau's, which the runs of taus know at once
  (`ctx.tauRuns.isTau`, docs/dsh-tau/tau/index.md). A call outside every
  turn is no box's, such as the web UI's list of a session's skills, which
  dsh serves from the catalog the session's turns read; before its first
  turn, a tau's session lists none of its tau's skills there.
- **Only the boxes.** A path that is no box's is `FS_NOT_FOUND`, and a
  process of a session that is not a tau's is refused. So a session a
  person gives the `tau` preset in the web UI reaches nothing of the host
  through its tools, and dsh's local bash, unconfined, as a box needs, runs
  only in a box. Neither service has a sandbox mode, so the tools offer no
  wider access: a box is its session's to change.
- **The box** of a session comes from `ctx.tauRuns.hold`, which starts it
  if it is not running, as after a restart, the run's end or an idle stop,
  and which each use occupies until it is done, so the box is not stopped
  for being idle under it (docs/dsh-tau/tau/index.md): a file call while it
  runs, `which` while it runs, and a process until it exits. Each call is
  one of the box API's, `fleet.box.v1.Box`, which the gateway carries to
  the helper of the box, started, and which starts nothing
  (https://github.com/TauFleet/fleet/blob/main/docs/fleet-sdk/index.md).
- **Files.** A call that names a path, `resolve` and `lstat`, goes to the
  box of the session it is for; a path in the session's project is in its
  working directory, `/tau/workspace` (`ctx.tauRuns.boxPath`), and so is a
  relative path without a `cwd`. The targets a box gives are keyed by its
  session, written `tau-box://<session><path>`, with the plain path in the
  box as their display and process paths, so a call that takes a target
  goes to the box its key names. The box's files are served over its API
  as dsh's local file system has files on the host (`box-files.ts`):
  `resolve` is `Box.Resolve`, a target's key where its path leads, every
  symlink followed, or, for a path to nothing, its nearest folder that is
  there, and its display path the path as named; `stat` and `lstat` are
  `Box.Stat`, following the last symlink or not, and a version is the
  box's, `FileInfo.version`, which changes whenever the file does;
  `readText` is the file whole, UTF-8, a NUL in its first 8 KiB making it
  binary, `FS_NOT_TEXT`, and its text streams in one chunk; `readBytes`
  and `readByteRange` are `Box.ReadFile`, and `listDir` `Box.ListDir`. Its
  failures are `FsError`s, by the call's code: `not_found` is
  `FS_NOT_FOUND`, `permission_denied` `FS_PERMISSION_DENIED`, `aborted`
  `FS_STALE_VERSION`, `canceled` `FS_ABORTED`, and any other
  `FS_IO_ERROR`. Nothing watches a box's files.
- **Writes and edits.** `writeText` is `Box.WriteFile`, which replaces the
  file whole, through its symlinks, keeping its permission bits, its
  folders made if missing. Its guard is checked by the box as it puts the
  file in place, so a file changed since it was read is not overwritten:
  `createIfAbsent` writes exclusively, a file there `FS_NOT_OBSERVED`;
  `replaceIfVersion` writes only if the file is still at the version,
  else `FS_STALE_VERSION`. `editText` reads the file, replaces literal
  text, keeping its line endings, CRLF or LF, and writes it guarded by the
  version it read.
- **Host files.** No host file is in a box (`processPathFromHostPath`
  gives none), so the model of a tau's session is told of no host path,
  such as an attachment's in dsh's store.
- **Processes.** A tau's session's process runs in its box, in a process
  group of its own, in the folder dsh names, the session's project, a host
  folder, put in `/tau/workspace` in the box (`ctx.tauRuns.boxPath`). It
  is one `Box.Spawn` call, for as long as it runs, and serves what dsh's
  bash asks: stdin ignored or given as data, then closed, and stdout and
  stderr collected into dsh's own in-memory tails (`OutputCollector`) as
  the box sends them. Its environment is the box's, with its run's context
  and its services', and what dsh gives it, but dsh's own variables,
  `DSH_*`, which tell of the host, such as the dsh home and the web UI's
  URL, and the host's `PATH` and `HOME`, which are false in a box, so the
  box's own stand: its PATH has the services' commands first, then the
  image's; the call gives what dsh adds as its environment; a name dsh
  gives no value, which dsh removes from its own environment, the host's,
  it leaves out, a box having nothing of the host's to remove.
  Terminating it, or aborting its signal, sends its group SIGTERM, and,
  after its grace period, cancels the call, which has the box end the
  group; so does this service's unloading. `resolveExecutable` is
  `Box.Which`, whose empty answer, for a program not there, is dsh's
  `SubprocessExecutableNotFoundError`.
- **Spill files.** dsh saves a tool result too big for the conversation
  to a spill file its model is told to read. A tau's session's would sit
  on the host, where its model does not look, so `tau-world-spill` refuses
  them, and dsh keeps the result inline, as it does when a store fails,
  with a warning in its log. Every other session's are dsh's local
  store's, which `tau-world-spill` mounts in a context that isolates
  `spillStore`, so that only it sees it.

## Not yet

- **No spill files** for a tau's session: bash says a box process's full
  output is unavailable, and big tool results stay inline.
- **Not served for a box:** terminals, raw pipes and the control channel;
  the box terminal's shells are the box API's own
  (docs/dsh-tau/shell/index.md).
- **The web UI shows the host** for a tau's session: its sidebar's files
  and terminal, `@` file mentions and the changed-files card are its
  project folder's on the host, which its box does not mount; a file
  uploaded to it is in dsh's store on the host, where its model cannot read
  it.

## Built on

- `@deepseek-ai/dsh-fs` and `@deepseek-ai/dsh-subprocess`, whose
  `FileSystem` and `SubprocessRuntime` the services extend.
- `@deepseek-ai/dsh-subprocess-local`, for its `OutputCollector`;
  `@deepseek-ai/dsh-spill`, whose `SpillStore` the spill service extends,
  and `@deepseek-ai/dsh-spill-local`, which it mounts for the sessions
  that are not a tau's.
- `@deepseek-ai/dsh-agent`, for whose call it is.
- `ctx.tauRuns` (dsh-tau/tau), and the boxes of fleet's gateway
  through it, with their API, `fleet.box.v1.Box`, of
  `@sleepymug/fleet-protocol/box`, over `@connectrpc/connect` and
  `@bufbuild/protobuf`.

These are runtime imports, so they must be the copies the running dsh
loaded: run the repository's dsh, `pnpm exec dsh`.

## How it runs

With dsh-tau in the `web` profile's bundles, and `fleet serve` running,
`pnpm exec dsh web` mounts the services. After `tau start --adaptor fleet`
(https://github.com/TauFleet/tau/blob/main/docs/spec/client.md), the session's bash and file tools work in its
box:

```
$ docker exec box-5f1e… cat /tau/out/report.md   # written by the model's `write`
Added a line to index.md.
```
