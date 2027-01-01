// Nối `workflow.suggest` (F02 R10, F14 R12; T-02-17) vào engine: Jev theo cài đặt, cài đặt và ràng buộc nhóm của project, các workflow hỏi
// được, và transaction ghi bản ghi không có session (INV-16). `service-workflow-suggest` không tự mở transaction (INV-15).
import { withSharedReads } from '@aidev/adapter-git';
import { ApiFailure, type DecisionProvider, type DecisionsAppSettings, requestMode, WORKFLOW_SUGGEST_LIMITS } from '@aidev/contracts';
import { type HandlerRegistrar, writeSessionlessDecision } from '@aidev/kernel';
import { createProjectStore } from '@aidev/service-project';
import type { CatalogEntry, LayeredCatalog } from '@aidev/service-workflow-catalog';
import type { PreviewPorts } from '@aidev/service-workflow-library';
import { registerWorkflowSuggestHandler, type SuggestWorkflow } from '@aidev/service-workflow-suggest';

export interface SuggestJev {
  provider: DecisionProvider;
  settings(): DecisionsAppSettings;
  /** Không gọi mạng. */
  hasKey(): boolean;
}

export interface WorkflowSuggestDeps {
  jev: SuggestJev;
  catalog: LayeredCatalog;
  preview: PreviewPorts;
  onError?: ((err: unknown) => void) | undefined;
  onClose?: ((stop: () => void) => void) | undefined;
}

/** Số workflow kiểm tin cậy cùng lúc: mỗi cái vài lệnh git. */
const AT_ONCE = 8;

/** Đúng bản session sẽ chạy và đã được tin cậy (F12 R2d): cùng phép kiểm với Xem trước. Không đọc được thì coi là chưa. */
async function trusted({ catalog, preview }: WorkflowSuggestDeps, projectId: string, e: CatalogEntry): Promise<boolean> {
  if (e.source === 'built-in') return true;
  try {
    const entry = await catalog.effective(e.workflow.id, { projectId });
    return entry.source === e.source && (await preview.trusted?.({ projectId, entry, sha: entry.configSha })) === true;
  } catch {
    return false;
  }
}

/** Workflow người dùng chọn được ở hộp Session mới, có nhận yêu cầu, đã tin cậy. Quá trần thì dừng sớm: đằng nào cũng không hỏi. */
async function askableWorkflows(d: WorkflowSuggestDeps, projectId: string): Promise<SuggestWorkflow[]> {
  const { entries } = await d.catalog.view(d.catalog.projectInSessions ? projectId : undefined, undefined, true);
  const rows = entries.filter((e) => e.effective && requestMode(e.workflow) !== 'none');
  const out: SuggestWorkflow[] = [];
  // Dư một: workflow `id: other` bị bỏ sau.
  for (let i = 0; i < rows.length && out.length <= WORKFLOW_SUGGEST_LIMITS.maxWorkflows + 1; i += AT_ONCE) {
    const part = rows.slice(i, i + AT_ONCE);
    const ok = await Promise.all(part.map((e) => trusted(d, projectId, e)));
    out.push(...part.filter((_, k) => ok[k]).map(({ workflow: w }) => ({ id: w.id, title: w.title, description: w.description ?? null })));
  }
  return out;
}

export function workflowSuggestRegistrar(d: WorkflowSuggestDeps): HandlerRegistrar {
  const { jev, preview, onError = () => {} } = d;
  return (r) => {
    const { services } = r;
    const projects = createProjectStore(services.db);
    const stop = registerWorkflowSuggestHandler(r, {
      now: services.now, provider: jev.provider, hasKey: () => jev.hasKey(), settings: () => jev.settings(),
      project(id) {
        const s = projects.getActive(id)?.meta.settings;
        return s ? { decisions: s.decisions, suggest: s.suggestWorkflow === true } : null;
      },
      workflows: (projectId) => withSharedReads(async () => {
        const team = (await preview.project?.({ projectId, workspace: false }))?.teamRestrictions ?? null;
        const denied = team === null || team.decisions === 'deny';
        return { denied, items: denied ? [] : await askableWorkflows(d, projectId) };
      }),
      assertWritable: () => services.events.assertWritable(),
      record: (rec) => services.events.transact((emit) => writeSessionlessDecision(services, emit, rec)),
      // Repo mất, chưa có commit cấu hình: người dùng đã thấy lý do ở Xem trước, không phải lỗi của engine.
      onError: (e) => void (e instanceof ApiFailure || onError(e)),
    });
    d.onClose?.(stop);
  };
}
