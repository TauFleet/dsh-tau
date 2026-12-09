# Shared original-plugin mechanism fixture

This fixture is infrastructure evidence only. It does not execute VeriPower's full engineering workflow or establish real-model skill use, design correctness, independent engineering-review quality or signoff.

## Run after building the workspace

The EDA image must already exist on the selected Docker daemon. Use a fresh output path; the runner now refuses nonempty outputs rather than deleting them.

```bash
VERIPOWER_ROOT=/absolute/path/to/veripower \
FLEET_TRACE_IMAGE=your-eda-image:tag \
node packages/fleet-trace/lib/cli.js \
  packages/fleet-trace/scenarios/veripower-shared.json \
  /absolute/path/to/new-evidence
```

Run this from the dsh-tau repository. Check the CLI's help for argument spelling if the CLI changes. An opt-in automated case is included in the package tests; enable it with `FLEET_TRACE_PLUGIN_E2E=1`, the same plugin root and image variables. It requires no external LLM key: the scratch profile uses a local scripted OpenAI-compatible endpoint and the placeholder `scripted` key.

The scenario explicitly stages selected original plugin files into temporary storage and pins the adapter's two imported DSH modules to this runner's locked DSH installation. It does not add dependencies or generated files to the original repository. Host registration loads the original adapter bytes; resources enter the box at the staged host absolute paths. `skills/`, `framework/` and the requirements file are explicit resources, not the whole repository.

## What actually runs

1. Original VeriPower skill registration, prompt contribution and background-launch reminder.
2. Original `design-flow`, `synthesis` and `rtl-design` skill loads and real reference reads.
3. The original Python kernel `status` command in the box, with JSON refusal checks.
4. Native spawn executor and reviewer sessions sharing the project files.
5. A managed background bash computation and actual `job_output` collection.
6. VCS compilation and simulation on the existing EDA image. Intermediate binaries live in a fixture-owned temporary directory; source, logs and result evidence are delivered in the shared project.
7. Separate-session deterministic inspection of execution evidence, then parent collection after native completion notices.

The independent reviewer uses deterministic evidence checks, not an LLM judgement and not a substitute for VeriPower's required engineering reviews. Native completion notices gate the scripted parent. Dynamic job IDs come from actual tool results. Waiting job reads retry with a bound; missing required tool evidence fails the scenario instead of silently reaching the scripted final answer.

## Preconditions and limits

- Shared-session binding, scoped native tools/jobs, rc4-compatible wait and run-tree completion must be supported by dsh-tau; this fixture does not implement those production features.
- Python dependencies declared by VeriPower must already be available in the box. Python existing alone does not prove them installed. The original kernel invocation fails if dependencies are missing.
- The optional EDA stage checks VCS smoke execution only, not PDK/library availability, synthesis, UVM/coverage, timing or power. The image name above is a placeholder for your licensed environment; no EDA image or PDK is distributed.
- `Scenario.assertions` checks the actual TAU result, delivered files and request evidence. Do not infer success from a CLI exit code of an older runner or from a final canned sentence.
- Scratch services and state are isolated from existing runtime profiles. Evidence may contain proprietary EDA tool output; do not publish full logs or any credentials.
- Original bundle files are copied verbatim except source paths change to the temporary stage. The original repository is not mutated. Native DSH imports are resolved from the locked rc4 installation, not the current GUI's rc5 installation.
