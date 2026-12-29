// Trạm chạy thật trên cổng tạm, HTTPS thật, đồng hồ đặt tay; hai máy vào bằng mã mời như người dùng.
import type { AddressInfo } from 'node:net';
import type { StationCommandName, StationReply } from '@aidev/contracts';
import { StationReplySchema } from '@aidev/contracts';
import { afterEach } from 'vitest';
import { createInvite, joinStation } from '../../src/access/members.ts';
import { createStationCert } from '../../src/cert/index.ts';
import { ChangeStreams } from '../../src/http/change-streams.ts';
import { stationRoutes } from '../../src/http/routes.ts';
import { createStationServer } from '../../src/http/server.ts';
import { newId } from '../../src/store/ids.ts';
import { openStationStore } from '../../src/store/index.ts';
import { VERSION, callStation } from './client.ts';

export const cert = createStationCert(Date.now());
const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

export async function live() {
  const clock = { now: 1_000 };
  const errors: unknown[] = [];
  const db = openStationStore(':memory:', 1);
  const streams = new ChangeStreams(db, (e) => errors.push(e), () => clock.now);
  const server = createStationServer({ cert, name: 'Trạm thử', version: '1', routes: stationRoutes(db, streams, () => clock.now), onError: (e) => errors.push(e) });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  closing.push(async () => {
    streams.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    db.close();
  });
  /** Một máy đã vào trạm. */
  const device = (name: string) => {
    const invite = createInvite(db, name, clock.now);
    if ('refused' in invite) throw new Error(invite.refused);
    const joined = joinStation(db, { code: invite.code, deviceName: `Máy ${name}` }, clock.now);
    if (!joined) throw new Error('không vào được trạm');
    const headers = { ...VERSION, authorization: `Bearer ${joined.deviceKey}` };
    const get = (path: string) => callStation(port, { pinned: cert, path, headers });
    const post = (path: string, body: unknown) => callStation(port, { pinned: cert, path, headers, method: 'POST', body: JSON.stringify(body) });
    return {
      ...joined, headers, get, post,
      send: async (name: StationCommandName, input: object, commandId = newId(clock.now)): Promise<StationReply> =>
        StationReplySchema.parse((await post('/v1/commands', { commandId, name, input })).json),
    };
  };
  return { db, clock, errors, port, server, streams, device };
}
export type Device = ReturnType<Awaited<ReturnType<typeof live>>['device']>;

/** Gửi lệnh phải đạt; trả mã vừa tạo. */
export async function create(d: Device, name: StationCommandName, input: object): Promise<string> {
  const reply = await d.send(name, input);
  if (!reply.ok || reply.createdId === undefined) throw new Error(`${name}: ${JSON.stringify(reply)}`);
  return reply.createdId;
}
