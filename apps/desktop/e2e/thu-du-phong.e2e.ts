import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, tmp } from './packaged.ts';
test.afterAll(cleanupTmp);
test('thử T-08-21: koffi.node bị xoá khỏi bản cài → cảnh báo + log', async () => {
  const home = tmp('aidev koffi ');
  const { app, win } = await launch({ AIDEV_HOME: home });
  try {
    await call(win, 'settings.update', { general: { language: 'vi' } });
    await win.reload();
    fs.mkdirSync('test-results/thu', { recursive: true });
    const mark = win.getByRole('img', { name: 'Dừng tiến trình bằng cách dự phòng' });
    await expect(mark).toBeVisible();
    await mark.click();
    await expect(win.getByRole('note').first()).toContainText('có thể sót tiến trình con');
    await win.screenshot({ path: 'test-results/thu/vi.png' });
    await call(win, 'settings.update', { general: { language: 'ja' } });
    await win.reload();
    await expect(win.getByRole('note').first()).toContainText('子プロセス');
    await win.screenshot({ path: 'test-results/thu/ja.png' });
  } finally { await app.close(); }
  const logs = path.join(home, 'logs');
  for (const f of fs.readdirSync(logs)) for (const l of fs.readFileSync(path.join(logs, f), 'utf8').split('\n')) if (l.includes('Job Object')) console.log(`LOG ${f}: ${l}`);
});
