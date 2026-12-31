// @vitest-environment jsdom
// Một thẻ đổi thì chỉ thẻ đó vẽ lại (F17 R18: máy khác báo tiến độ mỗi 5 giây; T-17-28).
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { fakeId } from '../src/screens/board/fake-data.ts';
import type * as Tile from '../src/screens/board/CardTile.tsx';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

const drawn = vi.hoisted(() => [] as string[]);
vi.mock('../src/screens/board/CardTile.tsx', async (load) => {
  const real = await load<typeof Tile>();
  return { ...real, CardTile: (p: Tile.CardTileProps) => (drawn.push(p.code), real.CardTile(p)) };
});

beforeAll(installDomStubs);
afterEach(cleanup);

it('thẻ khác không vẽ lại; bấm thẻ sau đó vẫn mở đúng bản mới', async () => {
  const { user, fake } = await openBoard();
  await screen.findByRole('button', { name: 'Lọc theo ngày' });
  drawn.length = 0;
  act(() => fake.editElsewhere(WEB, fakeId('C', 12), { title: 'Lọc theo tuần' }));
  const title = await screen.findByRole('button', { name: 'Lọc theo tuần' });
  expect(new Set(drawn)).toEqual(new Set(['WS-12']));
  await user.click(title);
  expect(await screen.findByRole('complementary', { name: /^WS-12/ })).toBeTruthy();
});
