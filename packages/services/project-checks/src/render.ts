// Dựng chữ YAML của đề xuất (F08 R13). Người dùng xem và sửa chữ này, nên giữ gọn và đúng thứ tự khai báo.
import type { ChecksFile } from '@aidev/contracts';
import { stringify } from 'yaml';

/** Phần của `checks.yaml` mà đề xuất ghi ra; khoá rỗng thì bỏ. */
export interface ProposedFile {
  checks: Record<string, { run: string; setup?: string; timeout: number }>;
  shared_cache: Record<string, string>;
  cache_dirs: string[];
}

const SCHEMA: ChecksFile['schema'] = 'aidev/checks@1';

/** Bản mẫu khi chưa có check nào: ví dụ nằm trong chú thích, bỏ `# ` ở đầu các dòng là dùng được. */
const TEMPLATE = `schema: ${SCHEMA}
# checks:
#   unit:
#     run: npm test
#     timeout: 900
`;

export function renderChecks(file: ProposedFile): string {
  if (Object.keys(file.checks).length === 0) return TEMPLATE;
  return stringify(
    {
      schema: SCHEMA,
      checks: file.checks,
      ...(Object.keys(file.shared_cache).length > 0 ? { shared_cache: file.shared_cache } : {}),
      ...(file.cache_dirs.length > 0 ? { cache_dirs: file.cache_dirs } : {}),
    },
    // Không ngắt dòng lệnh dài; không gộp `setup` giống nhau thành anchor.
    { lineWidth: 0, aliasDuplicateObjects: false },
  );
}
