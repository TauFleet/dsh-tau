/** Box-world facade: members share a root box, never its run lifecycle. */
import type {TauMembers} from '../dsh/members.ts';
import type {TauBoxes} from './ports.ts';

/**
 * Environment view with an explicit root identity for FsTarget authorization.
 */
export interface MemberBoxes extends TauBoxes {
  rootOf(sessionId: string): string | undefined;
}

/** Build the environment-only view; the backend must keep the original runs. */
export function memberBoxes(runs: TauBoxes, members: TauMembers): MemberBoxes {
  const root = (session: string): string => {
    const id = members.rootOf(session);
    if (id === undefined) {
      throw new Error(`no active tau environment for ${session}`);
    }
    return id;
  };
  return {
    rootOf: session => members.rootOf(session),
    isTau: session => members.rootOf(session) !== undefined,
    async entry(session) {
      const id = root(session);
      await members.assertActive(id);
      return runs.entry(id);
    },
    boxPath: (session, path) => runs.boxPath(root(session), path),
    async boxFor(session) {
      const id = root(session);
      await members.assertActive(id);
      return runs.boxFor(id);
    },
    async hold(session, occupant) {
      const id = root(session);
      await members.assertActive(id);
      return runs.hold(id, {...occupant, id: `${session}:${occupant.id}`});
    },
    occupy(session, occupant) {
      const id = members.rootOf(session);
      return id === undefined
        ? () => {}
        : runs.occupy(id, {...occupant, id: `${session}:${occupant.id}`});
    },
  };
}
