// Gom tệp ngôn ngữ thành `resources` của i18next, và dạng gộp cho bản build (T-16-36).
// Hai ngôn ngữ có cùng cây khoá (scripts/i18n-check.ts ép), nên bản build chỉ mang cây khoá một lần:
// lá là các chuỗi theo thứ tự `langs`, nối bằng `sep`; lá lặp lại một lá trước đó thì là số thứ tự của lá đó. `unpackResources` dựng lại đúng `resources` ban đầu lúc mở app.
import type { Resource, ResourceLanguage } from 'i18next';

export type LocaleModules = Record<string, { default: unknown }>;

/** `../locales/vi/f16.json` → resources.vi.f16. Đường dẫn không đúng mẫu bị bỏ qua. */
export function buildResources(modules: LocaleModules): Resource {
  const out: Resource = {};
  for (const [file, mod] of Object.entries(modules)) {
    const m = /\/locales\/([^/]+)\/([^/]+)\.json$/.exec(file);
    if (!m) continue;
    const [, lang, ns] = m as unknown as [string, string, string];
    const langRes: ResourceLanguage = out[lang] ?? (out[lang] = {});
    langRes[ns] = mod.default as ResourceLanguage[string];
  }
  return out;
}

/** Cây khoá. Lá `0` = chuỗi kế tiếp trong danh sách; lá `n` = lặp lại chuỗi thứ `n` (đếm từ 1), giống nhau ở mọi ngôn ngữ (T-05-62). */
export type KeyTree = number | { readonly [key: string]: KeyTree };
export interface SplitResources {
  keys: KeyTree;
  /** Ký tự không có trong chuỗi nào; ngắn hơn hẳn một mảng JSON. */
  sep: string;
  /** Chữ của từng ngôn ngữ, theo đúng thứ tự lá `0` của `keys`. */
  texts: Record<string, string>;
}

const SEPARATORS = ['|', '^', '~', '¦', '\u001f'];

/** Đi hết cây của mọi ngôn ngữ cùng lúc, thêm từng bộ chuỗi chưa gặp vào `found`. Lệch cây → lỗi (không âm thầm mất chuỗi). */
function splitNode(nodes: readonly unknown[], found: Map<string, readonly string[]>, at: string): KeyTree {
  if (nodes.every((n) => typeof n === 'string')) {
    const id = JSON.stringify(nodes);
    const known = [...found.keys()].indexOf(id);
    if (known < 0) found.set(id, nodes);
    return known + 1;
  }
  if (!nodes.every((n) => typeof n === 'object' && n !== null && !Array.isArray(n))) {
    throw new Error(`Chuỗi giao diện lệch giữa các ngôn ngữ (hoặc không phải chuỗi) ở "${at}" — chạy scripts/i18n-check.ts`);
  }
  const objects = nodes as Record<string, unknown>[];
  // Qua một object để có đúng thứ tự mà `joinStrings` sẽ đi: khoá dạng số luôn đứng trước.
  const keys = Object.keys(Object.fromEntries(objects.flatMap((o) => Object.keys(o)).map((k) => [k, 0])));
  return Object.fromEntries(keys.map((k) => [k, splitNode(objects.map((o) => o[k]), found, at ? `${at}.${k}` : k)]));
}

/** Tách thành một cây khoá chung và chữ của từng ngôn ngữ. */
export function splitResources(resources: Resource): SplitResources {
  const langs = Object.keys(resources);
  const all = JSON.stringify(resources);
  const sep = SEPARATORS.find((s) => !all.includes(JSON.stringify(s).slice(1, -1)));
  if (sep === undefined) throw new Error('Chuỗi giao diện dùng hết các ký tự ngăn: thêm một ký tự vào SEPARATORS');
  const found = new Map<string, readonly string[]>();
  const keys = splitNode(langs.map((l) => resources[l]), found, '');
  return { keys, sep, texts: Object.fromEntries(langs.map((l, i) => [l, [...found.values()].map((texts) => texts[i]).join(sep)])) };
}

type Tree = { [key: string]: string | Tree };

/** Dựng lại chuỗi của một ngôn ngữ từ cây khoá chung và chữ của nó. */
export function joinStrings(keys: KeyTree, sep: string, text: string): ResourceLanguage {
  const values = text.split(sep);
  let next = 0;
  const fill = (node: KeyTree): string | Tree =>
    typeof node === 'number' ? (values[node === 0 ? next++ : node - 1] ?? '') : Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v)]));
  return fill(keys) as ResourceLanguage;
}
