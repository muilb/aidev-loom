// Kiểm bước `decide` lúc nạp workflow (F14 R17, AC-14-09; 02 §3.8 quy tắc 2) bằng chính `DecideWithSchema` mà bước dùng lúc chạy.
import { type DecideLabelWarning, DecideWithSchema, templatePaths, type Workflow } from '@aidev/contracts';

const valueAt = (root: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>((v, k) => (v !== null && typeof v === 'object' ? (v as Record<PropertyKey, unknown>)[k] : undefined), root);

/**
 * `with` sai của mọi bước `decide` → `fieldErrors` (`steps.<i>.with.<trường>`); rỗng = hợp lệ. Chuỗi có `{{…}}` chưa render thì
 * chưa biết giá trị → để bước kiểm lúc chạy. Riêng trường cần số / boolean / object vẫn là lỗi: render luôn ra chuỗi (02 §3.5).
 */
export function workflowDecideIssues(w: Pick<Workflow, 'steps'>): Record<string, string> {
  const out: Record<string, string> = {};
  w.steps.forEach((s, i) => {
    if (s.uses !== 'decide') return;
    const raw = s.with ?? {};
    for (const e of DecideWithSchema.safeParse(raw).error?.issues ?? []) {
      const v = valueAt(raw, e.path);
      if (e.code !== 'invalid_type' && typeof v === 'string' && templatePaths(v).paths.length > 0) continue;
      out[['steps', i, 'with', ...e.path.map(String)].join('.')] ??= e.message;
    }
  });
  return out;
}

/** Cảnh báo nhãn viết sai trong `when` (R17) thành một dòng cho người viết workflow. */
export const labelWarningText = (x: DecideLabelWarning): string => `bước ${x.stepId}: when so với nhãn "${x.label}" không có trong bước decide ${x.decideStepId}`;
