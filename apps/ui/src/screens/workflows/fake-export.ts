// `workflow.export` ở engine giả (F05 AC-05-07; T-05-30), cùng thứ tự và mã lỗi với `workflow-library/src/store.ts`: chỉ tạo file mới, có
// một file trùng tên thì không tạo file nào.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput } from '@aidev/contracts';
import { fileKey } from './editor/yaml-text.ts';
import { gapsOf } from './fake-mine.ts';

const isLocal = (dir: string) => /^(?:[a-z]:[\\/]|\/(?!\/))/i.test(dir);

export function createFakeExport(read: (input: ApiParsedInput<'workflow.source'>) => ApiOutput<'workflow.source'>) {
  /** Thư mục → file đã có. */
  const folders = new Map<string, Set<string>>();
  return {
    folders,
    export({ targetDir, ...one }: ApiParsedInput<'workflow.export'>): ApiOutput<'workflow.export'> {
      const { yaml, prompts } = read(one);
      gapsOf(yaml, prompts, 'Có file prompt không đọc được, chưa xuất');
      if (!isLocal(targetDir)) throw new ApiFailure(apiError('unsupported', 'fake: không ghi được vào thư mục đã chọn'));
      const files = [...prompts.map((p) => p.path), `${one.id}.yaml`];
      const have = folders.get(targetDir) ?? new Set<string>();
      const clash = [`${one.id}.yml`, ...files].find((f) => have.has(fileKey(f)));
      if (clash !== undefined) throw new ApiFailure(apiError('conflict', `Thư mục đã có file ${clash}`, { reason: 'export_file_exists', details: { file: clash } }));
      folders.set(targetDir, new Set([...have, ...files.map(fileKey)]));
      return { files };
    },
  };
}
