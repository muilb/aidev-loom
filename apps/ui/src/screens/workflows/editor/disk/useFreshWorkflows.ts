// Đọc lại workflow của người dùng khi có thể đã bỏ sót tin đổi file (F05 R10, AC-05-13; T-05-31): lúc mở màn và lúc cửa sổ được chọn lại.
// Tin của engine ở `useWorkflowsTopic`; engine chạy lại thì `EngineRecovery` đọc lại mọi dữ liệu.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useScreenId, useShell } from '../../../../shell/context.tsx';
import { refreshWorkflows } from '../queries.ts';

/** Màn không mở vẫn gắn (F16 R4) nên phải theo màn đang mở, không theo lúc gắn. */
export function useFreshWorkflows(): void {
  const qc = useQueryClient();
  const shown = useShell().activeScreen === useScreenId();
  useEffect(() => {
    if (!shown) return;
    // Lần đọc đang chạy vừa bắt đầu cùng màn: không đọc hai lần.
    void refreshWorkflows(qc, { cancelRefetch: false });
    const run = () => void refreshWorkflows(qc);
    window.addEventListener('focus', run);
    return () => window.removeEventListener('focus', run);
  }, [qc, shown]);
}
