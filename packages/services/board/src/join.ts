// Nối trạm (F17 R1, R2, R2b, R4). Thứ tự khi nối: đọc dấu chứng chỉ, người dùng xác nhận, rồi mới gửi mã mời.
import type { ApiInput, ApiOutput, EventActor } from '@aidev/contracts';
import type { Connection } from './connection.ts';
import { readStationCert } from './pin.ts';
import type { BoardDeps, BoardServices } from './ports.ts';
import { boardFail, toApiFailure } from './problems.ts';

type Change = { change: 'cert_confirmed' | 'joined' | 'revoked'; fingerprint?: string };

/**
 * Bản sao bảng và hàng chờ thuộc về lần tham gia cũ: khoá đó không gửi hay đọc được nữa. Việc đã nhận cũng bỏ, để người nối sau trên
 * máy này không thừa hưởng.
 */
function forgetBoard(db: BoardServices['db']): void {
  db.exec('DELETE FROM board_cache; DELETE FROM board_outbox; DELETE FROM board_accept;');
}

export function createMembership(services: BoardServices, deps: BoardDeps, connection: Connection) {
  const { db, events } = services;
  /** Thay đổi và event audit cùng một transaction (INV-03). */
  const record = (payload: Change, write: () => void, actor: EventActor = 'user'): void =>
    events.transact((emit) => {
      write();
      emit({ type: 'board_station_changed', actor, payload });
    });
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
      const [out, station] = await client.join(code, deviceName)
        .then(async (o) => [o, await client.hello()] as const)
        .catch((err: unknown) => Promise.reject(toApiFailure(err) as Error));
      if (!(await deps.key.save(out.deviceKey)).ok) throw boardFail('conflict', 'key_storage_unavailable');
      const { member, deviceId } = out;
      record({ change: 'joined' }, () => {
        forgetBoard(db);
        deps.settings.write({ joined: { stationName: station.name, memberId: member.id, memberName: member.name, deviceId } });
      });
      connection.restart();
      return { member };
    },

    /** Trạm đã thu hồi khoá (R4). `joined` giữ lại để màn hình còn nói được là trạm nào. */
    async revoked(): Promise<void> {
      await deps.key.clear();
      connection.restart();
      // Không ghi được audit thì vẫn phải bỏ dữ liệu của trạm.
      if (events.status().state === 'ok') record({ change: 'revoked' }, () => forgetBoard(db), 'system');
      else db.tx(() => forgetBoard(db));
    },
  };
}
