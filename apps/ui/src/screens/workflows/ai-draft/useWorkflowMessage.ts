// Ghép tin "Soạn workflow" của chat có project (F04 R12; T-05-45): vai trò, check, luật của project, workflow đang có và trần ngân sách
// lấy từ engine lúc bấm.
import { ApiFailure, apiError, attachDivider, MAX_REQUEST_CHARS, redactSecrets, roleLabelText, WORKFLOW_DRAFT_LIMITS, workflowMessage } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { CHAT_WORKFLOW_ID } from '../../../dialogs/new-session/model.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { fileNames } from '../../sessions/chat/process.ts';
import type { DraftComposer } from '../../board/drafts/useDraftMessage.ts';

/**
 * Chỗ cho câu người dùng gõ khi phần kèm dài hết mức. Tính theo mức này thì mở chat không phải đọc trước cấu hình của project, và gửi không bao
 * giờ quá trần. 5 = hai dòng trống trước dòng ngăn, một xuống dòng sau nó, và hai ký tự app có thể thêm lúc che khoá.
 */
const { attachment } = WORKFLOW_DRAFT_LIMITS;
const ROOM = MAX_REQUEST_CHARS - attachment - attachDivider('workflow-draft', MAX_REQUEST_CHARS, attachment).length - 5;

export interface WorkflowComposer extends DraftComposer {
  /** `sources`: file của repo làm quy trình có sẵn (F05 R13, R14). */
  build(text: string, sources?: readonly string[]): Promise<string>;
}

export function useWorkflowMessage(projectId: string): WorkflowComposer {
  const engine = useEngine();
  const qc = useQueryClient();
  const { i18n } = useTranslation();
  return {
    left: (text) => ROOM - redactSecrets(text.trim()).length,
    /** Thiếu danh sách nào thì agent sẽ đoán tên, nên đọc không được là không gửi. */
    async build(text, paths = []) {
      const fresh = { staleTime: 0 };
      const [settings, workflows, roles, checks, config, schemas, outline] = await Promise.all([
        qc.fetchQuery({ ...engineQuery(engine, 'settings.get', {}), ...fresh }),
        qc.fetchQuery({ ...engineQuery(engine, 'workflow.list', { projectId }), ...fresh }),
        qc.fetchQuery({ ...engineQuery(engine, 'roles.list', { projectId }), ...fresh }),
        qc.fetchQuery({ ...engineQuery(engine, 'project.checks', { projectId }), ...fresh }),
        qc.fetchQuery({ ...engineQuery(engine, 'project.config', { projectId }), ...fresh }),
        qc.fetchQuery(engineQuery(engine, 'workflow.schema', {})),
        paths.length === 0 ? null : qc.fetchQuery({ ...engineQuery(engine, 'workflow.repoOutline', { projectId, paths: [...paths] }), ...fresh }),
      ]);
      // Gửi thiếu file mà không nói thì AI soạn theo nội dung tự đoán.
      if (outline && outline.missing.length > 0) throw new ApiFailure(apiError('conflict', 'File được nhắc tới không còn ở commit cấu hình', { reason: 'kit_changed', details: { files: fileNames(outline.missing) } }));
      const { requires, restrict } = config.teamConstraints;
      // Vai trò của project đứng sau, nên thay vai trò cấp app cùng `id`.
      const byId = new Map(roles.items.map((r) => [r.id, { id: r.id, base: r.base, label: r.label === null ? undefined : roleLabelText(r.label, i18n.language) }]));
      const message = workflowMessage({
        text,
        roles: [...byId.values()],
        checks: checks.problem === 'missing' ? null : checks.checks.map((c) => c.name),
        project: { providers: restrict.providers, requires: requires?.range },
        workflows: workflows.items.filter((w) => w.id !== CHAT_WORKFLOW_ID),
        budget: settings.budget.session,
        schemas,
        sources: outline?.files ?? [],
      });
      // Danh sách file không bị cắt bớt cho vừa (F05 R14).
      if (paths.length > 0 && message.left < 0) throw new ApiFailure(apiError('invalid_input', 'Quá nhiều file cho một tin', { reason: 'kit_too_long' }));
      return message.text;
    },
  };
}
