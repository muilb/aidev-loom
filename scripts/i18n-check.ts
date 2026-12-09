// Cổng i18n (01 §8, NFR-10): `vi.json` và `ja.json` phải có cùng tập khoá, không có giá trị rỗng,
// và mọi khoá dùng trong UI (`t('…')`, `i18nKey="…"`) phải tồn tại ở cả hai tệp.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTestFile, walk } from './lib/files.ts';

export const LOCALES = ['vi', 'ja'] as const;
export const LOCALE_DIR = 'apps/ui/src/locales';

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** Làm phẳng JSON lồng nhau thành `a.b.c` → giá trị chuỗi. */
export function flatten(obj: Json, prefix = '', out: Map<string, string> = new Map()): Map<string, string> {
  if (obj !== null && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out.set(prefix, typeof obj === 'string' ? obj : JSON.stringify(obj));
  }
  return out;
}

/** Khoá dùng trong mã nguồn UI: t('key'), t("key"), i18nKey="key". Bỏ plural suffix khi so. */
export function usedKeys(source: string): string[] {
  const keys: string[] = [];
  const re = /\bt\(\s*(['"])((?:(?!\1).)+)\1|i18nKey=(['"])((?:(?!\3).)+)\3/g;
  for (const m of source.matchAll(re)) keys.push((m[2] ?? m[4]) as string);
  return keys;
}

const PLURAL = /_(zero|one|two|few|many|other)$/;

export function check(locales: Record<string, Map<string, string>>, used: Map<string, string>): string[] {
  const errors: string[] = [];
  const names = Object.keys(locales);
  const all = new Set(names.flatMap((n) => [...(locales[n] ?? new Map()).keys()]));
  for (const key of all) {
    for (const n of names) {
      const v = locales[n]?.get(key);
      if (v === undefined) errors.push(`Thiếu khoá "${key}" trong ${n}.json`);
      else if (v.trim() === '') errors.push(`Khoá "${key}" rỗng trong ${n}.json`);
    }
  }
  const base = new Set([...all].map((k) => k.replace(PLURAL, '')));
  for (const [key, where] of used) {
    if (!all.has(key) && !base.has(key)) errors.push(`Khoá "${key}" dùng ở ${where} nhưng không có trong tệp ngôn ngữ`);
  }
  return errors;
}

function main(): void {
  const root = process.cwd();
  const locales: Record<string, Map<string, string>> = {};
  for (const l of LOCALES) {
    const file = path.join(root, LOCALE_DIR, `${l}.json`);
    if (!fs.existsSync(file)) {
      console.error(`✘ Thiếu ${LOCALE_DIR}/${l}.json`);
      process.exit(1);
    }
    locales[l] = flatten(JSON.parse(fs.readFileSync(file, 'utf8')) as Json);
  }
  const used = new Map<string, string>();
  for (const f of walk(root, 'apps/ui/src').filter((x) => /\.(ts|tsx)$/.test(x) && !isTestFile(x))) {
    for (const k of usedKeys(fs.readFileSync(path.join(root, f), 'utf8'))) used.set(k, f);
  }
  const errors = check(locales, used);
  if (errors.length) {
    for (const e of errors) console.error(`✘ ${e}`);
    process.exit(1);
  }
  console.log(`✔ i18n xanh: ${locales.vi?.size ?? 0} khoá × ${LOCALES.length} ngôn ngữ, ${used.size} khoá được dùng`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
