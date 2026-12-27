// Engine chạy lại sau khi bị ngắt (F16 R29, 02 §11 "Mất kết nối engine"): đọc lại mọi dữ liệu đang hiện, như CrossWindowSync.
// Session `running` của engine cũ thành `failed: interrupted` sau `recover()`; push trong lúc mất kết nối đã mất. Topic không
// cần đăng ký lại (main làm thay). Hội thoại không ở cache truy vấn: `useTranscript` tự đọc lại (`useEngineRecovered`).
import { useQueryClient } from '@tanstack/react-query';
import { useEngineRecovered } from '../engine/connection.tsx';

export function EngineRecovery(): null {
  const qc = useQueryClient();
  useEngineRecovered(() => void qc.invalidateQueries());
  return null;
}
