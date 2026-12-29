// Kết nối tới trạm của máy này (F17 R4, R33, R35): một client theo cài đặt hiện tại, trạng thái nối, và nhịp hỏi thăm để biết mất
// nối hay khoá bị thu hồi. Chưa tham gia trạm thì không mở kết nối nào (AC-17-19).
import type { BoardSettings, BoardStatus } from '@aidev/contracts';
import { RETRY_MS } from './changes.ts';
import { StationClient, StationFailure, type StationProblem } from './client.ts';
import { boardFail, toApiFailure } from './problems.ts';

/** Nhịp hỏi thăm khi đang nối. */
const CHECK_MS = 60_000;

export type ConnectionView = Pick<BoardStatus, 'connection' | 'outdated' | 'stationVersion' | 'syncedAt'>;
export interface Connection {
  view(): ConnectionView;
  /** Client của địa chỉ và chứng chỉ đang lưu, chưa cần tham gia trạm (dùng cho `join`). */
  client(): StationClient;
  /** Gọi trạm bằng khoá máy; lỗi ra dạng Engine API, trạng thái nối cập nhật theo kết quả. */
  use<T>(call: (c: StationClient) => Promise<T>): Promise<T>;
  /** Cài đặt hoặc khoá vừa đổi: đóng kết nối cũ, hỏi lại trạm ngay nếu còn tham gia. */
  restart(): void;
  /** Hỏi lại trạm ngay, giữ kết nối đang có. */
  check(): void;
  /** Client này còn là kết nối hiện tại. */
  isOpen(client: StationClient): boolean;
  /** Địa chỉ hay chứng chỉ có thể vừa đổi: đổi thật thì như `restart`. */
  refresh(): void;
  close(): void;
}

/** Gọi `check` đều đặn; hỏng thì thử lại sớm rồi thưa dần. `check` trả `null` = không có gì để hỏi, dừng tới lần `now` sau. */
function polling(check: () => Promise<boolean | null>): { now(): void; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Đổi sau mỗi `now` / `stop`: lượt cũ xong muộn không được hẹn tiếp. */
  let turn = 0;
  function run(failures: number, delay: number): void {
    const mine = turn;
    timer = setTimeout(() => void check().then((ok) => {
      if (ok === null || mine !== turn) return;
      if (ok) run(0, CHECK_MS);
      else run(failures + 1, RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? CHECK_MS);
    }), delay);
    timer.unref();
  }
  const stop = (): void => (turn++, clearTimeout(timer));
  return { stop, now: () => (stop(), run(0, 0)) };
}

const CONNECTING: ConnectionView = { connection: 'connecting', outdated: null, stationVersion: null, syncedAt: null };

/** Địa chỉ và chứng chỉ đang lưu; đổi một trong hai thì phải mở client khác. */
const targetOf = ({ address, cert }: BoardSettings) => (address && cert ? { id: `${address} ${cert.fingerprint}`, address, cert } : null);

/** `onDrop`: client cũ vừa đóng, đừng dùng nữa. `onPolled`: vừa hỏi thăm trạm được. */
type Hooks = { now(): number; onChange(): void; onRevoked(): Promise<void>; onDrop(): void; onPolled(): void };

const badReply = (p: StationProblem): p is Extract<StationProblem, { kind: 'bad_reply' | 'too_large' }> => p.kind === 'bad_reply' || p.kind === 'too_large';

/** Cài đặt trạm và khoá máy, chỉ đọc. */
export interface LinkDeps {
  settings: { get(): BoardSettings };
  key: { current(): string | null };
}

export function createConnection(deps: LinkDeps & Hooks): Connection {
  let open: { id: string; client: StationClient } | null = null;
  let state = CONNECTING;

  const joined = (): boolean => deps.settings.get().joined !== null;
  const isOpen = (c: StationClient): boolean => open?.client === c;
  const usable = (): boolean => joined() && deps.key.current() !== null;
  const target = () => targetOf(deps.settings.get());

  function drop(): void {
    open?.client.close();
    open = null;
    deps.onDrop();
    state = CONNECTING;
  }

  function client(): StationClient {
    const t = target();
    if (!t) throw boardFail('conflict', 'cert_not_confirmed');
    if (open?.id !== t.id) {
      drop();
      open = { id: t.id, client: new StationClient({ address: t.address, cert: t.cert, deviceKey: () => deps.key.current() }) };
    }
    return open.client;
  }

  function note(next: Partial<ConnectionView>): void {
    const before = state.connection;
    state = { ...state, outdated: null, ...next };
    if (state.connection === before) return;
    deps.onChange();
    // Một lệnh vừa gặp mất nối: thử lại theo nhịp nhanh, không đợi hết nhịp hỏi thăm.
    if (before === 'online' && state.connection === 'offline') poll.now();
  }

  async function failed(p: StationProblem): Promise<void> {
    // Một trả lời sai dạng hay quá dài không có nghĩa là mất nối: coi là mất nối thì app hỏi lại và tải lại cả bảng mãi.
    if (badReply(p) && state.connection === 'online') return;
    if (badReply(p) || p.kind === 'unreachable') return note({ connection: 'offline' });
    if (p.kind === 'cert_changed') return note({ connection: 'cert_changed' });
    if (p.kind === 'version') return note({ connection: 'version_mismatch', outdated: p.outdated, stationVersion: p.stationVersion });
    if (p.error.code === 'unauthorized') return note({ connection: 'revoked' });
    // Hai lệnh cùng bị từ chối thì chỉ lần đầu còn khoá để xoá.
    if (p.error.code === 'revoked' && deps.key.current() !== null) return deps.onRevoked();
  }

  async function use<T>(call: (c: StationClient) => Promise<T>): Promise<T> {
    if (!usable()) throw boardFail('conflict', 'not_joined');
    const c = client();
    try {
      const { version } = await c.hello();
      const out = await call(c);
      if (isOpen(c)) note({ connection: 'online', stationVersion: version, syncedAt: deps.now() });
      return out;
    } catch (err) {
      if (isOpen(c) && err instanceof StationFailure) await failed(err.problem);
      throw toApiFailure(err);
    }
  }

  const poll = polling(async () => {
    if (!usable() || !target()) return null;
    // `revoked`: hỏi nữa cũng vậy, chờ người dùng nối lại.
    return use((c) => c.projects()).then(() => (deps.onPolled(), true), () => (state.connection === 'revoked' ? null : false));
  });

  const restart = (): void => (drop(), poll.now());

  return {
    client, use, check: poll.now, isOpen,
    view() {
      if (!joined()) return { ...CONNECTING, connection: 'not_joined' };
      if (deps.key.current() === null) return { ...state, connection: 'revoked' };
      return open?.id === target()?.id ? state : CONNECTING;
    },
    restart,
    refresh: () => (open?.id === target()?.id ? undefined : restart()),
    close: () => (drop(), poll.stop()),
  };
}
