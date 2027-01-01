// Số byte JS + CSS mà app nạp lúc mở (T-05-64, ADR-039): khung, màn được mở lại và chữ của một ngôn ngữ. App mở lại màn dùng lần
// trước (F16 R10), nên lấy màn nặng nhất và ngôn ngữ nặng nhất. Đọc `manifest.json` của Vite nên không phụ thuộc tên tệp đã băm.
// Mọi phần tải bằng `import()` phải có tên ở một trong các danh sách dưới đây. Phần lạ là lỗi: nếu không, dời code sang tải sau
// thì số nhỏ đi dù người dùng vẫn phải chờ phần đó.
import fs from 'node:fs';
import path from 'node:path';

export const MANIFEST = '.vite/manifest.json';
const SHELL = 'index.html';
/** Các màn của app (`apps/ui/src/screens/registry.ts`); mỗi lần mở chỉ chờ một màn, các màn khác tải lúc rảnh. */
export const SCREENS = ['audit', 'board', 'memory', 'needs-you', 'projects', 'sessions', 'settings', 'workflows'].map((s) => `src/screens/${s}/index.tsx`);
/** Tải bằng `import()` nhưng màn cần ngay khi hiện, nên tính cùng màn đó. */
export const WITH_SCREEN = ['src/screens/sessions/SessionsBody.tsx', 'src/components/editor/CodeEditor.tsx'];
/** Được phép nạp sau, không tính vào lúc mở app. Thêm mục mới thì ghi vì sao người dùng không phải chờ nó khi mở app. */
export const DEFERRED = [
  'src/screens/workflows/ai-draft/WorkflowDraftView.tsx', // chỉ hiện khi bấm xem bản nháp workflow trong hội thoại
  'src/screens/workflows/ai-kit/KitAskDialog.tsx', // hộp "Nhờ AI đọc kit", chỉ khi bấm nút ở đầu chat
  'src/screens/workflows/ai-kit/KitListRow.tsx', // danh sách workflow của kit, chỉ ở chat đã nhờ AI đọc kit
  'src/screens/sessions/steps/RoundList.tsx', // khối vòng, chỉ khi bật "Theo vòng" ở session có từ hai vòng
  'src/screens/pr-review/PostButton.tsx', // nút đăng nhận xét, chỉ có ở session bắt đầu từ PR đã kết thúc
  'src/screens/pr-review/markdown.ts', // chỉ chạy khi bấm chép nhận xét
];
/** Module chứa chữ của một ngôn ngữ (`splitLocales` trong `apps/ui/vite-bundle.ts`). */
const TEXTS = /^aidev-strings-/;

interface Chunk {
  file: string;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
}
type Manifest = Record<string, Chunk>;

export interface OpeningSize {
  bytes: number;
  /** Màn nặng nhất, ví dụ `src/screens/workflows/index.tsx`. */
  screen: string;
}

function checkLists(chunks: Manifest): void {
  const listed = [...SCREENS, ...WITH_SCREEN, ...DEFERRED];
  const problems = [
    ...Object.keys(chunks).filter((k) => chunks[k]?.isDynamicEntry && !listed.includes(k) && !TEXTS.test(k)).map((k) => `"${k}" tải sau nhưng chưa có trong danh sách nào`),
    ...[SHELL, ...listed].filter((k) => !chunks[k]).map((k) => `không còn "${k}" trong bản build`),
  ];
  if (!Object.keys(chunks).some((k) => TEXTS.test(k))) problems.push('không có tệp chữ theo ngôn ngữ (splitLocales trong apps/ui/vite-bundle.ts)');
  if (problems.length > 0) throw new Error(`Phần nạp lúc mở app: ${problems.join('; ')} — xem scripts/lib/opening-size.ts`);
}

/** Mọi tệp phải có để hiện các mục `keys`: import tĩnh, CSS, và phần `WITH_SCREEN` mà chúng gọi. */
function filesOf(chunks: Manifest, keys: readonly string[]): Set<string> {
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string): void => {
    const chunk = chunks[key];
    if (!chunk || seen.has(key)) return;
    seen.add(key);
    for (const f of [chunk.file, ...(chunk.css ?? [])]) files.add(f);
    chunk.imports?.forEach(visit);
    chunk.dynamicImports?.filter((k) => WITH_SCREEN.includes(k)).forEach(visit);
  };
  keys.forEach(visit);
  return files;
}

function readManifest(dist: string): Manifest | null {
  const file = path.join(dist, MANIFEST);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest) : null;
}

const sizeIn = (dist: string) => (f: string): number => fs.statSync(path.join(dist, f)).size;

/** Số byte chữ của từng ngôn ngữ trong bản build, ví dụ `{ vi: 179961, ja: 236624 }` (T-16-78). Không có manifest → rỗng, mọi byte tính là code. */
export function textSizes(dist: string): Record<string, number> {
  const size = sizeIn(dist);
  return Object.fromEntries(Object.entries(readManifest(dist) ?? {}).flatMap(([key, chunk]) => (TEXTS.test(key) ? [[key.replace(TEXTS, ''), size(chunk.file)]] : [])));
}

/** `null` = bản build không có manifest (chạy `vite build` thường). */
export function openingSize(dist: string): OpeningSize | null {
  const chunks = readManifest(dist);
  if (!chunks) return null;
  checkLists(chunks);
  const size = sizeIn(dist);
  const texts = Object.values(textSizes(dist));
  const sizes = SCREENS.map((screen) => ({ screen, bytes: [...filesOf(chunks, [SHELL, screen])].reduce((sum, f) => sum + size(f), Math.max(...texts)) }));
  return sizes.reduce((a, b) => (b.bytes > a.bytes ? b : a));
}
