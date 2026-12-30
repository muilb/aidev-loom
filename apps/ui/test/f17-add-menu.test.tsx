// @vitest-environment jsdom
// Menu cạnh "+ Thêm việc" (F17 §5; T-17-88).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { openBoard } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

it('AC-17-57: "Nhờ AI soạn" mở chat mới của project, cả khi mất kết nối', async () => {
  const { user, fake } = await openBoard();
  act(() => fake.setStatus({ connection: 'offline' }));
  await user.click(screen.getByRole('button', { name: 'Cách khác để thêm việc' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Nhờ AI soạn/ }));
  const dialog = await screen.findByRole('dialog');
  const chat = await within(dialog).findByRole<HTMLInputElement>('radio', { name: /Chat/ });
  await waitFor(() => expect(chat.checked).toBe(true));
});
