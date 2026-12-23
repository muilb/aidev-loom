// T-05-14 (plan F05 §11.9): cách Claude Code (bản SDK ghim) nhận lệnh và ra file phải khớp với luật của aidev (`slashCommandOf`,
// `commandFiles`), để nâng SDK mà cách này đổi thì biết. Chạy CLI thật với model giả trên máy, không gọi mạng ngoài.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentRunInput } from '@aidev/contracts';
import { createClaudeProvider } from '@aidev/provider-claude';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FakeModel, fakeModel } from '../../providers/provider-claude/test/fake-model.ts';
import { commandFiles, PLUGIN_NAME } from '../src/plugin-snapshot.ts';

const FILES: Record<string, string> = {
  'commands/hello.md': 'DAU-hello $ARGUMENTS', 'commands/a/b.md': 'DAU-a-b', 'commands/kiểm.md': 'DAU-kiem', 'commands/a.b.md': 'DAU-a.b', 'commands/sk/SKILL.md': '---\nname: sk\ndescription: d\n---\nDAU-sk',
  // `name` trong frontmatter không giành được tên đầy đủ của file khác, dù đứng trước trong danh sách.
  'commands/a0.md': '---\nname: zed\n---\nDAU-a0', 'commands/zed.md': 'DAU-zed', 'commands/a1.md': '---\nname: repo:hello\n---\nDAU-a1',
};
let root = '';
let model: FakeModel;
beforeAll(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-cmd-')));
  for (const [f, body] of Object.entries({ ...FILES, '.claude-plugin/plugin.json': JSON.stringify({ name: PLUGIN_NAME, version: '0.0.0', description: 'x' }) })) {
    fs.mkdirSync(path.dirname(path.join(root, 'plugin', f)), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugin', f), body);
  }
  fs.mkdirSync(path.join(root, 'cwd'));
  model = await fakeModel();
});
afterAll(async () => {
  await model.close();
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.warn(`không dọn được ${root}: ${e instanceof Error ? e.message : String(e)}`);
  }
}, 60_000);

/** Dấu của các file có trong request; rỗng = prompt gửi như chữ thường. */
async function marks(prompt: string): Promise<string[]> {
  model.requests.length = 0;
  const home = path.join(root, 'home');
  const provider = createClaudeProvider({
    homeDir: home, envAllow: ['ANTHROPIC_BASE_URL', 'NO_PROXY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'],
    env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: model.url, NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  });
  const input: AgentRunInput = { cwd: path.join(root, 'cwd'), prompt, model: 'claude-haiku-5-5', profile: 'read-only', plugin: { path: path.join(root, 'plugin') }, persistSession: false, limits: { maxTurns: 1, timeoutMin: 2 }, signal: new AbortController().signal };
  for await (const e of provider.run(input)) if (e.type === 'error') throw new Error(`${prompt}: ${e.message}`);
  expect(model.requests, prompt).toHaveLength(1);
  return [...new Set(JSON.stringify(model.requests[0]?.messages).match(/DAU-[\w.-]+/g) ?? [])];
}

describe('Claude Code bản ghim: tên lệnh → file', () => {
  it('mỗi tên trong `commandFiles` ra đúng file của nó', { timeout: 180_000 }, async () => {
    const names = commandFiles(Object.keys(FILES));
    expect(names).toHaveLength(Object.keys(FILES).length);
    for (const [name, file] of names) expect(await marks(`/${PLUGIN_NAME}:${name} x`), name).toEqual([/DAU-[\w.-]+/.exec(FILES[file] ?? '')?.[0]]);
  });

  it('dòng trống đứng trước `/`, khác hoa thường, tên không có → gửi như chữ thường, không chạy file nào', { timeout: 180_000 }, async () => {
    for (const prompt of [`\n/${PLUGIN_NAME}:hello x`, '\n/hello', `/${PLUGIN_NAME}:HELLO`, `/${PLUGIN_NAME}:khong-co`, `xem /${PLUGIN_NAME}:hello`]) expect(await marks(prompt), JSON.stringify(prompt)).toEqual([]);
  });
});
