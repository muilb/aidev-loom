// TanStack Query (01 §8): cache dữ liệu đọc từ engine; làm mới theo event push (subscribe), không poll (F16 R8).
import { QueryClient } from '@tanstack/react-query';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Dữ liệu chỉ cũ khi engine báo (invalidate theo event) → không tự refetch.
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // Engine cục bộ: lỗi là lỗi thật (02 §13), thử lại không giúp gì.
        retry: false,
      },
      mutations: { retry: false },
    },
  });
}
