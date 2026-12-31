// T-06-36: kịch bản `provider-fake` theo bước + attempt (`aidev-cli --fake-script`): parse / kiểm YAML, chọn lượt theo
// attempt (vượt danh sách → phần tử cuối), ghi / xoá file trong cwd (không ra ngoài, không `.git`), `structured`,
// bước không có kịch bản → lượt lỗi; `runningAgentStep` lấy bước + attempt từ step run đang chạy theo cwd.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AgentRunInput } from '@aidev/contracts';
import { openStore } from '@aidev/adapter-store';
import { describe, expect, it } from 'vitest';
import { FakeScriptError, fakeScriptRunner, parseFakeScript, runningAgentStep } from '../src/index.ts';
import type { FakeStep } from '@aidev/provider-fake';
import { tempHome } from './helpers.ts';

const input = (cwd: string): AgentRunInput => ({
  cwd, prompt: 'p', model: 'fake-large', profile: 'workspace-write', limits: { maxTurns: 5, timeoutMin: 1 }, signal: new AbortController().signal,
});

/** Event của lượt, bỏ các bước chữ dở. */
const eventsOf = (steps: readonly FakeStep[]): AgentEvent[] => steps.flatMap((s) => (s.kind === 'event' ? [s.event] : []));

const SCRIPT = `schema: aidev/fake-script@1
steps:
  code:
    - text: "lần 1"
      files: { "src/a.ts": "A1", "b.txt": "B" }
    - text: "lần 2"
      files: { "b.txt": null }
  review:
    structured: { verdict: pass }
`;

