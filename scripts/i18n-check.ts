// Cổng i18n (01 §8, NFR-10, AC-12-09 phần CI; T-12-11).
// Tệp ngôn ngữ theo namespace: `apps/ui/src/locales/<lang>/<ns>.json`, ns = `common` hoặc `fNN` (feature).
// Chữ của phần nạp sau ở `<lang>/later/<ns>.json`, cùng namespace với tệp chính nhưng không trùng khoá cấp một.
// Kiểm:
//  1. Mọi ngôn ngữ có cùng tập namespace và cùng tập khoá; không giá trị rỗng; cùng biến nội suy `{{x}}`.
//  2. Mọi khoá dùng trong UI (`t('ns:khoá')`, `tKey('ns:khoá')`, `i18nKey="…"`) tồn tại ở mọi ngôn ngữ.
//     Khoá không ghi namespace → namespace của `useTranslation('<ns>')` trong file, mặc định `common`.
//  3. Không chuỗi cứng trong JSX của `.tsx` (chữ trong thẻ, thuộc tính hiển thị như `aria-label`, `title`).
//     Dòng có chú thích `i18n-ignore` được bỏ qua.
//  4. Khoá `x_linux` (câu riêng cho Linux) phải có khoá gốc `x`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isTestFile, walk } from './lib/files.ts';

export const LOCALES = ['vi', 'ja'] as const;
export const LOCALE_DIR = 'apps/ui/src/locales';
export const UI_SRC = 'apps/ui/src';
export const DEFAULT_NS = 'common';
const LATER = 'later';
export const NS_PATTERN = /^(common|f\d{2})$/;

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

/** Một ngôn ngữ: namespace có tệp + khoá đầy đủ dạng `ns:a.b`. */
export interface Catalog {
  namespaces: Set<string>;
  keys: Map<string, string>;
}

/** Đọc `<dir>/<lang>/*.json` và `<dir>/<lang>/later/*.json` của mọi ngôn ngữ; lỗi định dạng / tên namespace / tệp kiểu cũ đưa vào `errors`. */
export function loadCatalogs(localeDir: string, langs: readonly string[] = LOCALES): { catalogs: Record<string, Catalog>; errors: string[] } {
  const errors: string[] = [];
  const catalogs: Record<string, Catalog> = {};
  for (const lang of langs) {
    if (fs.existsSync(path.join(localeDir, `${lang}.json`))) {
      errors.push(`Tệp kiểu cũ ${lang}.json — chuyển sang ${lang}/<namespace>.json (T-12-11)`);
    }
    const cat: Catalog = { namespaces: new Set(), keys: new Map() };
    catalogs[lang] = cat;
    const dir = path.join(localeDir, lang);
    if (!fs.existsSync(dir)) {
      errors.push(`Thiếu thư mục ngôn ngữ ${lang}/`);
      continue;
    }
    const later = path.join(dir, LATER);
    const files = [...fs.readdirSync(dir), ...(fs.existsSync(later) ? fs.readdirSync(later).map((f) => `${LATER}/${f}`) : [])];
    const tops = new Set<string>();
    for (const file of files.filter((f) => f.endsWith('.json')).sort()) {
      const ns = path.basename(file, '.json');
      if (!NS_PATTERN.test(ns)) errors.push(`Namespace "${ns}" (${lang}/${file}) không đúng mẫu common | fNN`);
      let data: Json;
      try {
        data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Json;
      } catch (e) {
        errors.push(`${lang}/${file} không phải JSON hợp lệ: ${(e as Error).message}`);
        continue;
      }
      cat.namespaces.add(ns);
      for (const top of Object.keys(data ?? {})) {
        if (tops.has(`${ns}:${top}`)) errors.push(`Khoá cấp một "${ns}:${top}" có ở cả tệp chính và tệp nạp sau của ${lang}`);
        tops.add(`${ns}:${top}`);
      }
      for (const [k, v] of flatten(data)) if (k !== '') cat.keys.set(`${ns}:${k}`, v);
    }
  }
  return { catalogs, errors };
}

