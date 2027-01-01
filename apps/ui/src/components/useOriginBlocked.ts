// Bị chặn vì `origin` khác địa chỉ project đã ghi nhận (F10 R5): đọc lại sức khoẻ project, để tab Tổng quan hiện ô xác nhận ngay, không cần bấm "Fetch lại".
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

export function useOriginBlocked(): () => void {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const k of ['projects.health', 'projects.list']) void qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);
}
