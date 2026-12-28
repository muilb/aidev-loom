// Bản nháp của thẻ "Cấu hình memory" (F12 R3b, R25; T-12-56): mỗi khoá một bản nháp, một nút "Lưu" gửi chung các khoá đã sửa
// bằng merge-patch `project.update({settings: {memory: {<khoá>: giá trị}}})`. Bỏ ghi đè gửi ngay `null`, không chờ "Lưu".
import { MemoryLevelSchema, type MemoryConfigOutput, type ProjectMemorySettings } from '@aidev/contracts';
import { useState } from 'react';
import { toApiError } from '../../engine/transport.ts';
import { useDraft, useDraftStore, type Draft } from '../../shell/drafts.ts';
import { useProjectCommand } from './hooks.ts';
import { memoryFieldError, parseHoldout, type MemoryKey } from './memory-config-model.ts';

export function useMemoryForm(projectId: string, cfg: MemoryConfigOutput) {
  const e = cfg.effective;
  const prefix = `projects/${projectId}/memory`;
  const store = useDraftStore();
  const update = useProjectCommand('project.update');
  const [tried, setTried] = useState(false);
  const enabled = useDraft(`${prefix}/enabled`, e.enabled ? 'on' : 'off');
  const level = useDraft<string>(`${prefix}/level`, e.level);
  const retrieval = useDraft(`${prefix}/retrieval`, e.retrieval);
  const consolidate = useDraft<string>(`${prefix}/consolidate`, e.consolidate);
  const holdout = useDraft(`${prefix}/holdout`, String(e.holdout));
  const all = [enabled, level, retrieval, consolidate, holdout] as Draft<unknown>[];
  const changes = all.filter((d) => d.dirty).length;
  const percent = parseHoldout(holdout.value);
  const holdoutBad = holdout.dirty && percent === null;
  const error = update.isError ? toApiError(update.error) : null;
  const send = (memory: ProjectMemorySettings | { [K in MemoryKey]?: null } | null) => update.mutateAsync({ projectId, settings: { memory } });
  // Sửa tiếp thì kết quả lần lưu trước không còn đúng.
  const clearResult = () => {
    if (!update.isPending) update.reset();
  };
  /** Bản nháp dùng cho ô nhập: sửa thì bỏ kết quả lần lưu trước. */
  const editing = <T>(d: Draft<T>): Draft<T> => ({
    ...d,
    set(next) {
      d.set(next);
      clearResult();
    },
  });
  // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
  const save = () => {
    setTried(true);
    if (changes === 0 || holdoutBad) return;
    const patch: ProjectMemorySettings = {
      ...(enabled.dirty ? { enabled: enabled.value === 'on' } : {}),
      ...(level.dirty ? { level: MemoryLevelSchema.parse(level.value) } : {}),
      ...(retrieval.dirty ? { retrieval: retrieval.value } : {}),
      ...(consolidate.dirty ? { consolidate: consolidate.value } : {}),
      ...(holdout.dirty && percent !== null ? { holdout: percent } : {}),
    };
    send(patch).then(() => all.forEach((d) => d.saved(d.value)), () => undefined);
  };
  return {
    fields: { enabled: editing(enabled), level: editing(level), retrieval: editing(retrieval), consolidate: editing(consolidate), holdout: editing(holdout) },
    changes,
    percent,
    showHoldoutBad: tried && holdoutBad,
    pending: update.isPending,
    saved: update.isSuccess && changes === 0,
    error,
    /** Engine chê đúng khoá này. */
    invalid: (key: MemoryKey) => memoryFieldError(error, key),
    save,
    undo() {
      all.forEach((d) => d.reset());
      setTried(false);
      clearResult();
    },
    /** Bỏ ghi đè một khoá, hoặc mọi khoá khi `null`; bản nháp của phần đó mất theo. */
    resetKey: (key: MemoryKey | null) => void send(key === null ? null : { [key]: null }).then(() => store.clear(key === null ? prefix : `${prefix}/${key}`), () => undefined),
  };
}

export type MemoryForm = ReturnType<typeof useMemoryForm>;
