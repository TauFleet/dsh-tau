# dsh-tau/primers

tau's primers as every session's skills, and the system prompt's section on
running TAUs. Every session that works on the host, such as the web UI's,
whatever its agent preset, runs TAUs with the `tau` command in its bash, as
the host does; a tau's session runs them with the `tau` command in its box
(docs/dsh-tau/tau/index.md).

## Provides

`tau-primers` (`@sleepymug/dsh-tau/primers/plugin`), a dsh plugin that
dsh-tau's `cordis.patch.yml` mounts at the top, not in an agent preset, so
every agent has what it registers, whatever its preset:

- tau's primers, as its tau library has them, each followed by dsh-tau's
  addition (docs/dsh-tau/tau/index.md), as two dsh skills (`primers.ts`):
  `tau`, its `TAU.md`, what a tau takes, what a run of one promises, and
  how to run one, and `tau-dev`, its `TAU_DEV.md`, how to make one;
- a system-prompt section, `tau:host`, which says the session runs TAUs
  with the `tau` command in bash, `tau usage <dir>` showing what one takes
  and `tau run <dir> name=value …` running it, its outputs going to the
  session's paths, so where it may write; that more, several runs or calls
  made from data, is a script on tau's SDK, which `tau exec <script>` runs;
  and to load `tau` before running one and `tau-dev` before making one.

## Design

- **A session on the host runs TAUs as the host does:** its bash runs the
  `tau` command, which reaches the tau service through fleet's gateway, as
  the host's client, with the host's config (`~/.config/tau/config.yaml`,
  its adaptor `fleet`, and fleet's client config, its address and token).
  So its runs are the host's, not the session's: the host reaches them, as
  it reaches every run, and archiving the session leaves them be. That is
  the price of one way to run TAUs everywhere, the `tau` command, and the
  SDK for more (https://github.com/TauFleet/tau/blob/main/TAU.md).
- **It writes where its sandbox lets it,** since the `tau` command runs in
  the session's bash, under dsh's sandbox: it puts a run's outputs at their
  paths itself, so under `workspace-write`, under the session's folder and
  the temporary folders alone. `tau run` keeps no record of its run in tau's
  state directory, which the sandbox does not let it write, so it runs
  there; `tau start` does, so under the sandbox it is refused, and several
  runs go at once as several `tau run`s, `tau run … & tau run … & wait`.
- **tau's primers are skills**, which a session loads when it needs them,
  rather than a section of every prompt: the runtime skills `tau` and
  `tau-dev`, registered at the top, in dsh's skill registry, each the
  file's text, then dsh-tau's addition's. A tau's session does not list
  them: the `tau` preset shadows them, and its box has the files; and it
  leaves out `tau:host`, which is false in a box, saying in its place where
  the box has the primers (docs/dsh-tau/tau/index.md).

## Built on

- tau's primers, `@sleepymug/tau/TAU.md` and `@sleepymug/tau/TAU_DEV.md`,
  and dsh-tau's additions, in `primers/`.
- `@deepseek-ai/dsh-skill` and `@deepseek-ai/dsh-system-prompt`, which must
  be the copies the running dsh loaded: run the repository's dsh,
  `pnpm exec dsh`.
