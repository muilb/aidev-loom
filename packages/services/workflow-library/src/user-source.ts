// Nguồn workflow `user` (F05 R1, T-05-19) cho danh mục nhiều tầng. Thư mục được đọc lại mỗi lần hỏi; nội dung chưa đổi thì trả đúng
// object cũ, để danh mục không kiểm lại và không ghi log lại cùng một lỗi.
import type { WorkflowSkipped } from '@aidev/contracts';
import type { SourceFiles, UserWorkflowSource } from '@aidev/service-workflow-catalog';
import { parseWorkflowText } from './parse.ts';

/** Một file của thư mục: chữ gốc, hoặc lý do không lấy được chữ. */
export type UserWorkflowText = { file: string; text: string } | WorkflowSkipped;

/** Cổng do engine-host cài, đọc thư mục của người dùng; không ném. */
export interface UserWorkflowDir {
  read(): readonly UserWorkflowText[];
}

export function userWorkflowSource(dir: UserWorkflowDir): UserWorkflowSource {
  let last: { key: string; out: SourceFiles } | undefined;
  return {
    read() {
      const raw = dir.read();
      const key = JSON.stringify(raw);
      if (last?.key !== key) {
        const parsed = raw.map((f) => ('text' in f ? parseWorkflowText(f.file, f.text) : f));
        last = { key, out: { files: parsed.filter((p) => 'data' in p), skipped: parsed.filter((p) => 'reason' in p) } };
      }
      return Promise.resolve(last.out);
    },
  };
}
