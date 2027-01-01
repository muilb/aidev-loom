// `project.writeChecksDraft` (F08 R16; T-08-30): lưu bản nháp vào thư mục repo khi người dùng bấm lưu. Không ghi đè, không commit, không stage.
import { ApiFailure, type ApiOutput, apiError, CHECKS_DRAFT_PATH, type ChecksSaveConflict } from '@aidev/contracts';
import { readDraft } from './draft.ts';

/** Đúng một file, `.aidev/checks.yaml` ở gốc `repo`; `engine-host` nối. Lỗi khác (không có quyền, hết chỗ) → ném, không để lại file nào. */
export interface ChecksFilePort {
  /** File checks đang có trong thư mục repo, đuôi `.yaml` hay `.yml`, kể cả chưa commit; không có → null. */
  existing(repo: string): string | null;
  /** `exists`: đã có file checks, đuôi nào cũng vậy, nên không ghi. `unsafe_dir`: `.aidev` không phải thư mục thường (symlink, junction, file). */
  create(repo: string, text: string): 'created' | 'exists' | 'unsafe_dir';
}

const conflict = (reason: ChecksSaveConflict, message: string) => new ApiFailure(apiError('conflict', message, { reason }));

export function writeChecksDraft(port: ChecksFilePort, repo: string, { yaml, draftHash }: { yaml: string; draftHash: string }): ApiOutput<'project.writeChecksDraft'> {
  const draft = readDraft(yaml);
  if (draft.draftHash !== draftHash) throw conflict('draft_changed', 'Bản nháp đã đổi so với bản đang hiện');
  if (!draft.file) throw new ApiFailure(apiError('invalid_input', 'Bản nháp có lỗi hoặc chưa có check nào', { reason: 'draft_invalid' }));
  const result = port.create(repo, yaml);
  if (result === 'exists') {
    const file = port.existing(repo) ?? CHECKS_DRAFT_PATH;
    throw new ApiFailure(apiError('conflict', `Thư mục repo đã có ${file}`, { reason: 'checks_exists' satisfies ChecksSaveConflict, details: { file } }));
  }
  if (result === 'unsafe_dir') throw conflict('checks_dir_linked', 'Thư mục .aidev là liên kết hoặc không phải thư mục nên không ghi vào đó');
  return { path: CHECKS_DRAFT_PATH };
}
