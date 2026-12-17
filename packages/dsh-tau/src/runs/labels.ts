/**
 * The labels dsh-tau gives a run's box, by which a program that looks into the
 * gateway's boxes, as fleet-trace does, finds each run's session, its service
 * and the run that started it.
 * @module @sleepymug/dsh-tau/runs/labels
 */

/** The labels dsh-tau gives a run's box. */
export const LABELS = {
  /** The run's session, its id. */
  session: 'dsh.session',
  /** The harness's service, whose run it is. */
  service: 'dsh.service',
  /** The agent the run is of. */
  agent: 'dsh.agent',
  /** The run whose box started it, its session, if one did. */
  parent: 'dsh.parent',
} as const;
