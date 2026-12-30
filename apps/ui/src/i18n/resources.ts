// Gom tệp ngôn ngữ thành `resources` của i18next, và dạng gộp cho bản build (T-16-36).
// Hai ngôn ngữ có cùng cây khoá (scripts/i18n-check.ts ép), nên bản build chỉ mang cây khoá một lần:
// lá là các chuỗi theo thứ tự `langs`, nối bằng `sep`. `unpackResources` dựng lại đúng `resources` ban đầu lúc mở app.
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

export type PackedNode = string | { readonly [key: string]: PackedNode };
export interface PackedResources {
  langs: readonly string[];
  /** Ký tự không có trong chuỗi nào; ngắn hơn hẳn một mảng ở mỗi lá. */
  sep: string;
  tree: PackedNode;
}

const SEPARATORS = ['|', '^', '~', '¦', '\u001f'];

function packNode(nodes: readonly unknown[], sep: string, at: string): PackedNode {
  if (nodes.every((n) => typeof n === 'string')) return nodes.join(sep);
  if (!nodes.every((n) => typeof n === 'object' && n !== null && !Array.isArray(n))) {
    throw new Error(`Chuỗi giao diện lệch giữa các ngôn ngữ (hoặc không phải chuỗi) ở "${at}" — chạy scripts/i18n-check.ts`);
  }
  const objects = nodes as Record<string, unknown>[];
  const keys = new Set(objects.flatMap((o) => Object.keys(o)));
  return Object.fromEntries([...keys].map((k) => [k, packNode(objects.map((o) => o[k]), sep, at ? `${at}.${k}` : k)]));
}

/** Gộp các ngôn ngữ thành một cây khoá. Thiếu khoá ở một ngôn ngữ → lỗi (không âm thầm mất chuỗi). */
export function packResources(resources: Resource): PackedResources {
  const langs = Object.keys(resources).sort();
  const all = JSON.stringify(resources);
  const sep = SEPARATORS.find((s) => !all.includes(JSON.stringify(s).slice(1, -1)));
  if (sep === undefined) throw new Error('Chuỗi giao diện dùng hết các ký tự ngăn: thêm một ký tự vào SEPARATORS');
  return { langs, sep, tree: packNode(langs.map((l) => resources[l]), sep, '') };
}

type Tree = { [key: string]: string | Tree };

function pick(node: PackedNode, sep: string, lang: number): string | Tree {
  if (typeof node === 'string') return node.split(sep)[lang] ?? '';
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, pick(v, sep, lang)]));
}

/** Nghịch đảo của `packResources`. */
export function unpackResources({ langs, sep, tree }: PackedResources): Resource {
  return Object.fromEntries(langs.map((l, i) => [l, pick(tree, sep, i) as ResourceLanguage]));
}
