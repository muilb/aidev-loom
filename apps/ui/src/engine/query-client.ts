// TanStack Query (01 §8): cache dữ liệu đọc từ engine; làm mới theo event push (subscribe), không poll (F16 R8).
import { QueryClient } from '@tanstack/react-query';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Engine chạy trên máy này: mất mạng vẫn đọc và ghi được. Mặc định của thư viện là tạm dừng mọi lời gọi khi máy báo mất mạng, rồi tự chạy lại lúc có mạng.
        networkMode: 'always',
        // Dữ liệu chỉ cũ khi engine báo (invalidate theo event) → không tự refetch.
        // Chỉ đúng với nơi nghe event suốt đời cửa sổ. Màn tự nghe lúc mở thì phải đọc qua `whileOpen` (`while-open.ts`).
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // Engine cục bộ: lỗi là lỗi thật (02 §13), thử lại không giúp gì.
        retry: false,
      },
      mutations: { networkMode: 'always', retry: false },
    },
  });
}
