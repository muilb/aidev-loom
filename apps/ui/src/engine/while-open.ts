// Dữ liệu chỉ được báo đổi khi màn đang mở (event theo topic mà màn tự đăng ký): đóng màn rồi thì bản đã nhớ có thể cũ mà không ai
// biết, trong khi mặc định của app là không tự đọc lại (`query-client.ts`). Quên đọc lại thì màn phiên thiếu thẻ Duyệt (T-03-39).

/**
 * Phần đọc của một truy vấn loại đó: `useQuery({ queryKey, ...whileOpen(() => engine.call(…)) })`.
 * - Mở màn, hay đổi sang khoá khác, thì đọc lại; bản đã nhớ vẫn hiện trong lúc đọc.
 * - Rời màn khi chưa đọc xong thì bỏ lần đọc đó, để quay lại ngay không nhận trạng thái trước lúc rời.
 */
export function whileOpen<T>(read: () => Promise<T>) {
  return { staleTime: 0, queryFn: ({ signal }: { signal: AbortSignal }): Promise<T> => droppable(signal, read()) };
}

/** Như `whileOpen`, cho `useInfiniteQuery`; `cursor` là `null` ở trang đầu. */
export function whileOpenPages<T>(read: (cursor: string | null) => Promise<T>) {
  return { staleTime: 0, queryFn: ({ signal, pageParam }: { signal: AbortSignal; pageParam: string | null }): Promise<T> => droppable(signal, read(pageParam)) };
}

/** TanStack Query chỉ bỏ lần đọc dở của truy vấn đã lấy `signal`. Engine không có lệnh huỷ, nên không truyền tiếp. */
const droppable = <T>(_signal: AbortSignal, reading: Promise<T>): Promise<T> => reading;
