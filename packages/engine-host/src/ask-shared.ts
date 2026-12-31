// Nhiều chỗ hỏi cùng một câu gần như cùng lúc thì dùng chung lần tra (F17 R11). Không bao giờ trả kết quả của lần tra bắt đầu trước lúc
// hỏi: file vừa đổi thì ai hỏi sau đó cũng thấy bản mới.
export function askShared<A extends readonly unknown[], T>(look: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  /** Lần tra kế tiếp, chưa bắt đầu. */
  const next = new Map<string, Promise<T>>();

  function begin(key: string, args: A): Promise<T> {
    const answer = look(...args);
    const done = (): void => void (running.get(key) === answer && running.delete(key));
    running.set(key, answer);
    answer.then(done, done);
    return answer;
  }

  return (...args) => {
    const key = JSON.stringify(args);
    const waiting = next.get(key);
    if (waiting) return waiting;
    const now = running.get(key);
    if (!now) return begin(key, args);
    const start = (): Promise<T> => (next.delete(key), begin(key, args));
    const later = now.then(start, start);
    next.set(key, later);
    return later;
  };
}