describe('fake-script (T-06-36)', () => {
  it('T-06-36: lượt theo bước + attempt; vượt danh sách → phần tử cuối; files ghi / xoá trong cwd; structured vào done', () => {
    const cwd = tempHome('aidev fake ');
    let at = { stepId: 'code', attempt: 1 };
    const run = fakeScriptRunner(parseFakeScript(SCRIPT), () => at);
    const events = (n: number) => eventsOf(run(input(cwd))).slice(0, n);
    expect(events(1)).toEqual([{ type: 'text', text: 'lần 1' }]);
    expect(fs.readFileSync(path.join(cwd, 'src', 'a.ts'), 'utf8')).toBe('A1');
    expect(fs.existsSync(path.join(cwd, 'b.txt'))).toBe(true);
    at = { stepId: 'code', attempt: 2 };
    expect(events(1)).toEqual([{ type: 'text', text: 'lần 2' }]);
    expect(fs.existsSync(path.join(cwd, 'b.txt'))).toBe(false);
    at = { stepId: 'code', attempt: 5 };
    expect(events(1)).toEqual([{ type: 'text', text: 'lần 2' }]);
    at = { stepId: 'review', attempt: 3 };
    expect(eventsOf(run(input(cwd))).at(-1)).toMatchObject({ type: 'done', finalText: 'fake: review #3', structured: { verdict: 'pass' } });
  });

  it('T-03-24: reads → cặp tool_call / tool_result của `Read` đứng trước câu trả lời, đọc sau khi ghi files; file không có → lượt lỗi', () => {
    const cwd = tempHome('aidev fake đọc ');
    const script = (reads: string) => parseFakeScript(`schema: aidev/fake-script@1\nsteps: { code: { text: xong, files: { "kho/a.md": "${'x'.repeat(400)}" }, reads: [${reads}] } }`);
    const run = (reads: string) => eventsOf(fakeScriptRunner(script(reads), () => ({ stepId: 'code', attempt: 1 }))(input(cwd)));
    expect(run('kho/a.md').slice(0, 3)).toEqual([
      { type: 'tool_call', id: 'fake-read-1', name: 'Read', input: { file_path: path.join(cwd, 'kho', 'a.md') } },
      { type: 'tool_result', id: 'fake-read-1', ok: true, summary: 'x'.repeat(300) },
      { type: 'text', text: 'xong' },
    ]);
    expect(run('kho/không-có.md')).toEqual([{ type: 'error', code: 'internal', message: expect.stringContaining('không-có.md'), retryable: false }]);
  });

  it('T-04-34: partial → các mẩu chữ dở và chỗ chờ file cổng đúng thứ tự, rồi câu trả lời là các mẩu ghép lại; có text thì dùng text', () => {
    const gate = path.join(tempHome('aidev fake cổng '), 'cổng');
    const run = (turn: object) =>
      fakeScriptRunner(parseFakeScript(JSON.stringify({ schema: 'aidev/fake-script@1', steps: { chat: turn } })), () => ({ stepId: 'chat', attempt: 1 }))(input('.'));
    const partial = ['Phần đầu ', { wait: gate }, 'phần sau.'];
    const steps = run({ partial });
    expect(steps.slice(0, 3)).toEqual([
      { kind: 'partial', partial: { type: 'delta', text: 'Phần đầu ' } },
      { kind: 'until', ready: expect.any(Function) },
      { kind: 'partial', partial: { type: 'delta', text: 'phần sau.' } },
    ]);
    const ready = () => steps.some((s) => s.kind === 'until' && s.ready());
    expect(ready()).toBe(false);
    fs.writeFileSync(gate, '');
    expect(ready()).toBe(true);
    expect(eventsOf(steps)[0]).toEqual({ type: 'text', text: 'Phần đầu phần sau.' });
    expect(eventsOf(steps).at(-1)).toMatchObject({ type: 'done', finalText: 'Phần đầu phần sau.' });
    expect(eventsOf(run({ partial, text: 'Bản đầy đủ khác.' }))[0]).toEqual({ type: 'text', text: 'Bản đầy đủ khác.' });
  });

  it('T-06-36: bước không có kịch bản / không xác định được bước → lượt lỗi internal (không đoán câu trả lời)', () => {
    const run = fakeScriptRunner(parseFakeScript(SCRIPT), (cwd) => (cwd === 'x' ? null : { stepId: 'plan', attempt: 1 }));
    expect(eventsOf(run(input('y')))).toEqual([{ type: 'error', code: 'internal', message: expect.stringContaining('bước plan'), retryable: false }]);
    expect(eventsOf(run(input('x')))[0]).toMatchObject({ type: 'error', code: 'internal', retryable: false });
  });

  it('T-18-13: record → mỗi lượt một dòng, đúng prompt và ảnh provider nhận; lượt không có ảnh thì danh sách rỗng', () => {
    const cwd = tempHome('aidev fake ghi ');
    const record = path.join(cwd, 'ghi.jsonl');
    const image = path.join(cwd, 'anh.png');
    fs.writeFileSync(image, 'nội dung ảnh');
    const run = fakeScriptRunner(parseFakeScript(JSON.stringify({ schema: 'aidev/fake-script@1', steps: { chat: { record } } })), () => ({ stepId: 'chat', attempt: 1 }));
    run({ ...input(cwd), prompt: 'có\nảnh', attachments: [{ kind: 'image', mediaType: 'image/png', path: image }] });
    run(input(cwd));
    expect(fs.readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as unknown)).toEqual([
      { stepId: 'chat', attempt: 1, prompt: 'có\nảnh', images: [{ mediaType: 'image/png', data: Buffer.from('nội dung ảnh').toString('base64') }] },
      { stepId: 'chat', attempt: 1, prompt: 'p', images: [] },
    ]);
  });

  it('T-06-36: YAML sai → FakeScriptError có vị trí; files ra ngoài cwd / vào .git / tuyệt đối bị từ chối', () => {
    const bad: [string, RegExp][] = [
      ['steps: {}', /schema/],
      ['schema: aidev/fake-script@1\nsteps: {}', /ít nhất một bước/],
      ['schema: aidev/fake-script@1\nsteps: { code: [] }', /rỗng/],
      ['schema: aidev/fake-script@1\nsteps: { code: { txt: a } }', /khoá lạ "txt"/],
      ['schema: aidev/fake-script@1\nsteps: { code: { text: 1 } }', /text: cần chuỗi/],
      ['schema: aidev/fake-script@1\nsteps: { code: { files: { "../x": a } } }', /không hợp lệ/],
      ['schema: aidev/fake-script@1\nsteps: { code: { files: { ".git/hooks/pre-push": a } } }', /không hợp lệ/],
      ['schema: aidev/fake-script@1\nsteps: { code: { files: { "C:/x": a } } }', /không hợp lệ/],
      ['schema: aidev/fake-script@1\nsteps: { code: { files: { "a": 1 } } }', /chuỗi hoặc null/],
      ['schema: aidev/fake-script@1\nsteps: { code: { reads: a.md } }', /reads: cần danh sách/],
      ['schema: aidev/fake-script@1\nsteps: { code: { reads: ["../x"] } }', /reads: đường dẫn không hợp lệ/],
      ['schema: aidev/fake-script@1\nsteps: { code: { reads: [1] } }', /reads: đường dẫn không hợp lệ/],
      ['schema: aidev/fake-script@1\nsteps: { chat: { partial: "a" } }', /partial: cần danh sách/],
      ['schema: aidev/fake-script@1\nsteps: { chat: { partial: [1] } }', /partial\[0\]: cần chuỗi hoặc/],
      ['schema: aidev/fake-script@1\nsteps: { chat: { partial: ["a", { wait: "x" }] } }', /partial\[1\]: cần chuỗi hoặc/],
      ['schema: aidev/fake-script@1\nsteps: { chat: { partial: [{ wait: "/x", ms: 5 }] } }', /partial\[0\]: cần chuỗi hoặc/],
      ['schema: aidev/fake-script@1\nsteps: { chat: { record: ghi.jsonl } }', /record: cần đường dẫn tuyệt đối/],
      ['schema: aidev/fake-script@1\nsteps: { code: {} }\nthua: 1', /khoá lạ "thua"/],
      ['schema: [', /YAML lỗi/],
    ];
    for (const [text, re] of bad) {
      expect(() => parseFakeScript(text), text).toThrow(FakeScriptError);
      expect(() => parseFakeScript(text), text).toThrow(re);
    }
  });

  it('T-06-36: runningAgentStep — step run running của session có workspace trùng cwd; một step run duy nhất → lấy nó', () => {
    const db = openStore(':memory:');
    try {
      const wt = tempHome('aidev wt ');
      const other = tempHome('aidev wt khác ');
      const now = Date.now();
      db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES ('P1', 'p', ?, ?)").run(other, now);
      db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 0)").run();
      const session = (id: string, ws: string | null, project: string | null) =>
        db.prepare(`INSERT INTO sessions (id, seq, title, project_id, workflow_snapshot, params_json, state, created_at, updated_at, workspace_json)
          VALUES (?, ?, 't', ?, 'h', '{}', 'running', ?, ?, ?)`).run(id, id === 'S1' ? 1 : 2, project, now, now, ws);
      const run = (id: string, sid: string, step: string, attempt: number, state: string) =>
        db.prepare('INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, ?, ?, 1, ?)').run(id, sid, step, attempt, state);
      session('S1', JSON.stringify({ path: wt, branch: 'aidev/u/1-x', gitDir: wt }), null);
      run('R1', 'S1', 'code', 1, 'passed');
      run('R2', 'S1', 'code', 2, 'running');
      expect(runningAgentStep(db, wt)).toEqual({ stepId: 'code', attempt: 2 });
      expect(runningAgentStep(db, path.join(wt, '.'))).toEqual({ stepId: 'code', attempt: 2 });
      // Hai session đang chạy: chọn theo cwd (workspace hoặc thư mục project khi không có workspace).
      session('S2', null, 'P1');
      run('R3', 'S2', 'plan', 1, 'running');
      expect(runningAgentStep(db, other)).toEqual({ stepId: 'plan', attempt: 1 });
      expect(runningAgentStep(db, wt)).toEqual({ stepId: 'code', attempt: 2 });
      expect(runningAgentStep(db, tempHome('aidev lạ '))).toBeNull();
    } finally {
      db.close();
    }
  });
});

