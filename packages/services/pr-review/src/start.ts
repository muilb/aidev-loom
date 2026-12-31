// Điều kiện để bắt đầu session từ một PR (F10 R18–R20; ADR-036; T-10-58). Engine tự đọc lại PR và tự soạn file chữ: cửa sổ chỉ gửi mã băm
// của bản đã xem và mã các mục bỏ chọn. Khác bản đã xem, hoặc workflow không thuộc loại chỉ đọc, thì không tạo gì.
import { ApiFailure, type ApiErrorCode, apiError, type Id, isAgentStep, prSourceText, requestMode, type Workflow } from '@aidev/contracts';
import { type PrSourcePort, usesWorktree } from '@aidev/kernel';
import type { PrSources } from './source.ts';

/** Vì sao một workflow không chọn được cho session bắt đầu từ PR (R20). Đọc từ khai báo bước, không theo tên workflow. */
export const PR_WORKFLOW_BLOCKS = ['writes_files', 'git_commit', 'git_pr', 'fanout', 'loop_input', 'no_worktree', 'no_request'] as const;
export type PrWorkflowBlock = (typeof PR_WORKFLOW_BLOCKS)[number];
type Rules = Pick<Workflow, 'steps' | 'workspace' | 'input'>;

const STEP_BLOCKS: ReadonlyMap<string, PrWorkflowBlock> = new Map([['git.commit', 'git_commit'], ['git.pr', 'git_pr'], ['fanout', 'fanout']]);

/** `null` = chọn được: chạy trong worktree, có nhận yêu cầu, không bước nào ghi file, commit, tạo PR, `fanout` hay `loop: input`. */
export function prWorkflowBlock(w: Rules): PrWorkflowBlock | null {
  for (const s of w.steps) {
    if (isAgentStep(s) && s.with.profile === 'workspace-write') return 'writes_files';
    const block = STEP_BLOCKS.get(s.uses) ?? (s.loop === 'input' ? 'loop_input' : undefined);
    if (block) return block;
  }
  if (!usesWorktree(w)) return 'no_worktree';
  return requestMode(w) === 'none' ? 'no_request' : null;
}

/** Workflow có bước `check` sẽ chạy code của PR trên máy người dùng: phải được đồng ý, và không cho PR từ bản fork. */
export const prRunsChecks = (w: Pick<Workflow, 'steps'>): boolean => w.steps.some((s) => s.uses === 'check');

/** Giữ file chữ của PR như một bản nháp đính kèm (F18 R8, R18). */
export interface PrFilePort {
  /** Trả mã bản nháp và đúng chữ đang giữ, sau khi đường đính kèm đã kiểm và che. Lỗi thì không để lại bản nháp nào. */
  keep(name: string, text: string): { id: Id; kept: string };
  drop(id: Id): void;
}

const refuse = (code: ApiErrorCode, message: string, reason: string): never => {
  throw new ApiFailure(apiError(code, message, { reason }));
};

export const prFileName = (number: number): string => `pull-request-${number}.txt`;

/**
 * Cổng `prSource` của lõi, ba bước trên cùng một bản đã đọc (không đọc GitHub lần hai). `open` chạy trước khi biết workflow, vì commit
 * cấu hình được chốt theo PR: đọc lại PR và so với bản đã xem. `check` chạy ngay khi lõi chốt workflow: luật R20. `keep` chạy sau cùng.
 */
export function createPrStart({ sources, file }: { sources: Pick<PrSources, 'view'>; file: PrFilePort }): PrSourcePort {
  return {
    async open({ projectId, fromPr }) {
      const view = await sources.view({ projectId, prUrl: fromPr.prUrl, cardId: fromPr.cardId });
      if (!view.ok) return refuse('validation_failed', 'Không đọc được PR', `pr_${view.error}`);
      // Khác bản đã xem thì không tạo gì (R18, R19).
      if (view.source.headSha !== fromPr.headSha) refuse('conflict', 'PR đã có commit mới', 'pr_head_moved');
      if (view.contentHash !== fromPr.contentHash) refuse('conflict', 'Nội dung PR đã đổi', 'pr_content_changed');
      const { source } = view;
      const { prUrl, number, headSha, targetBranch, fork } = source;
      return {
        target: { prUrl, number, headSha, targetBranch, fork },
        check(workflow) {
          const block = prWorkflowBlock(workflow);
          if (block) refuse('validation_failed', 'Workflow này không dùng được với session bắt đầu từ PR', `pr_workflow_${block}`);
          if (!prRunsChecks(workflow)) return;
          if (fromPr.allowChecks !== true) refuse('validation_failed', 'Chưa đồng ý chạy bước check trên code của PR', 'pr_checks_not_allowed');
          if (source.fork) refuse('validation_failed', 'PR từ bản fork không chạy được bước check', 'pr_fork_checks');
        },
        keep() {
          const { text, tooLong } = prSourceText(source, new Set(fromPr.excluded));
          if (tooLong) refuse('validation_failed', 'Nội dung từ PR vượt giới hạn', 'pr_source_too_long');
          const { id, kept } = file.keep(prFileName(number), text);
          if (kept !== text) {
            // Bản giữ lại khác bản người dùng đã xem (AC-10-49): không gửi. PR không đổi gì, nên không báo là PR đã đổi.
            file.drop(id);
            refuse('validation_failed', 'File của PR sau khi che khoá khác bản đã xem', 'pr_source_not_stable');
          }
          return id;
        },
      };
    },
  };
}
