// Python (F08 R13): `pyproject.toml`, có `poetry.lock` thì chạy qua Poetry.
import type { Detector } from './types.ts';

const MANIFEST = 'pyproject.toml';
const LOCK = 'poetry.lock';
const CHECKS = [
  { name: 'unit', table: 'tool.pytest.ini_options', run: 'pytest', poetry: 'poetry run pytest' },
  { name: 'lint', table: 'tool.ruff', run: 'ruff check .', poetry: 'poetry run ruff check .' },
] as const;

/**
 * Tên các bảng `[…]`, đọc theo dòng tiêu đề, không parse TOML (plan F08 P3.4). Giới hạn: không thấy bảng viết dạng `ruff = {…}`
 * hay khoá chấm `ruff.line-length = …` trong `[tool]`; dòng giống tiêu đề nằm trong chuỗi nhiều dòng bị nhận nhầm. Người dùng sửa được ở bản nháp.
 */
function tablesOf(text: string): string[] {
  return text.split('\n').flatMap((raw) => {
    const line = raw.replace(/^\uFEFF/, '').trim();
    const end = line.indexOf(']');
    if (!line.startsWith('[') || end < 0) return [];
    return [line.slice(1, end).split('.').map((k) => k.trim().replace(/^(["'])(.*)\1$/, '$2')).join('.')];
  });
}

export const python: Detector = {
  ecosystem: 'python',
  reads: [MANIFEST],
  detect(files) {
    if (!files.has(MANIFEST)) return null;
    const text = files.text(MANIFEST);
    if (text === undefined) return 'unreadable';
    const tables = tablesOf(text);
    const poetry = files.has(LOCK);
    // Có bảng con (`[tool.ruff.lint]`) là có bảng cha.
    const found = CHECKS.filter((c) => tables.some((t) => t === c.table || t.startsWith(`${c.table}.`)));
    return {
      ...(poetry ? { setup: { run: 'poetry install', file: LOCK } } : {}),
      checks: found.map((c) => ({ name: c.name, run: poetry ? c.poetry : c.run, file: MANIFEST, key: c.table })),
      notes: found.some((c) => c.name === 'unit') ? [] : ['no_test_script'],
    };
  },
};
