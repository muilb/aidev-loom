// Mở màn Bảng việc trong app thật với engine giả, dùng chung cho các test F17.
import type { ApiName, BoardSnapshot } from '@aidev/contracts';
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { defaultFakeBoard } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { renderShellApp } from './shell/helpers.tsx';

export const WEB = FAKE_PROJECT_IDS.webShop;

export async function openBoard({ board = defaultFakeBoard(), lng = 'vi' }: { board?: BoardSnapshot; lng?: 'vi' | 'ja' } = {}) {
  const engine = createDevEngine();
  const fake = createFakeBoard({ boards: { [WEB]: board }, emit: (e) => engine.emit('board', e) });
  for (const [name, handler] of Object.entries(fake.handlers)) engine.handle(name as 'board.get', handler as never);
  await engine.call('settings.update', { ui: { selectedProjectId: WEB } });
  await renderShellApp(lng, { engine });
  const user = userEvent.setup();
  await user.keyboard('{Control>}6{/Control}');
  await screen.findByText('Xuất CSV', undefined, { timeout: 5000 });
  const sent = (name: ApiName) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { engine, fake, user, sent };
}
