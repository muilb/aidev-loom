// Điều kiện để bắt đầu session từ một PR (F10 R18–R20; ADR-036; T-10-58). Engine tự đọc lại PR và tự soạn file chữ: cửa sổ chỉ gửi mã băm
// của bản đã xem và mã các mục bỏ chọn. Khác bản đã xem, hoặc workflow không thuộc loại chỉ đọc, thì không tạo gì.
import { ApiFailure, type ApiErrorCode, apiError, type Id, prFilesComplete, prSourceFileName, prSourceText } from '@aidev/contracts';
import { type PrSourcePort, prWorkflowRule } from '@aidev/kernel';
import type { PrSources } from './source.ts';

/** Giữ file chữ của PR như một bản nháp đính kèm (F18 R8, R18). */
export interface PrFilePort {
  /** Trả mã bản nháp và đúng chữ đang giữ, sau khi đường đính kèm đã kiểm và che. Lỗi thì không để lại bản nháp nào. */
  keep(name: string, text: string): { id: Id; kept: string };
  drop(id: Id): void;
}

/** Branch base đang đặt ở project; null = không có. */
export type PrBaseBranch = (projectId: Id) => string | null;

const refuse = (code: ApiErrorCode, message: string, reason: string): never => {
  throw new ApiFailure(apiError(code, message, { reason }));
};

/**
 * Cổng `prSource` của lõi, ba bước trên cùng một bản đã đọc (không đọc GitHub lần hai). `open` chạy trước khi biết workflow, vì commit
 * cấu hình được chốt theo PR: đọc lại PR và so với bản đã xem. `check` chạy ngay khi lõi chốt workflow: luật R20. `keep` chạy sau cùng.
 */
export function createPrStart({ sources, file, baseBranch }: { sources: Pick<PrSources, 'view'>; file: PrFilePort; baseBranch: PrBaseBranch }): PrSourcePort {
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
        target: { prUrl, number, headSha, targetBranch, fork, ...(fromPr.cardId !== undefined && { cardId: fromPr.cardId }) },
        check(workflow) {
          // Luật của lõi, cùng hàm mà danh sách workflow hỏi: màn hình không khoá khác với engine.
          const { block, checks } = prWorkflowRule(workflow);
          if (block) refuse('validation_failed', 'Workflow này không dùng được với session bắt đầu từ PR', `pr_workflow_${block}`);
          // Bước `check` chạy code của PR trên máy người dùng: phải được đồng ý, và không cho PR từ bản fork.
          if (!checks) return;
          if (source.fork) refuse('validation_failed', 'PR từ bản fork không chạy được bước check', 'pr_fork_checks');
          // File PR đổi được liệt kê theo branch mà PR nhắm tới; khác branch base của project thì danh sách đó chưa đủ để đồng ý.
          if (source.targetBranch !== baseBranch(projectId)) refuse('validation_failed', 'PR nhắm vào branch khác branch base của project', 'pr_other_base_checks');
          // Chưa thấy hết file PR đổi thì chưa ai đồng ý được cho đúng (R8b, T-10-70).
          if (!prFilesComplete(source)) refuse('validation_failed', 'Chưa đọc đủ danh sách file của PR', 'pr_files_incomplete');
          if (fromPr.allowChecks !== true) refuse('validation_failed', 'Chưa đồng ý chạy bước check trên code của PR', 'pr_checks_not_allowed');
        },
        keep() {
          const { text, tooLong } = prSourceText(source, new Set(fromPr.excluded));
          if (tooLong) refuse('validation_failed', 'Nội dung từ PR vượt giới hạn', 'pr_source_too_long');
          const { id, kept } = file.keep(prSourceFileName(number), text);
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
