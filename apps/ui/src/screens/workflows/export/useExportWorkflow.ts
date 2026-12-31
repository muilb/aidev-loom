// Xuất YAML (F05 AC-05-07; T-05-30): chọn thư mục rồi gọi `workflow.export`, engine đọc bản đã lưu và tạo file. Bấm huỷ ở hộp chọn thư
// mục thì không có gì xảy ra.
import type { WorkflowSource } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

export interface ExportTarget {
  id: string;
  source: WorkflowSource;
  projectId: string | null;
  /** Đang sửa dở: file xuất ra là bản đã lưu, phải nói rõ. */
  editing: boolean;
}

export interface ExportState {
  editing: boolean;
  pending: boolean;
  /** Không có hộp chọn thư mục của máy (chạy trong trình duyệt): đang hiện ô nhập đường dẫn. */
  typing: boolean;
  error: unknown;
  done: { dir: string; files: readonly string[]; editing: boolean } | null;
  start(): void;
  /** Đường dẫn gõ tay. */
  submit(dir: string): void;
}

export function useExportWorkflow({ id, source, projectId, editing }: ExportTarget): ExportState {
  const engine = useEngine();
  const [typing, setTyping] = useState(false);
  const mutation = useMutation({
    mutationFn: async (pick: () => Promise<string | null>) => {
      const dir = await pick();
      if (!dir) return null;
      const { files } = await engine.call('workflow.export', { id, source, targetDir: dir, ...(source === 'project' && projectId !== null ? { projectId } : {}) });
      return { dir, files, editing };
    },
  });
  const run = (pick: () => Promise<string | null>) => {
    if (!mutation.isPending) mutation.mutate(pick);
  };
  return {
    editing, typing,
    pending: mutation.isPending,
    error: mutation.isError ? mutation.error : null,
    done: mutation.data ?? null,
    start() {
      const dialog = window.aidev?.dialog;
      if (dialog) run(() => dialog.pickFolder());
      else setTyping(true);
    },
    submit(dir) {
      if (dir.trim() !== '') run(() => Promise.resolve(dir.trim()));
    },
  };
}
