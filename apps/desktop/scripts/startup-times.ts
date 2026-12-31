// Đọc nhanh các mốc lúc mở app từ log của main (T-16-71): mỗi lần mở một cột, số là ms từ lúc app khởi động.
// `node apps/desktop/scripts/startup-times.ts [thư mục dữ liệu hoặc file log]`, chạy ở gốc repo. Mặc định: `AIDEV_HOME`, không có
// thì thư mục dữ liệu của bản cài; lấy file log mới nhất. Chỉ đọc file, không cần tắt app.
import fs from 'node:fs';
import path from 'node:path';
import { findMainLog, type LogEvent, readLogEvents } from './smoke-log.ts';

/** Theo thứ tự thường gặp. Chậm trước `window:navigate`: mở tiến trình giao diện; trước `window:loaded`: đọc file; sau đó: đồ hoạ hoặc engine. */
const MARKS = [
  'app:ready', 'window:create', 'gpu:ready', 'window:navigate', 'window:dom-ready', 'window:loaded', 'window:ready-to-show', 'engine:ready', 'ui:rendered', 'gpu:gone',
];
const SHOWN = 5;

/** Mỗi lần mở bắt đầu ở `app:ready`; lần bấm mở khi app đang chạy thì thoát trước đó nên không tính. */
export function launchesIn(events: readonly LogEvent[]): Map<string, number>[] {
  const launches: Map<string, number>[] = [];
  for (const { t, event } of events) {
    if (event === 'app:ready') launches.push(new Map());
    const now = launches.at(-1);
    if (now && MARKS.includes(event) && !now.has(event)) now.set(event, t);
  }
  return launches;
}

export function startupTable(launches: readonly Map<string, number>[]): string {
  const first = Math.max(0, launches.length - SHOWN);
  const row = (name: string, cells: string[]): string => name.padEnd(24) + cells.map((c) => c.padStart(10)).join('');
  const shown = launches.slice(first);
  return [row('ms', shown.map((_, i) => `lần ${first + i + 1}`)), ...MARKS.map((m) => row(m, shown.map((l) => String(l.get(m) ?? '-'))))].join('\n');
}

/** Electron đặt thư mục dữ liệu theo tên trong package.json của app, hoặc theo tên sản phẩm. */
const installedHomes = (appData: string): string[] => [path.join(appData, 'aidev'), path.join(appData, '@aidev', 'desktop')];

export function newestLog(homes: readonly string[]): string | null {
  const logs = homes.flatMap((h) => findMainLog(h) ?? []).map((file) => ({ file, at: fs.statSync(file).mtimeMs }));
  return logs.sort((a, b) => b.at - a.at)[0]?.file ?? null;
}

function main(): void {
  const at = process.argv[2] ?? process.env['AIDEV_HOME'];
  const log = at === undefined ? newestLog(installedHomes(process.env['APPDATA'] ?? '')) : fs.statSync(at, { throwIfNoEntry: false })?.isFile() ? at : findMainLog(at);
  if (log === null) {
    console.error('Không thấy file log của app. Thêm đường dẫn thư mục dữ liệu vào cuối lệnh.');
    process.exit(1);
  }
  console.log(`${path.basename(log)}\n${startupTable(launchesIn(readLogEvents(log)))}`);
}

if (import.meta.main) main();
