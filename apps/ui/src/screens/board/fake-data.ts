// Dữ liệu mẫu của bảng việc (F17 §5) cho engine giả: hai thành viên, hai sprint, mỗi cột có thẻ.
import type { BoardCard, BoardSnapshot, BoardStatus, Card, ClaimView, Sprint } from '@aidev/contracts';

/** Id giả đúng dạng ULID, ví dụ thẻ 12 → `…C00012`. */
export const fakeId = (kind: 'C' | 'D' | 'E' | 'M' | 'P' | 'S' | 'T', n: number) => `01JF0000000000000000${kind}${String(n).padStart(5, '0')}`;
export const FAKE_NOW = Date.UTC(2026, 11, 29, 2);
/** `an` là người dùng của máy này, trên máy `anPc`. */
export const FAKE_MEMBERS = { an: fakeId('M', 1), binh: fakeId('M', 2) } as const;
export const FAKE_DEVICES = { anPc: fakeId('D', 1), binhPc: fakeId('D', 2) } as const;
export const FAKE_JOINED = { stationName: 'Trạm nhóm', memberId: FAKE_MEMBERS.an, memberName: 'An', deviceId: FAKE_DEVICES.anPc } as const;
export const FAKE_STATION_PROJECT = fakeId('P', 1);

export function fakeSprint(n: number, over: Partial<Sprint> = {}): Sprint {
  return { id: fakeId('S', n), projectId: FAKE_STATION_PROJECT, name: `Sprint ${n}`, goal: '', startsOn: `2026-12-${String(n * 7).padStart(2, '0')}`, endsOn: '2027-01-15', state: 'closed', ...over };
}

export function fakeClaim(over: Partial<ClaimView> = {}): ClaimView {
  return {
    memberId: FAKE_MEMBERS.an, deviceId: FAKE_DEVICES.anPc, claimedAt: FAKE_NOW, lastSeenAt: FAKE_NOW, lost: false,
    step: null, waitingApproval: false, branch: null, commit: null, checks: null, ...over,
  };
}

export function fakeCard(number: number, over: Partial<Card> = {}, claim: ClaimView | null = null): BoardCard {
  const card: Card = {
    id: fakeId('C', number), projectId: FAKE_STATION_PROJECT, number, title: `Việc ${number}`, request: 'Làm theo mô tả.', criteria: ['Test đạt'],
    workflow: 'implement', size: 'S', mode: 'self', assigneeId: null, state: 'backlog', sprintId: null, position: number, blocked: null, prUrl: null,
    rework: [], rev: 1, createdAt: FAKE_NOW, updatedAt: FAKE_NOW, ...over,
  };
  return { card, claim };
}

/** Bảng của web-shop, sprint 3 đang mở. */
export function defaultFakeBoard(): BoardSnapshot {
  const { an, binh } = FAKE_MEMBERS;
  const [old, open] = [fakeSprint(2), fakeSprint(3, { state: 'open', goal: 'Tìm và xuất dữ liệu' })];
  const pr = (n: number) => `https://example.test/web-shop/pull/${n}`;
  return {
    epoch: fakeId('E', 1), seq: 1,
    project: { id: FAKE_STATION_PROJECT, key: 'WS', name: 'web-shop', repoUrl: 'https://example.test/web-shop.git' },
    members: [
      { id: an, name: 'An', devices: [{ id: FAKE_DEVICES.anPc, name: 'PC-AN' }] },
      { id: binh, name: 'Bình', devices: [{ id: FAKE_DEVICES.binhPc, name: 'PC-BINH' }] },
    ],
    sprints: [old, open],
    cards: [
      fakeCard(14, { title: 'Xuất CSV', size: 'L' }),
      fakeCard(12, { title: 'Lọc theo ngày', state: 'ready', mode: 'agent', assigneeId: an, sprintId: open.id }),
      fakeCard(11, { title: 'Màn tìm kiếm', state: 'doing', size: 'M', assigneeId: an, sprintId: open.id }, fakeClaim()),
      fakeCard(9, { title: 'Sửa đăng nhập', state: 'review', assigneeId: binh, sprintId: open.id, prUrl: pr(9) }),
      fakeCard(7, { title: 'Đổi màu nút', state: 'done', assigneeId: an, sprintId: open.id, prUrl: pr(7) }),
      fakeCard(5, { title: 'Trang giới thiệu', state: 'done', assigneeId: an, sprintId: old.id, prUrl: pr(5) }),
    ],
  };
}

export const fakeBoardStatus = (over: Partial<BoardStatus> = {}): BoardStatus => ({
  connection: 'online', outdated: null, stationVersion: '0.1.0', syncedAt: FAKE_NOW, unsent: 0, waiting: [], ...over,
});
