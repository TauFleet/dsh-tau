# dsh-taf/primers

tau's primers as every session's skills, and the system prompt's section on
running TAFs. Every session that works on the host, such as the web UI's,
whatever its agent preset, runs TAFs with the `tau` command in its bash, as
the host does; a TAF's run's session runs them with the `tau` command in its
box (docs/dsh-taf/taf/index.md).

## Provides

`taf-primers` (`@sleepymug/dsh-taf/primers/plugin`), a dsh plugin that
dsh-taf's `cordis.patch.yml` mounts at the top, not in an agent preset, so
every agent has what it registers, whatever its preset:

- tau's primers, as its tau library has them, each followed by dsh-taf's
  addition (docs/dsh-taf/taf/index.md), as two dsh skills (`primers.ts`):
  `taf`, its `TAF.md`, what an agent, or a TAF, takes, what a run of one
  promises, and how to run one, and `taf-dev`, its `TAF_DEV.md`, how to make one;
- a system-prompt section, `taf:host`, empty in a run's session, of any
  harness, in its box (below), which says the session runs TAFs
  with the `tau` command in bash, `tau usage ./<dir>` showing what one
  takes and `tau run ./<dir> name=value …` running it, and `tau agents`
  listing the agents it runs by name; its outputs going to the session's
  paths, so where it may write; that more, several runs or calls
  made from data, is a script on tau's SDK, which `tau exec <script>` runs;
  and to load `taf` before running one and `taf-dev` before making one.

## Design

- **A session on the host runs TAFs as the host does:** its bash runs the
  `tau` command, which reaches the gateway's `tau`, and dsh-taf's `taf`, as
  the host's client, with the host's config (`~/.config/tau/config.yaml`,
  its adaptor `fleet`, and fleet's client config, its address and token).
  So its runs are the host's, not the session's: the host reaches them, as
  it reaches every run its user's line submitted, and archiving the session
  leaves them be. That is
  the price of one way to run TAFs everywhere, the `tau` command, and the
  SDK for more (https://github.com/TauFleet/tau/blob/dev/TAF.md).
- **It writes where its sandbox lets it,** since the `tau` command runs in
  the session's bash, under dsh's sandbox: it puts a run's outputs at their
  paths itself, so under `workspace-write`, under the session's folder and
  the temporary folders alone. The command keeps no record of a run in
  tau's state directory, which the sandbox does not let it write, so `tau
  run` runs there, and `tau start` too, its `tau finish <id>` given where
  the outputs go as pairs.
- **tau's primers are skills**, which a session loads when it needs them,
  rather than a section of every prompt: the runtime skills `taf` and
  `taf-dev`, registered at the top, in dsh's skill registry, each the
  file's text, then dsh-taf's addition's. A TAF's run's session does not list
  them: they are the host's, which dsh-tau's `box-prompt` hides from a
  run's session, and its box has the files; and the `taf` preset says, in
  place of `taf:host`, where the box has the primers
  (docs/dsh-taf/taf/index.md).
- **`taf:host` is the host's:** a run's session, of any harness's run in the
  same dsh, such as dsh-veripower's beside dsh-taf, works in its box, where
  the section is false, a box of another harness's having no `tau` command
  at all, so it is empty in the prompt of each session dsh-tau's runs have,
  as dsh-tau's `runOf` knows them, which dsh leaves out.

## Built on

- tau's primers, `@sleepymug/tau/TAF.md` and `@sleepymug/tau/TAF_DEV.md`,
  and dsh-taf's additions, in `primers/`.
- dsh-tau's `ctx.tauRuns`, whose `runOf` says which sessions are runs'.
- `@deepseek-ai/dsh-skill` and `@deepseek-ai/dsh-system-prompt`, which must
  be the copies the running dsh loaded: run the repository's dsh,
  `pnpm exec dsh`.
