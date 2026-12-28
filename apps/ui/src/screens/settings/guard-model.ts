// Logic thuần của Settings › Bảo mật › Guard (F12 R17; T-12-38): ô nhập ↔ guard, và từng thay đổi áp lên danh sách engine
// đang giữ. `settings.update` thay cả mảng `security.guards`, nên mỗi thay đổi tính trên danh sách vừa đọc lại, không trên
// bản đang hiện: cửa sổ khác vừa thêm / sửa guard thì không bị ghi đè.
import { AppGuardSchema, type AppGuard, GUARDS_MAX, type GuardDef } from '@aidev/contracts';

export interface GuardDraft {
  name: string;
  /** Tên tool cách nhau bởi dấu phẩy, dấu cách hay xuống dòng; trống = mọi tool. */
  tools: string;
  /** argv: mỗi dòng một tham số. */
  run: string;
  mode: GuardDef['mode'];
  timeout: string;
}

export type GuardField = 'name' | 'tools' | 'run' | 'timeout';
export type GuardErrors = Partial<Record<GuardField, 'invalid' | 'duplicate'>>;

export const draftOf = (g: AppGuard | null): GuardDraft => ({
  name: g?.name ?? '',
  tools: g?.match?.tools?.join(', ') ?? '',
  run: g?.run.join('\n') ?? '',
  mode: g?.mode ?? 'persistent',
  timeout: String(g?.timeout ?? 5),
});

/** argv của ô nhập. Ô không đổi → giữ đúng mảng cũ (tham số có xuống dòng không bị tách). Dòng trống bị bỏ, dấu cách giữ nguyên. */
export function argvOf(run: string, original: AppGuard | null): string[] {
  if (original && run === original.run.join('\n')) return original.run;
  return run.split(/\r?\n/).filter((l) => l.trim() !== '');
}

/** Guard hợp lệ theo schema contracts, hoặc lỗi theo ô. `names`: tên các guard khác. */
export function parseDraft(d: GuardDraft, original: AppGuard | null, names: readonly string[]): { guard: AppGuard } | { errors: GuardErrors } {
  const tools = d.tools.split(/[\s,]+/).filter((x) => x !== '');
  const r = AppGuardSchema.safeParse({
    name: d.name.trim(),
    ...(tools.length > 0 ? { match: { tools } } : {}),
    run: argvOf(d.run, original),
    mode: d.mode,
    timeout: d.timeout.trim() === '' ? NaN : Number(d.timeout),
    enabled: true, // sửa guard: `applyGuardOp` giữ cờ đang có
  });
  const errors: GuardErrors = {};
  for (const issue of r.error?.issues ?? []) errors[issue.path[0] === 'match' ? 'tools' : (issue.path[0] as GuardField)] = 'invalid';
  if (errors.name === undefined && names.includes(d.name.trim())) errors.name = 'duplicate';
  return r.success && errors.name === undefined ? { guard: r.data } : { errors };
}

/** Một thay đổi của người dùng. `shown` = guard đúng như đang hiện lúc bấm. */
export type GuardOp =
  | { type: 'add'; guard: AppGuard }
  | { type: 'edit'; shown: AppGuard; guard: AppGuard }
  | { type: 'remove'; shown: AppGuard }
  | { type: 'toggle'; shown: AppGuard }
  | { type: 'move'; shown: AppGuard; by: -1 | 1 };

const same = (a: AppGuard, b: AppGuard): boolean => {
  const key = (g: AppGuard) => JSON.stringify([g.name, g.match?.tools ?? [], g.run, g.mode, g.timeout, g.enabled]);
  return key(a) === key(b);
};

/** Áp thay đổi lên danh sách vừa đọc; null = danh sách đã khác bản đang hiện ở đúng guard đó → không ghi. */
export function applyGuardOp(list: readonly AppGuard[], op: GuardOp): AppGuard[] | null {
  if (op.type === 'add') return list.length >= GUARDS_MAX || list.some((g) => g.name === op.guard.name) ? null : [...list, op.guard];
  const at = list.findIndex((g) => same(g, op.shown));
  if (at < 0) return null;
  if (op.type === 'remove') return list.filter((_, i) => i !== at);
  if (op.type === 'toggle') return list.map((g, i) => (i === at ? { ...g, enabled: !g.enabled } : g));
  if (op.type === 'edit') {
    // `enabled` theo bản đang có: form không sửa cờ này.
    if (list.some((g, i) => i !== at && g.name === op.guard.name)) return null;
    return list.map((g, i) => (i === at ? { ...op.guard, enabled: g.enabled } : g));
  }
  const to = at + op.by;
  if (to < 0 || to >= list.length) return null;
  const next = [...list];
  next.splice(to, 0, ...next.splice(at, 1));
  return next;
}

/** Tool hay thử nhất và input mẫu (tên trường theo provider Claude). */
export const SAMPLE_INPUTS: Readonly<Record<string, Record<string, string>>> = {
  Read: { file_path: 'src/index.ts' },
  Grep: { pattern: 'TODO', path: 'src' },
  Bash: { command: 'cat notes.txt' },
  PowerShell: { command: 'Get-Content notes.txt' },
  Edit: { file_path: 'src/index.ts', old_string: 'a', new_string: 'b' },
  Write: { file_path: 'src/new.ts', content: 'x' },
};
export const sampleText = (tool: string): string => JSON.stringify(SAMPLE_INPUTS[tool] ?? {}, null, 2);

/** Input mẫu người dùng nhập: phải là một object JSON; null = sai. */
export function parseInput(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
