// T-17-05, T-17-08: trạm chạy cả trên Linux (ADR-019), nên CI chạy file này trên ubuntu và Windows để biết `better-sqlite3` dùng được ở cả hai.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '@aidev/adapter-store';
import { IdSchema } from '@aidev/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readSprintNotes } from '../../src/notes/store.ts';
import { openStationStore, readEpoch } from '../../src/store/index.ts';
import { STATION_MIGRATIONS } from '../../src/store/schema.ts';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-store-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('T-17-08: mở file DB của trạm, đóng rồi mở lại vẫn cùng mã đợt dữ liệu; không kéo theo bảng của app', () => {
  const file = path.join(dir, 'station.db');
  const first = openStationStore(file, 1_000);
  const epoch = readEpoch(first);
  first.close();

  const again = openStationStore(file, 2_000);
  try {
    expect(IdSchema.parse(readEpoch(again))).toBe(epoch);
    expect(again.prepare("SELECT name FROM sqlite_master WHERE name = 'sessions'").all()).toEqual([]);
  } finally {
    again.close();
  }
});

it('T-17-99: trạm đang chạy bản cũ nâng lên bản có ghi nhớ → dữ liệu cũ còn nguyên, sprint đã đóng lấy lúc đóng từ lịch sử', () => {
  const file = path.join(dir, 'station.db');
  const old = openStore(file, STATION_MIGRATIONS.slice(0, 1));
  old.exec(`INSERT INTO members VALUES ('m', 'An', 1); INSERT INTO devices VALUES ('d', 'm', 'Máy An', 'k', 1, NULL, NULL);
    INSERT INTO projects VALUES ('p', 'WS', 'web-shop', NULL, 1);
    INSERT INTO sprints VALUES ('s1', 'p', 'Sprint 1', '', '2026-12-01', '2026-12-14', 'closed', 10), ('s2', 'p', 'Sprint 2', '', '2026-12-15', '2026-12-28', 'open', 90);
    INSERT INTO changes (project_id, seq, at, kind, sprint_id, member_id, device_id, action, fields_json) VALUES ('p', 1, 10, 'sprint', 's1', 'm', 'd', 'sprint.open', '[]'), ('p', 2, 90, 'sprint', 's1', 'm', 'd', 'sprint.close', '[]');`);
  old.close();
  const now = openStationStore(file, 2_000);
  try {
    expect([readSprintNotes(now, 's1'), readSprintNotes(now, 's2')]).toEqual([{ notes: [], refused: 0, closedAt: 90 }, { notes: [], refused: 0, closedAt: null }]);
  } finally {
    now.close();
  }
});
