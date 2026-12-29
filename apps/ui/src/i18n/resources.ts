// Gom tệp ngôn ngữ thành `resources` của i18next, và dạng gộp cho bản build (T-16-36).
// Hai ngôn ngữ có cùng cây khoá (scripts/i18n-check.ts ép), nên bản build chỉ mang cây khoá một lần:
// lá là mảng chuỗi theo thứ tự `langs`. `unpackResources` dựng lại đúng `resources` ban đầu lúc mở app.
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

export type PackedNode = readonly string[] | { readonly [key: string]: PackedNode };
export interface PackedResources {
  langs: readonly string[];
  tree: PackedNode;
}

function packNode(nodes: readonly unknown[], at: string): PackedNode {
  if (nodes.every((n) => typeof n === 'string')) return nodes;
  if (!nodes.every((n) => typeof n === 'object' && n !== null && !Array.isArray(n))) {
    throw new Error(`Chuỗi giao diện lệch giữa các ngôn ngữ (hoặc không phải chuỗi) ở "${at}" — chạy scripts/i18n-check.ts`);
  }
  const objects = nodes as Record<string, unknown>[];
  const keys = new Set(objects.flatMap((o) => Object.keys(o)));
  return Object.fromEntries([...keys].map((k) => [k, packNode(objects.map((o) => o[k]), at ? `${at}.${k}` : k)]));
}

/** Gộp các ngôn ngữ thành một cây khoá. Thiếu khoá ở một ngôn ngữ → lỗi (không âm thầm mất chuỗi). */
export function packResources(resources: Resource): PackedResources {
  const langs = Object.keys(resources).sort();
  return { langs, tree: packNode(langs.map((l) => resources[l]), '') };
}

type Tree = { [key: string]: string | Tree };

function pick(node: PackedNode, lang: number): string | Tree {
  if (Array.isArray(node)) return (node as readonly string[])[lang] ?? '';
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, pick(v, lang)]));
}

/** Nghịch đảo của `packResources`. */
export function unpackResources({ langs, tree }: PackedResources): Resource {
  return Object.fromEntries(langs.map((l, i) => [l, pick(tree, i) as ResourceLanguage]));
}
