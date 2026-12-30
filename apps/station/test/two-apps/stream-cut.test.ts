// AC-17-10, phần luồng nghe: mạng đứt đúng lúc trạm đẩy tin (F17 R24). Trạm thật, app thật; app của Bình đi qua một đoạn mạng cắt được.
import net from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { openApp, openStation, stationProject } from './office.ts';

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

/** Đoạn mạng giữa app và trạm: chuyển nguyên byte nên TLS và chứng chỉ vẫn là của trạm. */
async function cable(to: string) {
  const pairs = new Set<net.Socket>();
  const wire = { lost: 0, swallow: false };
  const server = net.createServer((app) => {
    const station = net.connect(Number(new URL(to).port), '127.0.0.1');
    for (const [from, other] of [[app, station], [station, app]] as const) {
      pairs.add(from);
      from.on('error', () => undefined).on('close', () => (pairs.delete(from), other.destroy()));
    }
    app.on('data', (d) => station.write(d));
    station.on('data', (d) => (wire.swallow ? void (wire.lost += d.length) : app.write(d)));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const cut = (): void => pairs.forEach((s) => s.destroy());
  closing.push(() => (cut(), server.close()));
  return { address: `https://127.0.0.1:${(server.address() as net.AddressInfo).port}`, cut, wire };
}

async function office() {
  const station = await openStation();
  const link = await cable(station.address);
  const [an, binh] = [openApp('An'), openApp('Bình')];
  await an.join(station);
  await binh.join({ ...station, address: link.address });
  const shared = stationProject(station, 'WEB', null);
  const [ofAn, ofBinh] = [an.addProject('web', null, shared), binh.addProject('web', null, shared)];
  for (const [app, projectId] of [[an, ofAn], [binh, ofBinh]] as const) await app.query('board.get', { projectId });
  /** Đọc bản sao trên đĩa, không gọi `board.get`: app phải tự thấy, không do ai mở bảng. */
  const saved = () => binh.engine().services.db.prepare('SELECT board_json AS json FROM board_cache').get<{ json: string }>()?.json;
  const sprint = (name: string) => an.command('board.sprint.open', { projectId: ofAn, sprint: { name, goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' } });
  const save = (title: string) =>
    an.command('board.card.save', { projectId: ofAn, draft: { title, request: 'x', criteria: ['x'], workflow: 'implement', size: 'S', mode: 'self', assigneeId: null } });
  await sprint('Sprint 1');
  await save('Thẻ đầu');
  await expect.poll(saved, { timeout: 10_000 }).toContain('Thẻ đầu');
  /** Tin app của Bình báo cho màn hình. */
  const told = vi.spyOn(binh.engine().router, 'publish');
  return { station, link, save, saved, told, an, binh };
}

it.each([
  ['luồng đứt ngay trước khi trạm đẩy', async ({ link, save }: Awaited<ReturnType<typeof office>>) => {
    link.cut();
    await save('Thẻ lỡ');
  }],
  ['trạm đã đẩy nhưng tin mất trên đường, rồi luồng đứt', async ({ link, save }: Awaited<ReturnType<typeof office>>) => {
    link.wire.swallow = true;
    await save('Thẻ lỡ');
    await expect.poll(() => link.wire.lost).toBeGreaterThan(0);
    link.cut();
    link.wire.swallow = false;
  }],
])('AC-17-10: %s → app tự nối lại và thấy bản mới, không ai phải bấm gì', async (_when, lose) => {
  const t = await office();
  await lose(t);
  // App thử lại sau 1, 3, 10 rồi 30 giây.
  await expect.poll(t.saved, { timeout: 60_000, interval: 100 }).toContain('Thẻ lỡ');
  expect(t.told.mock.calls.flatMap(([topic, events]) => (topic === 'board' ? events : []))).toContainEqual(expect.objectContaining({ type: 'changed' }));
  expect([...t.station.errors, ...t.an.errors, ...t.binh.errors]).toEqual([]);
}, 90_000);
