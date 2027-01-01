// Các gói chỉ dựng dữ liệu để xem (ADR-035 §5, ADR-044): có chỗ ghi, đọc file hay gọi ra ngoài thì đỏ, phần đó phải sang gói khác. Gói mới
// cùng loại thì thêm tên vào `READ_ONLY`.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

/** Tên gói và số file ít nhất, để đổi chỗ code mà quên sửa ở đây thì test đỏ chứ không quét rỗng. */
const READ_ONLY: readonly (readonly [string, number])[] = [['session-views', 6], ['session-rounds', 3]];

const FORBIDDEN: readonly (readonly [string, RegExp])[] = [
  ['ghi bảng', /\b(?:insert\s+(?:or\s+\w+\s+)?into|replace\s+into|update\s+\w+\s+set|delete\s+from|(?:create|drop|alter)\s+(?:table|index|trigger|view)|pragma)\b/i],
  ['chạy câu lệnh ghi hoặc mở giao dịch', /\.(?:run|exec|tx|transaction)\s*(?:<[^>]*>)?\(/],
  ['ghi event, đẩy tin, gọi lệnh khác', /(?<!\bFROM )\b(?:events|bus)\b|\.(?:append|publish|emit|dispatch)\s*\(/],
  ['module ngoài contracts, kernel và file cùng gói', /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](?!@aidev\/contracts['"]|@aidev\/kernel['"]|\.\/)/],
  ['mạng hoặc process', /\b(?:fetch|process|globalThis)\b/],
];

/** Lỗi thấy trong một file, bỏ comment trước khi quét. */
const problems = (source: string): string[] => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return FORBIDDEN.flatMap(([name, re]) => (re.test(code) ? [name] : []));
};

it.each(READ_ONLY)('ADR-035, ADR-044: không file nào của gói %s ghi dữ liệu, đọc file hay gọi ra ngoài', (name, least) => {
  const src = path.join(import.meta.dirname, '../../packages/services', name, 'src');
  const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  expect(files.length).toBeGreaterThanOrEqual(least);
  expect(files.flatMap((f) => problems(fs.readFileSync(path.join(src, f), 'utf8')).map((p) => `${f}: ${p}`))).toEqual([]);
});

it.each([
  "db.prepare('UPDATE sessions SET title = ?')", 'db.prepare(sql).run(1)', "db.prepare(`INSERT INTO events VALUES (1)`)", 'services.db.tx(() => 1)',
  "router.publish('sessions', [])", "import fs from 'node:fs';", "const fs = await import('node:fs');", "import { x } from '@aidev/service-project';", 'services.events.append(e)', 'const { events } = services;',
])('nhận ra chỗ vi phạm: %s', (code) => {
  expect(problems(code)).not.toEqual([]);
});
