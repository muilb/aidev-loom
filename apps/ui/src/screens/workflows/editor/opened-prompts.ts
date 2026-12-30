// File prompt đang có trên đĩa mà bản đã lưu chưa dùng (F05 R6, R8; T-05-38): mở chữ của nó vào bản nháp, nhớ `hash` để Lưu chỉ ghi đè đúng
// bản đã mở, và đổi sang tên file khác. Hàm thuần trên bản nháp; hỏi engine ở `useOpenPrompts`.
import type { ApiInput, ApiOutput } from '@aidev/contracts';
import type { MyDraft, OpenedPrompt } from './my-drafts.ts';
import { withoutTyped, withPrompt, type Patch, type PromptFile } from './prompt-files.ts';
import { fileKey, promptRefs, withPromptPath } from './yaml-text.ts';

type Found = ApiOutput<'workflow.promptFile'>;
const without = (list: MyDraft['opened'], key: string): OpenedPrompt[] => (list ?? []).filter((o) => fileKey(o.path) !== key);
const textOf = (draft: MyDraft, key: string) => draft.prompts.find((p) => fileKey(p.path) === key)?.text;

/** Đưa các file vừa đọc được vào bản nháp, không tính là người dùng đã gõ. File đã có chữ, hay không còn dòng nào trỏ tới, thì để yên. */
export function withFound(draft: MyDraft, found: readonly { path: string; file: Found }[]): Patch | null {
  const refs = new Set(promptRefs(draft.yaml).map(fileKey));
  const fresh = found.filter(({ path }) => refs.has(fileKey(path)) && textOf(draft, fileKey(path)) === undefined);
  if (fresh.length === 0) return null;
  const keys = new Set(fresh.map((f) => fileKey(f.path)));
  return {
    prompts: [...draft.prompts, ...fresh.map(({ path, file }) => ({ path, text: file.text }))],
    opened: [...(draft.opened ?? []).filter((o) => !keys.has(fileKey(o.path))), ...fresh.map(({ path, file }) => ({ path, ...file }))],
    touched: draft.touched?.filter((k) => !keys.has(k)),
  };
}

/** Bỏ file đã mở mà không còn dòng nào trỏ tới và người dùng chưa sửa: gõ dở tên file có thể lướt qua nhiều file. */
export function pruned(draft: MyDraft, disk: MyDraft | null): MyDraft {
  if (draft.opened === undefined) return draft;
  const refs = new Set(promptRefs(draft.yaml).map(fileKey));
  const saved = new Set(disk?.prompts.map((p) => fileKey(p.path)));
  const gone = new Set<string>();
  const opened = draft.opened.filter((o) => {
    const key = fileKey(o.path);
    if (saved.has(key)) return false;
    if (refs.has(key) || (draft.touched?.includes(key) && textOf(draft, key) !== o.text)) return true;
    gone.add(key);
    return false;
  });
  return { ...draft, opened: opened.length > 0 ? opened : undefined, prompts: draft.prompts.filter((p) => !gone.has(fileKey(p.path))) };
}

/** Phần `opened` gửi khi Lưu: chỉ file trong `prompts` và không thuộc bản đã lưu. */
export function openedToSend(draft: MyDraft, disk: MyDraft | null, prompts: MyDraft['prompts']): NonNullable<ApiInput<'workflow.save'>['opened']> {
  const saved = new Set(disk?.prompts.map((p) => fileKey(p.path)));
  const sent = new Set(prompts.map((p) => fileKey(p.path)));
  return (draft.opened ?? []).filter((o) => sent.has(fileKey(o.path)) && !saved.has(fileKey(o.path))).map(({ path, hash }) => ({ path, hash }));
}

/**
 * File đã đổi trên đĩa sau khi mở: `load` lấy chữ mới, `keep` giữ chữ đang soạn và tính là sửa từ bản mới. `found` null = file không còn: chữ
 * đang soạn ở lại, Lưu sẽ tạo file. `seen`: chữ lúc người dùng chọn; đã gõ thêm trong lúc chờ thì không đè.
 */
export function withReopened(draft: MyDraft, { key, path, text: seen }: Pick<PromptFile, 'key' | 'path' | 'text'>, choice: 'load' | 'keep', found: Found | null): Patch | null {
  const text = textOf(draft, key);
  if (text === undefined || (choice === 'load' && text !== seen)) return null;
  const load = choice === 'load' && found !== null;
  return {
    prompts: load ? draft.prompts.map((p) => (fileKey(p.path) === key ? { ...p, text: found.text } : p)) : draft.prompts,
    opened: [...without(draft.opened, key), ...(found === null ? [] : [{ path, ...found }])],
    touched: [...(draft.touched ?? []).filter((k) => k !== key), ...(load ? [] : [key])],
  };
}

/** Engine vừa cho biết ai đang dùng file này. */
export const withUsers = (draft: MyDraft, key: string, usedBy: Found['usedBy']): Patch => ({
  prompts: draft.prompts,
  opened: draft.opened?.map((o) => (fileKey(o.path) === key ? { ...o, usedBy } : o)),
});

/** Đổi mọi dòng `prompt_file`, `criteria_file` từ file này sang `to` và mang chữ theo; phần YAML còn lại giữ nguyên. */
export function withRenamed(draft: MyDraft, key: string, to: string): (Patch & Pick<MyDraft, 'yaml'>) | null {
  const yaml = withPromptPath(draft.yaml, key, to);
  if (yaml === draft.yaml || textOf(draft, key) === undefined) return null;
  return {
    yaml,
    prompts: draft.prompts.map((p) => (fileKey(p.path) === key ? { ...p, path: to } : p)),
    opened: without(draft.opened, key),
    touched: [...(draft.touched ?? []).filter((k) => k !== key), fileKey(to)],
  };
}

/** Chuyển chữ của `from` (không còn dòng nào trỏ tới) sang `to`; `from` về bản trên đĩa, không có thì bỏ. */
export function withMovedText(draft: MyDraft, disk: MyDraft | null, from: string, to: Pick<PromptFile, 'key' | 'path'>): Patch | null {
  const text = textOf(draft, from);
  if (text === undefined || textOf(draft, to.key) !== undefined) return null;
  return withPrompt({ ...draft, ...withoutTyped(draft, disk, from) }, to, text);
}

/** Workflow khác đang dùng file đã mở: tên của chúng; null = không biết chắc. `own`: `id` của bản đã lưu. */
export const otherUsers = ({ usedBy }: OpenedPrompt, own: string | null): string[] | null => usedBy?.filter((id) => id !== own) ?? null;

/** `prompts/soat.md` → `prompts/soat-2.md`, tên chưa có trong bản đang soạn. */
export function nextPath(path: string, files: readonly Pick<PromptFile, 'key'>[]): string {
  const [, stem = path, ext = ''] = /^(.*?)(?:-\d{1,3})?(\.[^./]*)?$/.exec(path) ?? [];
  for (let n = 2; ; n++) {
    const next = `${stem}-${n}${ext}`;
    if (!files.some((f) => f.key === fileKey(next))) return next;
  }
}
