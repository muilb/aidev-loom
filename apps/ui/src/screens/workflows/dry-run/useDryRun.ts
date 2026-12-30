// Một lần chạy thử (F05 R7; T-05-32): gọi `workflow.dryRun`, bỏ câu trả lời về muộn, và nhớ kết quả đang hiện là của kịch bản nào.
import type { DryRunOutput, DryRunScenario } from '@aidev/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import type { WorkflowText } from '../editor/yaml-text.ts';
import { remaining, type FieldErrors } from './model.ts';

interface Sent {
  textKey: string;
  /** Chữ và kịch bản. */
  key: string;
  scenario: DryRunScenario;
}

export interface DryRunState {
  running: boolean;
  /** Đã sửa trong lúc chờ nên lần chạy đó không dùng được nữa. */
  dropped: boolean;
  output: DryRunOutput | null;
  /** `output` là của chữ hay kịch bản trước khi sửa. */
  old: boolean;
  /** Lỗi của lần chạy vừa rồi, khi chưa sửa gì từ đó. */
  error: unknown;
  fieldErrors: FieldErrors;
  start(): void;
}

const NONE: FieldErrors = new Map();

/** `onFieldErrors` nhận lỗi theo ô ngay khi engine trả về. */
export function useDryRun(text: WorkflowText, scenario: DryRunScenario, onFieldErrors: (errors: FieldErrors) => void): DryRunState {
  const engine = useEngine();
  const { yaml, prompts } = text;
  const textKey = useMemo(() => JSON.stringify([yaml, prompts]), [yaml, prompts]);
  const key = JSON.stringify([textKey, scenario]);
  const [run, setRun] = useState<{ sent: Sent; waiting: boolean } | null>(null);
  const [done, setDone] = useState<{ sent: Sent; output: DryRunOutput } | null>(null);
  const [failed, setFailed] = useState<{ sent: Sent; error: unknown; fields: FieldErrors } | null>(null);
  const seq = useRef(0);
  const latest = useRef(key);
  useEffect(() => void (latest.current = key), [key]);
  const running = run !== null && run.waiting && run.sent.key === key;

  function start(): void {
    if (running) return;
    const mine = ++seq.current;
    const sent = { textKey, key, scenario };
    setRun({ sent, waiting: true });
    setFailed(null);
    const settle = (apply: () => void) => {
      if (seq.current !== mine) return;
      const late = latest.current !== key;
      setRun(late ? { sent, waiting: false } : null);
      if (!late) apply();
    };
    engine.call('workflow.dryRun', { yaml, prompts: [...prompts], scenario }).then(
      (output) => settle(() => setDone({ sent, output })),
      (error: unknown) =>
        settle(() => {
          const fields = new Map(Object.entries(toApiError(error).fieldErrors ?? {}));
          setDone(null);
          setFailed({ sent, error, fields });
          onFieldErrors(fields);
        }),
    );
  }

  return {
    running, start,
    dropped: run !== null && !running,
    output: done?.output ?? null,
    old: done !== null && done.sent.key !== key,
    error: failed !== null && failed.sent.key === key ? failed.error : null,
    fieldErrors: failed !== null && failed.sent.textKey === textKey ? remaining(failed.fields, failed.sent.scenario, scenario) : NONE,
  };
}
