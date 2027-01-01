// F10 R5 (T-10-52): địa chỉ `origin` ghi nhận lúc tạo session là mốc để kiểm ngay trước khi đẩy; session chạy trên engine thật, git thật.
import { expect, it } from 'vitest';
import { projectOriginCheck, sessionOriginExpect } from '../src/origin-expect.ts';
import { agentStep, commitStep, git, scenario } from './check-scenario.ts';

it('AC-10-71: mốc của session: cùng địa chỉ thì khớp; có thêm địa chỉ thứ hai thì không; session không có mốc thì không có gì để so', { timeout: 60_000 }, async () => {
  const s = await scenario({ files: () => ({}), remote: true, workflows: { rieng: [agentStep(), commitStep()] }, agent: () => ({ 'b.ts': '1\n' }) });
  const x = await s.create('rieng');
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const expected = sessionOriginExpect(s.db, x.id);
  /** Như `readOrigin`: mọi nơi lấy về và đẩy lên. */
  const now = () => ({ fetch: git(s.repo, 'remote', 'get-url', '--all', 'origin').split('\n'), push: git(s.repo, 'remote', 'get-url', '--all', '--push', 'origin').split('\n') });
  expect(expected?.matches(now())).toBe(true);
  git(s.repo, 'config', '--add', 'remote.origin.url', `${s.root}/khac.git`);
  expect(expected?.matches(now())).toBe(false);
  expect(expected?.fix).toMatch(/tạo session mới từ branch base/);
  expect(sessionOriginExpect(s.db, 'khong-co')).toBeUndefined();
  // Base là branch `aidev/…` máy này không biết (của người khác): không lần được tới đầu chuỗi → dùng bản băm của chính session.
  git(s.repo, 'config', '--unset', 'remote.origin.url', 'khac');
  s.db.prepare("UPDATE sessions SET workspace_pin_json = json_set(workspace_pin_json, '$.baseBranch', 'aidev/khac/9-y') WHERE id = ?").run(x.id);
  const own = sessionOriginExpect(s.db, x.id);
  expect(own?.matches(now())).toBe(true);
  git(s.repo, 'config', 'remote.origin.pushurl', `${s.root}/khac.git`);
  expect(own?.matches(now())).toBe(false);
});

it('địa chỉ của project: có ghi nhận thì so với nơi lấy về, nơi đẩy lên đã ghi; chưa ghi nhận thì mọi địa chỉ phải là repo `remote`; chưa có remote thì không so', () => {
  const origin = { fetch: ['https://mirror.example.test/team/app.git'], push: ['git@git.example.test:me/app.git'] };
  const kept = projectOriginCheck({ remote: 'gh:team/app', origin });
  expect(kept?.({ fetch: ['https://mirror.example.test/team/app'], push: ['https://git.example.test/me/app.git'] })).toBe(true);
  expect(kept?.({ fetch: origin.fetch, push: ['https://khac.example.test/me/app.git'] })).toBe(false);
  const old = projectOriginCheck({ remote: 'https://git.example.test/team/app.git', origin: null });
  expect(old?.({ fetch: ['git@git.example.test:team/app'], push: ['git@git.example.test:team/app'] })).toBe(true);
  expect(old?.({ fetch: ['git@git.example.test:team/app'], push: ['git@git.example.test:me/app'] })).toBe(false);
  expect(projectOriginCheck({ remote: null, origin: null })).toBeNull();
});
