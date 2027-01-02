// T-06-62 (F06 R18): bước tự báo chưa đạt mà người đã bỏ qua hết lỗi → đạt; finding dự phòng chỉ có giá trị cho lần chạy kế tiếp.
import type { Db, Finding } from '@aidev/contracts';
import type { FindingsPort, StepRunRow } from '@aidev/kernel';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createFindingsPort } from '../src/index.ts';
import { openDb } from './helpers/db.ts';

const S = '01JF0000000000000000000S01';
let db: Db;
let port: FindingsPort;
let seq = 0;
beforeEach(() => {
  db = openDb();
  let clock = 1;
  port = createFindingsPort({ db, now: () => ++clock });
  seq = 0;
});
afterEach(() => db.close());

function start(stepId = 'soat'): StepRunRow {
  const id = `01JF00000000000000000R${String(++seq).padStart(4, '0')}`;
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, ?, 1, 1, 'running')").run(id, S, stepId);
  return { id, sessionId: S, stepId, attempt: 1, iteration: 1, cause: null, state: 'running', outputJson: null, reason: null };
}
const end = (sr: StepRunRow, state: string, reason: string | null, output: string | null) =>
  db.prepare('UPDATE step_runs SET state = ?, reason = ?, output_json = ?, ended_at = 1 WHERE id = ?').run(state, reason, output, sr.id);
/** Bước chưa đạt: ghi finding rồi đóng như lõi. */
function failed(...findings: Finding[]): StepRunRow {
  const sr = start();
  port.applyFindings(sr, findings, 'full')(db, () => undefined as never);
  end(sr, 'failed', 'step_failed', '{}');
  return sr;
}
const dismiss = (message: string) => db.prepare("UPDATE findings SET state = 'dismissed' WHERE message = ?").run(message);
const states = () => db.prepare('SELECT message, state FROM findings ORDER BY created_at').all<{ message: string; state: string }>().map((r) => [r.message, r.state]);

const said = (message: string): Finding => ({ file: 'a.ts', line: 1, severity: 'major', message, source: 'agent:soat' });
const whole = (message: string): Finding => ({ file: null, line: null, severity: 'major', message, source: 'agent:soat', fallback: true });

it('AC-06-46: mọi finding báo lại đã bị bỏ qua → đạt; thêm một finding mới → chưa', () => {
  failed(said('a'), said('b'));
  dismiss('a');
  expect(port.accepted(start(), [said('a'), said('b')])).toBe(false);
  dismiss('b');
  expect(port.accepted(start(), [said('a'), said('b')])).toBe(true);
  expect(port.accepted(start(), [said('a'), said('c')])).toBe(false);
  expect(port.accepted(start(), [])).toBe(false);
});

it('AC-06-52: bỏ qua finding dự phòng → lần chạy kế tiếp đạt dù chữ khác; không bỏ qua thì chưa', () => {
  failed(whole('{"ok":false,"ly_do":"x"}'));
  expect(port.accepted(start(), [whole('{"ok":false,"ly_do":"y"}')])).toBe(false);
  dismiss('{"ok":false,"ly_do":"x"}');
  expect(port.accepted(start(), [whole('{"ok":false,"ly_do":"y"}')])).toBe(true);
  // Lần này agent nêu lỗi theo khuôn thì xét theo từng lỗi.
  expect(port.accepted(start(), [said('lỗi mới')])).toBe(false);
});

it('AC-06-52: bước khác đã chạy, hoặc lần kế tiếp đã có kết quả khác → việc bỏ qua hết hiệu lực', () => {
  failed(whole('x'));
  dismiss('x');
  end(start('code'), 'passed', null, '{}');
  expect(port.accepted(start(), [whole('y')])).toBe(false);

  failed(whole('z'));
  dismiss('z');
  failed(said('theo khuôn'));
  expect(port.accepted(start(), [whole('t')])).toBe(false);
});

it('lần chạy lỗi hay bị ngắt ở giữa không làm mất việc bỏ qua; mở lại thì mất', () => {
  failed(whole('x'));
  dismiss('x');
  end(start(), 'failed', 'interrupted', null);
  end(start(), 'failed', 'step_failed', null);
  expect(port.accepted(start(), [whole('y')])).toBe(true);
  db.prepare("UPDATE findings SET state = 'open'").run();
  expect(port.accepted(start(), [whole('y')])).toBe(false);
});

it('finding dự phòng trùng chữ với cái đã bỏ qua → lỗi mới, vẫn vào prompt bước sửa; chưa bỏ qua thì vẫn là một finding', () => {
  failed(whole('{"ok":false}'));
  failed(whole('{"ok":false}'));
  expect(states()).toEqual([['{"ok":false}', 'open']]);
  dismiss('{"ok":false}');
  const code = start('code');
  const again = failed(whole('{"ok":false}'));
  expect(states()).toEqual([['{"ok":false}', 'dismissed'], ['{"ok":false}', 'open']]);
  port.selectFeedback(again, code.id)(db, () => undefined as never);
  expect(port.feedback(code.id).map((f) => [f.message, f.state])).toEqual([['{"ok":false}', 'open']]);
});

it('lỗi không báo lại → resolved do reviewer', () => {
  failed(said('a'));
  failed();
  expect(db.prepare('SELECT state, resolved_by AS by FROM findings').get()).toEqual({ state: 'resolved', by: 'reviewer' });
});
