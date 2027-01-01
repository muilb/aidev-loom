// Nối và ngắt trạm (F17 R1, R2, R2b, R4). Thứ tự khi nối: đọc dấu chứng chỉ, người dùng xác nhận, rồi mới gửi mã mời.
import type { ApiInput, ApiOutput } from '@aidev/contracts';
import type { PlanStore } from '@aidev/service-board-plan';
import { boardFail, type Connection, outgoingJoin, readStationCert, toApiFailure } from '@aidev/service-station-link';
import type { BoardCache } from './cache.ts';
import type { BoardDeps, BoardServices } from './ports.ts';
import { stationRecorder } from './record.ts';

/**
 * Bản sao bảng và hai hàng chờ thuộc về lần tham gia cũ: khoá đó không gửi hay đọc được nữa. Việc đã nhận cũng bỏ, để người nối sau trên
 * máy này không thừa hưởng. Bản nháp kế hoạch sprint thì còn, tới khi nối lại mới biết có phải người khác không (R37).
 */
function forgetBoard(db: BoardServices['db'], cache: BoardCache): void {
  cache.clear();
  db.exec('DELETE FROM board_outbox; DELETE FROM board_note_outbox; DELETE FROM board_accept; DELETE FROM board_link;');
}

export function createMembership(services: BoardServices, deps: BoardDeps, connection: Connection, cache: BoardCache, plans: PlanStore) {
  const { db, events } = services;
  const record = stationRecorder(events);
  const readCert = (address: string) => readStationCert(address).catch(() => Promise.reject(boardFail('conflict', 'station_offline')));

  return {
    async probe({ address }: ApiInput<'board.probe'>): Promise<ApiOutput<'board.probe'>> {
      const { fingerprint } = await readCert(address);
      const confirmed = deps.settings.get().cert?.fingerprint;
      return { fingerprint, known: confirmed === undefined ? 'none' : confirmed === fingerprint ? 'same' : 'different' };
    },

    async confirmCert({ address, fingerprint }: ApiInput<'board.confirmCert'>): Promise<void> {
      const cert = await readCert(address);
      if (cert.fingerprint !== fingerprint) throw boardFail('conflict', 'cert_changed');
      record({ change: 'cert_confirmed', fingerprint }, () => deps.settings.write({ address, cert }));
      connection.restart();
    },

    async join({ code, deviceName }: ApiInput<'board.join'>): Promise<ApiOutput<'board.join'>> {
      // Mã mời chỉ dùng được một lần: không ghi được audit hay không cất được khoá thì dừng trước khi gửi.
      events.assertWritable();
      const client = connection.client();
      if (!(await deps.key.check()).ok) throw boardFail('conflict', 'key_storage_unavailable');
      const [out, station] = await client.join(outgoingJoin(code, deviceName))
        .then(async (o) => [o, await client.hello()] as const)
        .catch((err: unknown) => Promise.reject(toApiFailure(err) as Error));
      if (!(await deps.key.save(out.deviceKey)).ok) throw boardFail('conflict', 'key_storage_unavailable');
      const { member, deviceId } = out;
      record({ change: 'joined' }, () => {
        forgetBoard(db, cache);
        plans.keepOf(member.id);
        deps.settings.write({ joined: { stationName: station.name, memberId: member.id, memberName: member.name, deviceId } });
      });
      connection.restart();
      return { member };
    },

    /** Chứng chỉ đã xác nhận vẫn giữ: nối lại cùng trạm chỉ cần mã mời mới. */
    async leave(): Promise<void> {
      events.assertWritable();
      await deps.key.clear();
      record({ change: 'left' }, () => {
        forgetBoard(db, cache);
        deps.settings.write({ joined: null });
      });
      connection.restart();
    },

    /** Trạm đã thu hồi khoá (R4). `joined` giữ lại để màn hình còn nói được là trạm nào. */
    async revoked(): Promise<void> {
      await deps.key.clear();
      connection.restart();
      // Không ghi được audit thì vẫn phải bỏ dữ liệu của trạm.
      if (events.status().state === 'ok') record({ change: 'revoked' }, () => forgetBoard(db, cache), 'system');
      else db.tx(() => forgetBoard(db, cache));
    },
  };
}
