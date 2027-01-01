// T-17-36: chọn session trước để lần sửa tách ra (F17 R23, R23b).
import type { Card } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { beforeEach, expect, it } from 'vitest';
import { previousSession } from '../src/rework.ts';
import { EPOCH, ID, LOCAL, card, engine, madeSession } from './setup.ts';

const PR1 = 'https://github.com/a/b/pull/1';
const PR2 = 'https://github.com/a/b/pull/2';
const reworked = (...urls: string[]): Card => card(1, { rework: urls.map((prUrl) => ({ reason: 'Thiếu test', prUrl })) }).card;
let env: ReturnType<typeof kernelEnv>;
beforeEach(() => void engine({}, null, (env = kernelEnv())));
const add = (id: string, pr: string | null, over = {}) => madeSession(env.db, { id, projectId: LOCAL, cardId: reworked().id, pr, ...over });

it('lấy đúng session đã tạo PR bị yêu cầu sửa, kể cả khi có session mới hơn', () => {
  add(ID, PR1);
  add(EPOCH, PR2);
  expect([previousSession(env.db, LOCAL, reworked(PR1)), previousSession(env.db, LOCAL, reworked(PR1, PR2))]).toEqual([ID, EPOCH]);
});

it('thẻ chưa có lần sửa, hoặc máy này chưa làm thẻ → không có session trước', () => {
  expect(previousSession(env.db, LOCAL, reworked(PR1))).toBeNull();
  add(ID, PR1, { cardId: 'thẻ khác' });
  expect(previousSession(env.db, LOCAL, reworked(PR1))).toBeNull();
  add(EPOCH, PR1);
  expect(previousSession(env.db, LOCAL, reworked())).toBeNull();
});

it('PR gần nhất do máy khác làm → không tách từ session cũ hơn ở máy này', () => {
  add(ID, PR1);
  expect(previousSession(env.db, LOCAL, reworked(PR1, PR2))).toBeNull();
});

it('AC-17-13 (T-10-60): link PR ở thẻ chỉ khác hoa thường hoặc dấu / ở cuối → vẫn đúng session đó; khác số, khác repo thì không', () => {
  add(ID, PR1);
  const found = (url: string) => previousSession(env.db, LOCAL, reworked(url));
  expect([`${PR1}/`, 'https://GitHub.com/A/B/pull/1'].map(found)).toEqual([ID, ID]);
  expect([`${PR1}1`, 'https://github.com/a/c/pull/1', 'https://ghe.example.invalid/a/b/pull/1'].map(found)).toEqual([null, null, null]);
});

it('session chưa tới bước tạo PR hoặc không có worktree → bỏ qua', () => {
  add(ID, null);
  add(EPOCH, PR1, { worktree: false });
  expect(previousSession(env.db, LOCAL, reworked(PR1))).toBeNull();
});

it('máy không tự tạo được PR, link do người dán → chỉ tin khi máy này làm đủ số lần đã review', () => {
  add(ID, 'local');
  expect([previousSession(env.db, LOCAL, reworked(PR1)), previousSession(env.db, LOCAL, reworked(PR1, PR2))]).toEqual([ID, null]);
  add(EPOCH, 'local');
  expect(previousSession(env.db, LOCAL, reworked(PR1, PR2))).toBe(EPOCH);
});
