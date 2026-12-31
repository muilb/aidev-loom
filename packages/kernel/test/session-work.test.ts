// T-17-58: đếm việc của một nhóm session cho bên ngoài lõi (F17 R13, R17).
import { expect, it } from 'vitest';
import { countAwaitingApproval, failedStreak, sessionsInState, tokensUsedSince } from '../src/index.ts';
import { kernelEnv } from './helpers/index.ts';

function setup() {
  const env = kernelEnv();
  const { db } = env;
  db.exec(`CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{}', 1)`);
  let seq = 0;
  const add = (id: string, state: string, approval?: string): string => {
    db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, ?, 'w', 't', '{}', ?, 1, 1)").run(id, ++seq, state);
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'x', 1, 1, 'succeeded')").run(`r-${id}`, id);
    if (approval) db.prepare("INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES (?, ?, ?, 'changes', ?, '{}')").run(`a-${id}`, id, `r-${id}`, approval);
    return id;
  };
  const emit = (at: number, type: string, sessionId: string | null, payload: object) => {
    env.setNow(at);
    env.services.events.transact((e) => e({ type, actor: 'system', ...(sessionId && { sessionId }), payload } as never));
  };
  const ended = (at: number, id: string, to: string, reason?: string) => emit(at, 'session_state', id, { from: 'running', to, ...(reason && { reason }) });
  return { db, add, emit, ended };
}

it('sessionsInState, countAwaitingApproval: chỉ session trong `ids`, đúng trạng thái, duyệt còn đang đợi', () => {
  const { db, add } = setup();
  const ids = [add('chạy', 'running'), add('xếp hàng', 'queued'), add('đợi duyệt', 'waiting', 'pending'), add('đã duyệt', 'waiting', 'approved'), add('xong', 'succeeded')];
  add('ngoài', 'running');
  add('ngoài, đợi duyệt', 'waiting', 'pending');
  expect(sessionsInState(db, ids, ['queued', 'running']).sort()).toEqual(['chạy', 'xếp hàng']);
  expect(sessionsInState(db, ids, ['waiting']).sort()).toEqual(['đã duyệt', 'đợi duyệt']);
  expect([countAwaitingApproval(db, ids), countAwaitingApproval(db, []), sessionsInState(db, [], ['running'])]).toEqual([1, 0, []]);
});

it('tokensUsedSince: từ đúng mốc trở đi, chỉ session trong `ids`, phần đọc từ bộ nhớ đệm tính như ngân sách', () => {
  const { db, add } = setup();
  const turn = (id: string, at: number, input: number, output: number, cached: number) =>
    db.prepare("INSERT INTO agent_turns (id, step_run_id, provider, input_tokens, output_tokens, cache_read, started_at) VALUES (?, ?, 'p', ?, ?, ?, ?)").run(`${id}${at}`, `r-${id}`, input, output, cached, at);
  add('a', 'running');
  add('ngoài', 'running');
  turn('a', 9, 500, 0, 0);
  turn('a', 10, 1_100, 20, 1_000);
  turn('ngoài', 10, 900, 0, 0);
  expect([tokensUsedSince(db, ['a'], 10), tokensUsedSince(db, ['a'], 9), tokensUsedSince(db, [], 0)]).toEqual([220, 720, 0]);
});

const OUTSIDE = { type: 'board_card_released', cause: 'session_not_created' } as const;

it('failedStreak: đếm lỗi liền nhau từ mới về cũ, dừng ở lần gần nhất tới bước duyệt thay đổi', () => {
  const { db, add, emit, ended } = setup();
  const ids = [add('a', 'failed'), add('b', 'failed'), add('c', 'succeeded')];
  add('ngoài', 'failed');
  ended(1, 'a', 'failed');
  emit(2, 'approval_requested', 'c', { approvalId: 'a', kind: 'changes', stepId: 'x' });
  expect(failedStreak(db, ids, 0, OUTSIDE)).toBe(0);
  ended(3, 'b', 'failed');
  ended(4, 'b', 'failed', 'interrupted');
  ended(5, 'ngoài', 'failed');
  ended(6, 'c', 'succeeded');
  expect(failedStreak(db, ids, 0, OUTSIDE)).toBe(1);
  const card = { projectId: '01J0000000000000000000000P', cardId: '01J0000000000000000000000C', sessionId: null };
  emit(7, 'board_card_released', null, { ...card, cause: 'user' });
  emit(8, 'board_card_released', null, { ...card, cause: 'session_not_created' });
  expect([failedStreak(db, ids, 0, OUTSIDE), failedStreak(db, ids, 3, OUTSIDE), failedStreak(db, ids, 8, OUTSIDE)]).toEqual([2, 1, 0]);
});
