/**
 * `@sleepymug/dsh-tau/testing/gateway`: a real gateway of fleet's for a
 * harness's tests, and dsh-tau's own, in the test's process, its boxes
 * Docker's ({@link realFleet}); a test that imports it needs
 * `@sleepymug/fleet-gateway` installed, and is skipped, as
 * {@link absent} says, without the image its boxes run.
 * @module @sleepymug/dsh-tau/testing/gateway
 */

import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {Fleet} from '@sleepymug/fleet';
import {
  DockerDriver,
  fleetPaths,
  FleetGateway,
  MemoryUsers,
  OPERATOR,
  serve,
  systemPlatform,
  type User,
} from '@sleepymug/fleet-gateway/gateway';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {fleetOf} from '../runs/fleet.ts';
import type {FleetPort} from '../runs/ports.ts';

const run = promisify(execFile);

/** The image the real boxes run: $FLEET_TEST_IMAGE, or the gateway's own. */
export const IMAGE: string = process.env.FLEET_TEST_IMAGE ?? DEFAULT_IMAGE;

/** Why a test needs an image that is not there, or false. */
export async function absent(image: string): Promise<string | false> {
  return run('docker', ['image', 'inspect', image]).then(
    () => false,
    () => `no Docker image ${image}; pull it with \`docker pull ${image}\``,
  );
}

/** The operator of the real gateway, whose token its client says. */
export const ADMIN = 'admin';

/**
 * A gateway in this process, on sockets in `work`, its boxes Docker's, of
 * {@link IMAGE}, its one user the operator {@link ADMIN}, in memory; its
 * client, as that operator, through which a test serves a harness's service;
 * and the runs' port over that client. As the test ends, its boxes are
 * removed and the gateway closed.
 */
export async function realFleet(
  t: {after(fn: () => Promise<void>): void},
  work: string,
): Promise<{client: Fleet; fleet: FleetPort}> {
  const paths = fleetPaths(join(work, 'fleet'));
  const gateway = await FleetGateway.open({
    paths,
    driver: new DockerDriver({gatewayDir: paths.gatewayDir}),
    platform: systemPlatform(() => {}),
    image: IMAGE,
  });
  const users = new MemoryUsers();
  const token = users.add(ADMIN, OPERATOR);
  const serving = await serve(
    gateway,
    {clients: paths.socket, boxes: paths.gatewaySocket},
    {authenticator: users},
  );
  const client = await Fleet.connect({address: paths.socket, token});
  t.after(async () => {
    await client.close();
    // The gateway leaves its boxes running as it closes; the test's go with it.
    const operator: User = {id: ADMIN, grants: OPERATOR};
    for (const box of gateway.listBoxes({}, operator)) {
      await gateway.removeBox(box.id, operator).catch(() => {});
    }
    await serving.close();
  });
  return {client, fleet: fleetOf(client)};
}
