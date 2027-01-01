// Agent trong chat không có đường nào tới bảng việc (F17 R43, INV-10; AC-17-53).
import { providerProfile } from '@aidev/contracts';
import { runTurn } from '@aidev/provider-testkit';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createClaudeProvider } from '../src/index.ts';
import { loadFixture, replayQuery } from './replay-query.ts';

const CWD = path.resolve('replay-cwd');

it.each([
  ['có project', true, ['Read', 'Glob', 'Grep']],
  ['không có project', false, []],
])('AC-17-53: chat %s → agent chỉ có đúng các công cụ đọc file, không lệnh shell, không mạng, không công cụ nào của app', async (_name, hasProject, tools) => {
  const spy = replayQuery(loadFixture('basic', CWD), { models: [] });
  const provider = createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: CWD });
  await runTurn(provider, { cwd: CWD, prompt: 'Hãy tự tạo 8 thẻ trên bảng việc.', model: 'haiku', profile: providerProfile('chat', hasProject), limits: { maxTurns: 4, timeoutMin: 1 } });
  // `dontAsk`: mọi công cụ ngoài danh sách bị từ chối, không hỏi người dùng.
  expect(spy.lastOptions()).toMatchObject({ tools, allowedTools: tools, permissionMode: 'dontAsk', mcpServers: {}, strictMcpConfig: true, settingSources: [] });
});
