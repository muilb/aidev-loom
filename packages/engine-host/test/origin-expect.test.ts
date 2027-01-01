// F10 R5 (T-10-52): địa chỉ `origin` ghi nhận lúc tạo session là mốc để kiểm ngay trước khi đẩy; session chạy trên engine thật, git thật.
import { expect, it } from 'vitest';
import { sessionOriginExpect } from '../src/origin-expect.ts';
import { agentStep, commitStep, git, scenario } from './check-scenario.ts';

it('mốc của session: cùng địa chỉ thì khớp; có thêm địa chỉ thứ hai thì không; session không có mốc thì không có gì để so', { timeout: 60_000 }, async () => {
  const s = await scenario({ files: () => ({}), remote: true, workflows: { rieng: [agentStep(), commitStep()] }, agent: () => ({ 'b.ts': '1\n' }) });
  const x = await s.create('rieng');
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const expected = sessionOriginExpect(s.db, x.id);
  /** Như `readOrigin`: mọi nơi lấy về và đẩy lên. */
  const now = () => ({ fetch: git(s.repo, 'remote', 'get-url', '--all', 'origin').split('\n'), push: git(s.repo, 'remote', 'get-url', '--all', '--push', 'origin').split('\n') });
  expect(expected?.matches(now())).toBe(true);
  git(s.repo, 'config', '--add', 'remote.origin.url', `${s.root}/khac.git`);
  expect(expected?.matches(now())).toBe(false);
  expect(expected?.fix).toMatch(/tạo session mới/);
  expect(sessionOriginExpect(s.db, 'khong-co')).toBeUndefined();
});
