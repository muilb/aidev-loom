// Port DB / file của `service-decisions` (T-14-06; nối vào `KernelRuntime.decide` ở T-14-11): memo đọc bảng `decisions` (F14
// R18), đọc bản ghi leo thang cho `recordHuman`, ghi state đã che ở `<AIDEV_HOME>/sessions/<id>/decisions/<decisionId>.json`
// (02 §10.1) và dọn file không có dòng `decisions`. Không ghi bảng `decisions`: việc đó của lõi (INV-16).
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Answer, DecisionRecord } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import type { DecisionPorts } from '@aidev/service-decisions';

export type DecisionStore = Required<Pick<DecisionPorts, 'memo' | 'escalated' | 'saveState'>>;

// Cùng BƯỚC của workflow, không phải cùng step run: resume / vòng lặp tạo step run mới (02 §5b bước 3). Chỉ câu trả lời thật
// của provider: có `answer_json`, không lỗi (dòng `default` vì không chắc / shadow vẫn giữ câu trả lời thật); không lấy dòng của người.
const MEMO_SQL = `SELECT d.answer_json AS answer, d.model FROM decisions d JOIN step_runs r ON r.id = d.step_run_id
  WHERE d.session_id = ? AND r.step_id = (SELECT step_id FROM step_runs WHERE id = ?)
    AND d.question_hash = ? AND d.state_hash = ? AND d.model = ?
    AND d.answer_json IS NOT NULL AND d.error_code IS NULL AND d.source <> 'human'
  ORDER BY d.id LIMIT 1`;

const ESCALATED_SQL = `SELECT session_id AS sessionId, step_run_id AS stepRunId, point, question_key AS questionKey,
    question_hash AS questionHash, question_json AS question, state_hash AS stateHash, truncated, option_seed AS optionSeed,
    subject_type AS subjectType, subject_id AS subjectId, label FROM decisions WHERE id = ?`;

type EscalatedRow = Pick<DecisionRecord, 'sessionId' | 'stepRunId' | 'point' | 'questionKey' | 'questionHash' | 'stateHash' | 'optionSeed' | 'label'>
  & { question: string; truncated: number; subjectType: string | null; subjectId: string | null };

export function decisionStore(services: Pick<KernelServices, 'db'>, aidevHome: string): DecisionStore {
  const { db } = services;
  return {
    memo(k) {
      const r = db.prepare(MEMO_SQL).get<{ answer: string; model: string }>(k.sessionId, k.stepRunId, k.questionHash, k.stateHash, k.model);
      return r ? { answer: JSON.parse(r.answer) as Answer, model: r.model } : null;
    },
    escalated(decisionId) {
      const r = db.prepare(ESCALATED_SQL).get<EscalatedRow>(decisionId);
      if (!r) return null;
      const { question, truncated, subjectType, subjectId, ...rest } = r;
      return {
        ...rest, question: JSON.parse(question) as DecisionRecord['question'], truncated: truncated === 1,
        subject: subjectType !== null && subjectId !== null ? { type: subjectType, id: subjectId } : null,
      };
    },
    async saveState({ sessionId, decisionId }, text) {
      const rel = `sessions/${sessionId}/decisions/${decisionId}.json`;
      const file = path.join(aidevHome, rel);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify({ state: text }), { encoding: 'utf8', flag: 'wx' });
      return rel;
    },
  };
}

/**
 * Xoá file state không có dòng `decisions` trỏ tới: bước bị huỷ / engine tắt giữa lượt, hoặc hết ngân sách sau khi đã ghi file.
 * Gọi lúc engine khởi động với `before` = lúc khởi động: file mới hơn có thể là của bước đang chạy, chưa tới transaction.
 * Trả số file đã xoá; file không đọc / xoá được thì để lần sau.
 */
export async function sweepDecisionStates(services: Pick<KernelServices, 'db'>, aidevHome: string, before: number): Promise<number> {
  const root = path.join(aidevHome, 'sessions');
  const list = (dir: string) => readdir(dir).catch((): string[] => []);
  let removed = 0;
  for (const sessionId of await list(root)) {
    const dir = path.join(root, sessionId, 'decisions');
    const files = (await list(dir)).filter((f) => f.endsWith('.json'));
    if (files.length === 0) continue;
    const kept = new Set(services.db.prepare('SELECT state_path AS p FROM decisions WHERE session_id = ? AND state_path IS NOT NULL')
      .all<{ p: string }>(sessionId).map((r) => path.posix.basename(r.p)));
    for (const f of files.filter((x) => !kept.has(x))) {
      const file = path.join(dir, f);
      try {
        if ((await stat(file)).mtimeMs >= before) continue;
        await rm(file);
        removed += 1;
      } catch {
        // để lần dọn sau
      }
    }
  }
  return removed;
}
