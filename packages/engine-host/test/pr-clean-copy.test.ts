// T-10-52 (F10 R6e, AC-10-69): chọn base đã chốt mà lệnh tạo PR có nhận biến môi trường chạy từ đó.
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { startPin } from '../src/pr-clean-copy.ts';

const sha = (c: string): string => c.repeat(40);
let h: Harness;
let seq = 0;
beforeEach(() => {
  h = harness();
  seq = 0;
  h.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('snap', '{}', 1)").run();
  for (const p of ['P1', 'P2']) h.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(p, p, `C:/${p}`);
});
afterEach(() => h.db.close());

interface Opts { project?: string; parent?: string; base?: string; baseBranch?: string; branch?: string; pin?: null }
/** `base`: ký tự lặp thành mã commit gốc của session. */
function session(id: string, o: Opts = {}): string {
  const baseBranch = o.baseBranch ?? 'main';
  const pin = { user: 'a', baseSha: sha(o.base ?? 'a'), baseBranch, baseRef: `origin/${baseBranch}`, lfs: false, submodules: false, projectBase: baseBranch === 'main' };
  h.db.prepare(`INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, params_json, state, iteration, created_at, updated_at, workspace_pin_json, workspace_json)
    VALUES (?, ?, ?, ?, 'snap', 't', '{}', 'running', 1, 1, 1, ?, ?)`)
    .run(id, ++seq, o.project ?? 'P1', o.parent ?? null, o.pin === null ? null : JSON.stringify(pin), o.branch === undefined ? null : JSON.stringify({ branch: o.branch }));
  return id;
}
const commit = (id: string): string | null => startPin(h.db, id)?.baseSha ?? null;

it('session bắt đầu từ branch của nhóm → commit gốc của chính nó', () => {
  expect(commit(session('S1', { base: 'b' }))).toBe(sha('b'));
  expect(commit(session('S2', { base: 'c', baseBranch: 'release/1' }))).toBe(sha('c'));
});

it('session tách từ session khác, nhiều đời → commit gốc của session đầu', () => {
  session('S1', { base: 'b' });
  session('S2', { base: 'c', parent: 'S1' });
  expect(commit(session('S3', { base: 'd', parent: 'S2' }))).toBe(sha('b'));
});

it('base là branch của session khác → đi tiếp theo session đó; không biết branch đó của ai → không có', () => {
  session('S1', { base: 'b', branch: 'aidev/a/1-x' });
  expect(commit(session('S2', { base: 'c', baseBranch: 'aidev/a/1-x' }))).toBe(sha('b'));
  expect(commit(session('S3', { base: 'd', baseBranch: 'aidev/khac/9-y' }))).toBeNull();
  expect(commit(session('S4', { base: 'e', baseBranch: 'aidev/a/1-x', project: 'P2' }))).toBeNull();
});

it('session cha không có repo (chat), hoặc của project khác → tính từ chính session', () => {
  session('C1', { pin: null });
  session('S1', { project: 'P2', base: 'b' });
  expect(commit(session('S2', { base: 'c', parent: 'C1' }))).toBe(sha('c'));
  expect(commit(session('S3', { base: 'd', parent: 'S1' }))).toBe(sha('d'));
});

it('session không có repo, không tồn tại, hay hai branch trỏ vòng → không có', () => {
  expect([commit(session('C1', { pin: null })), commit('khong-co')]).toEqual([null, null]);
  session('S1', { baseBranch: 'aidev/a/2-y', branch: 'aidev/a/1-x' });
  expect(commit(session('S2', { baseBranch: 'aidev/a/1-x', branch: 'aidev/a/2-y' }))).toBeNull();
});
