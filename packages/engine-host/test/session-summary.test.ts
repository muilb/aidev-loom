// T-15-32 (F06 R21): git lỗi thì tóm tắt vẫn có, chỉ thiếu danh sách file. `git` ở đây không bao giờ chạy lệnh được.
import type { GitClient } from '@aidev/adapter-git';
import { expect, it } from 'vitest';
import { summaryGateway } from '../src/session-summary.ts';
import { scenario } from './check-scenario.ts';

it('AC-06-60: không đọc được git → `files` là null và có ghi lỗi; không có git cũng vậy', { timeout: 60_000 }, async () => {
  const s = await scenario({ files: () => ({}), workflows: { mot: [{ id: 'ke', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'kể' } }] }, agent: () => undefined });
  const x = await s.create('mot');
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const errors: unknown[] = [];
  const at = { sessionId: x.id, stepRunId: 'khac' };
  const broken = { out: () => Promise.reject(new Error('hỏng')) } as unknown as GitClient;
  const read = (git: GitClient | undefined) => summaryGateway({ db: s.db, git, onError: (e) => errors.push(e) }, at).session();
  expect(await read(broken)).toMatchObject({ files: null, steps: [{ id: 'ke', state: 'passed', runs: 1 }] });
  expect(errors).toHaveLength(1);
  expect(await read(undefined)).toMatchObject({ files: null });
});
