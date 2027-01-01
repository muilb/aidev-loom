// Trạng thái hộp Nhập kit (F05 R14; T-05-53): kiểm thư mục, chọn dòng, chép. Chép gửi lại đúng `hash` của bản đang hiện.
import { kitOverLimit, type WorkflowKitImportOutput, type WorkflowKitItem } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { refreshWorkflows } from '../editor/queries.ts';
import { kitRows, toggled, type KitRow, type Pick } from './kit-rows.ts';

export const KIT_IMPORT_KEY = ['workflow.kitImport'] as const;
const NO_ITEMS: readonly WorkflowKitItem[] = [];

export interface KitImport {
  /** null = chưa kiểm xong. */
  rows: readonly KitRow[] | null;
  left: number;
  /** Số workflow sẽ không hiện ra nếu nhập các dòng đang chọn. */
  over: number;
  chosen: number;
  ready: boolean;
  importing: boolean;
  /** Lỗi của lần kiểm, hay của lần chép gần nhất. */
  error: unknown;
  done: WorkflowKitImportOutput | null;
  toggle(row: KitRow): void;
  /** Gõ `id` cho dòng chưa chọn thì chọn luôn dòng đó. */
  rename(row: KitRow, id: string): void;
  recheck(): void;
  submit(): void;
}

export function useKitImport(dir: string | null, projectId: string | null, taken: ReadonlySet<string>): KitImport {
  const engine = useEngine();
  const qc = useQueryClient();
  const [picks, setPicks] = useState<ReadonlyMap<string, Pick>>(new Map());
  const input = { dir: dir ?? '', ...(projectId === null ? {} : { projectId }) };
  const check = useQuery({ queryKey: ['workflow.kitCheck', input], queryFn: () => engine.call('workflow.kitCheck', input), enabled: dir !== null, staleTime: Infinity, gcTime: 0, retry: false });
  const copy = useMutation({
    mutationKey: KIT_IMPORT_KEY,
    mutationFn: async (v: { dir: string; hash: string; items: { path: string; id: string }[] }) => {
      const out = await engine.call('workflow.kitImport', v);
      // Chờ danh sách mới: dòng vừa nhập mở được ngay từ bảng kết quả.
      await refreshWorkflows(qc);
      return out;
    },
  });
  const data = check.isSuccess && !check.isFetching ? check.data : null;
  const rows = kitRows(data?.items ?? NO_ITEMS, picks, taken);
  const chosen = rows.filter((r) => r.on);
  const set = (row: KitRow, pick: Pick) => setPicks((now) => new Map(now).set(row.item.path, pick));
  const ready = data !== null && !copy.isPending && !copy.isError && chosen.length > 0 && chosen.every((r) => r.problem === null);
  return {
    rows: data === null ? null : rows,
    left: data?.left ?? 0,
    over: data === null ? 0 : kitOverLimit(data, chosen.length),
    chosen: chosen.length,
    ready,
    importing: copy.isPending,
    error: check.isError && !check.isFetching ? check.error : copy.isError ? copy.error : null,
    done: copy.data ?? null,
    toggle: (row) => set(row, toggled(row, rows, taken)),
    rename: (row, id) => set(row, { on: true, id }),
    recheck() {
      copy.reset();
      setPicks(new Map());
      void check.refetch();
    },
    submit() {
      if (ready && dir !== null) copy.mutate({ dir, hash: data.hash, items: chosen.map((r) => ({ path: r.item.path, id: r.id })) });
    },
  };
}
