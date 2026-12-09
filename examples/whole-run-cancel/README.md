# Whole-run native cancellation fixture

The opt-in test is in [whole-run-cancel.test.ts](<../../packages/fleet-trace/src/whole-run-cancel.test.ts>). It uses no external plugin, EDA tool or paid model. After the workspace is built, run from the dsh-tau repository:

```bash
FLEET_TRACE_CANCEL_E2E=1 node --test packages/fleet-trace/lib/whole-run-cancel.test.js
```

`FLEET_TRACE_IMAGE` can select any existing compatible image. The test copies this fixture into its own temporary directory with an unguessably unique TAU title and generates its scenario there; it does not mutate this source fixture.

The real native child starts a managed background Node job. The Node process never detaches and has no natural success exit. The child waits through real `job_output`, while the parent remains waiting instead of delivering a premature result.

The test watches the isolated request directory with `fs.watch`. Cancellation is permitted only after a child request contains all of:

1. An actual `started background job` tool result and its generated job ID.
2. A matching `job_output` call using that ID, `wait=true` and a long timeout.
3. The call's actual output, including the guest application's running marker and `[status: running]`.

A model plan or canned final answer cannot trigger cancellation. After observing this point, the test aborts `runScenario` and requires its interrupted rejection. It privately checks the backend's release-and-box-removal log evidence without printing log contents, and makes a read-only Docker query filtered by the unique fixture title to confirm no matching container remains. It never removes another session's box.

Readiness, cleanup and overall execution have bounded deadlines. Watchers and timers are closed on every service-phase exit. Successful cleanup removes the private temporary fixture; if cancellation cleanup itself exceeds its bound, the test preserves private state rather than deleting a still-live runtime underneath it. Raw private logs must not be published; the test's intermediate cancellation summary contains only the witness request name, job ID and Boolean cleanup evidence.

The non-opt-in unit test checks that the observer refuses planned calls, missing outputs and killed-job output. This is infrastructure cancellation evidence, not an engineering or real-model quality claim.
