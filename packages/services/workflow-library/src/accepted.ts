// Bản workflow của người dùng đã chấp nhận (F05 R2b, T-05-25): lần app lưu hoặc lần người dùng xác nhận gần nhất của mỗi `id`, gồm file
// workflow và mọi file prompt. Nằm ở một dòng riêng của bảng `settings`; `settings.update` không biết khoá này nên không ghi được.
import { createHash } from 'node:crypto';
import { type Db, workflowDraftHashInput, type WorkflowDraft, WorkflowTrustFileSchema, type WorkflowTrustFile } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';

const KEY = 'workflows.accepted';

/** Dòng hỏng hay sửa tay → rỗng: mọi bản phải xác nhận lại. */
function readAll(db: Db): Map<string, readonly WorkflowTrustFile[]> {
  const row = db.prepare('SELECT value_json AS v FROM settings WHERE key = ?').get<{ v: string }>(KEY);
  try {
    const raw = JSON.parse(row?.v ?? '{}') as Record<string, unknown> | null;
    return new Map(Object.entries(raw ?? {}).flatMap(([id, v]) => {
      const files = WorkflowTrustFileSchema.array().safeParse(v);
      return files.success ? [[id, files.data] as const] : [];
    }));
  } catch {
    return new Map();
  }
}

export const acceptedFiles = (db: Db, id: string): readonly WorkflowTrustFile[] => readAll(db).get(id) ?? [];

/** Mã băm của các lệnh soạn. */
export const draftHash = (d: WorkflowDraft): string => createHash('sha256').update(workflowDraftHashInput(d)).digest('hex');

const writeAll = (db: Db, all: Map<string, readonly WorkflowTrustFile[]>) =>
  db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json').run(KEY, JSON.stringify(Object.fromEntries(all)));

/** Như tập tin cậy của project: `changed` = file đã chấp nhận với nội dung khác, `new` = chưa từng, `unreadable` = không đọc được đủ. */
export function acceptedTrust(known: readonly WorkflowTrustFile[], f: Omit<WorkflowTrustFile, 'sha256'> & { sha256: string | null }): 'trusted' | 'changed' | 'new' | 'unreadable' {
  if (f.sha256 === null) return 'unreadable';
  const same = known.find((k) => k.kind === f.kind && k.path === f.path);
  if (!same) return 'new';
  return same.sha256 === f.sha256 ? 'trusted' : 'changed';
}

/**
 * Ghi bản vừa chấp nhận, thay bản cũ của `id`, kèm event `workflow_saved` cùng transaction (INV-03). `cause`: `editor` = app vừa lưu
 * (T-05-22), `confirmed` = người dùng vừa xem và xác nhận. Bên gọi bảo đảm `files` và `draft` là cùng một lần đọc.
 */
export function acceptWorkflow(
  services: Pick<KernelServices, 'db' | 'events'>, req: { id: string; files: readonly WorkflowTrustFile[]; draft: WorkflowDraft; cause: 'editor' | 'confirmed' },
): void {
  services.events.transact((emit) => {
    writeAll(services.db, readAll(services.db).set(req.id, req.files));
    emit({ type: 'workflow_saved', actor: 'user', payload: { id: req.id, hash: draftHash(req.draft), cause: req.cause } });
  });
}

/** App vừa xoá workflow: file cùng tên xuất hiện lại thì phải xác nhận như file mới. */
export function forgetWorkflow(services: Pick<KernelServices, 'db' | 'events'>, req: { id: string; hash: string }): void {
  services.events.transact((emit) => {
    const all = readAll(services.db);
    all.delete(req.id);
    writeAll(services.db, all);
    emit({ type: 'workflow_deleted', actor: 'user', payload: req });
  });
}