/** Namespace mặc định của một file: tham số đầu của `useTranslation('ns')` / `useTranslation(['ns', …])`. */
export function fileNamespace(source: string): string {
  const m = /\buseTranslation\(\s*\[?\s*(['"])([\w-]+)\1/.exec(source);
  return m?.[2] ?? DEFAULT_NS;
}

/** Khoá dùng trong mã nguồn UI: t('k'), tKey('k'), i18nKey="k". Trả dạng đầy đủ `ns:k`. */
export function usedKeys(source: string): string[] {
  const ns = fileNamespace(source);
  const keys: string[] = [];
  const re = /\b(?:t|tKey)\(\s*(['"])((?:(?!\1).)+)\1|i18nKey=(['"])((?:(?!\3).)+)\3/g;
  for (const m of source.matchAll(re)) {
    const k = (m[2] ?? m[4]) as string;
    keys.push(k.includes(':') ? k : `${ns}:${k}`);
  }
  return keys;
}

/** Tên biến nội suy `{{name}}` / `{{name, format}}` của một chuỗi. */
export function interpolationVars(s: string): string[] {
  return [...new Set([...s.matchAll(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/g)].map((m) => m[1] as string))].sort();
}

/** Câu riêng cho Linux đặt cạnh câu gốc cùng tên (T-16-83, apps/ui/src/i18n/system-strings.ts). */
const LINUX = /_linux$/;
const PLURAL = /_(zero|one|two|few|many|other)$/;

function checkCatalogs(catalogs: Record<string, Catalog>, errors: string[]): Set<string> {
  const langs = Object.keys(catalogs);
  const allNs = new Set(langs.flatMap((l) => [...(catalogs[l]?.namespaces ?? [])]));
  for (const ns of allNs) {
    for (const l of langs) if (!catalogs[l]?.namespaces.has(ns)) errors.push(`Thiếu tệp ${l}/${ns}.json`);
  }
  const all = new Set(langs.flatMap((l) => [...(catalogs[l]?.keys.keys() ?? [])]));
  for (const key of all) {
    const values: string[] = [];
    for (const l of langs) {
      const v = catalogs[l]?.keys.get(key);
      if (v === undefined) errors.push(`Thiếu khoá "${key}" trong ${l}`);
      else if (v.trim() === '') errors.push(`Khoá "${key}" rỗng trong ${l}`);
      else values.push(v);
    }
    const vars = new Set(values.map((v) => interpolationVars(v).join(',')));
    if (vars.size > 1) errors.push(`Khoá "${key}" có biến nội suy khác nhau giữa các ngôn ngữ`);
  }
  for (const key of all) if (LINUX.test(key) && !all.has(key.replace(LINUX, ''))) errors.push(`Khoá "${key}" không có câu gốc đi cùng`);
  return all;
}

/** Lỗi theo thứ tự: namespace / khoá thiếu, rỗng, nội suy lệch; rồi khoá dùng mà không khai báo. */
export function check(catalogs: Record<string, Catalog>, used: Map<string, string>): string[] {
  const errors: string[] = [];
  const all = checkCatalogs(catalogs, errors);
  const base = new Set([...all].map((k) => k.replace(PLURAL, '')));
  for (const [key, where] of used) {
    if (!all.has(key) && !base.has(key)) errors.push(`Khoá "${key}" dùng ở ${where} nhưng không có trong tệp ngôn ngữ`);
  }
  return errors;
}

/** Thuộc tính JSX hiển thị cho người dùng (kể cả trình đọc màn hình) — phải qua i18n. */
const VISIBLE_ATTRS = new Set(['aria-label', 'aria-description', 'aria-placeholder', 'aria-valuetext', 'title', 'placeholder', 'alt', 'label']);
const LETTER = /\p{L}/u;

/** NFR-10: chuỗi cứng trong JSX (`.tsx`). Trả `file:dòng: trích đoạn`. */
export function hardcodedStrings(source: string, file: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split('\n');
  const out: string[] = [];
  const report = (node: ts.Node, text: string): void => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (lines[line]?.includes('i18n-ignore')) return;
    out.push(`${file}:${line + 1}: "${text.trim().slice(0, 60)}"`);
  };
  const isStr = (n: ts.Node | undefined): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
    !!n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n));
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node) && LETTER.test(node.text)) report(node, node.text);
    else if (ts.isJsxAttribute(node) && VISIBLE_ATTRS.has(node.name.getText(sf))) {
      const init = node.initializer;
      const lit = init && ts.isJsxExpression(init) ? init.expression : init;
      if (isStr(lit) && LETTER.test(lit.text)) report(node, lit.text);
    } else if (
      ts.isJsxExpression(node) &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)) &&
      isStr(node.expression) &&
      LETTER.test(node.expression.text)
    ) {
      report(node, node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function main(): void {
  const root = process.cwd();
  const { catalogs, errors } = loadCatalogs(path.join(root, LOCALE_DIR));
  const used = new Map<string, string>();
  const sources = walk(root, UI_SRC).filter((x) => /\.(ts|tsx)$/.test(x) && !isTestFile(x));
  for (const f of sources) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    for (const k of usedKeys(text)) used.set(k, f);
    if (f.endsWith('.tsx')) for (const h of hardcodedStrings(text, f)) errors.push(`Chuỗi cứng (NFR-10) ở ${h}`);
  }
  errors.push(...check(catalogs, used));
  if (errors.length) {
    for (const e of errors) console.error(`✘ ${e}`);
    process.exit(1);
  }
  const first = catalogs[LOCALES[0]];
  console.log(
    `✔ i18n xanh: ${first?.keys.size ?? 0} khoá, ${first?.namespaces.size ?? 0} namespace × ${LOCALES.length} ngôn ngữ, ` +
      `${used.size} khoá được dùng`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
