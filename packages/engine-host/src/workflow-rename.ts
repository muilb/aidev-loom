// Đổi tên một workflow lúc nhập kit (F05 R14, AC-05-27; T-05-52): chỉ thay chữ của `id` và của các dòng trỏ tới file prompt, nên chú thích và
// cách viết của tác giả giữ nguyên.
import { stepTextFiles, type Workflow, type WorkflowDraft } from '@aidev/contracts';
import { canonicalJson } from '@aidev/service-workflow-catalog';
import { fileKey, parsedWorkflow, placeOf } from '@aidev/service-workflow-library';
import { isScalar, parseDocument } from 'yaml';

/** Chữ viết trần được mà YAML vẫn đọc ra đúng chuỗi đó, trong khối cũng như trong `{ }`. */
const plain = (s: string) => /^[a-z][\w./-]*$/i.test(s) && !/^(?:true|false|null|yes|no|on|off|y|n)$/i.test(s);

/** Thay chữ của các giá trị đơn ở `path`, mọi chữ khác của file giữ nguyên; có giá trị không tìm thấy → null. */
function withValues(text: string, edits: readonly { path: readonly (string | number)[]; value: string }[]): string | null {
  const doc = parseDocument(text, { logLevel: 'error' });
  const cuts = new Map<number, { to: number; value: string }>();
  for (const { path, value } of edits) {
    const { value: node } = placeOf(doc, path);
    const range = isScalar(node) ? node.range : null;
    if (!range) return null;
    cuts.set(range[0], { to: range[1], value: plain(value) ? value : JSON.stringify(value) });
  }
  return [...cuts].sort(([a], [b]) => b - a).reduce((s, [from, { to, value }]) => s.slice(0, from) + value + (s.slice(from, to).endsWith('\n') ? '\n' : '') + s.slice(to), text);
}

/** Đổi `id` và dời mọi prompt sang `dir`, chữ khác giữ nguyên. Đọc lại không ra đúng workflow đó → null. */
export function renameWorkflow({ yaml, prompts }: WorkflowDraft, w: Workflow, { id, dir }: { id: string; dir: string }): WorkflowDraft | null {
  const folders = prompts.map((p) => p.path.split('/').slice(0, -1));
  const differs = (folders[0] ?? []).findIndex((part, n) => folders.some((f) => f[n] !== part));
  const shared = differs < 0 ? (folders[0]?.length ?? 0) : differs;
  const moved = prompts.map((p) => ({ from: fileKey(p.path), path: [dir, ...p.path.split('/').slice(shared)].join('/'), text: p.text }));
  const want = structuredClone({ ...w, id });
  const edits = [{ path: ['id'] as (string | number)[], value: id }];
  for (const f of stepTextFiles(w)) {
    const i = w.steps.findIndex((s) => s.id === f.stepId);
    const value = moved.find((m) => m.from === fileKey(f.path))?.path;
    const args = want.steps[i]?.with as Record<string, unknown> | undefined;
    if (value === undefined || !args) return null;
    args[f.field] = value;
    edits.push({ path: ['steps', i, 'with', f.field], value });
  }
  const next = withValues(yaml, edits);
  const back = next === null ? null : parsedWorkflow(next);
  return next !== null && back && canonicalJson(back) === canonicalJson(want) ? { yaml: next, prompts: moved.map(({ path, text }) => ({ path, text })) } : null;
}
