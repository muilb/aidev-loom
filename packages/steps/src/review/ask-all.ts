// Hỏi mọi reviewer của bước (F07 R5): lần lượt, hoặc cùng lúc khi `parallel: true` (T-07-21). Câu trả lời luôn theo thứ tự khai báo.
import type { AgentTurnRequest, StepContext } from '@aidev/kernel';

/** Hỏi một reviewer; `status` có ở kết quả = reviewer không xong, cả bước lấy đó làm kết quả. */
export type Ask<C, A extends object, F extends { status: string }> = (ctx: C, req: AgentTurnRequest) => Promise<A | F>;

const isFailed = <A extends object, F extends { status: string }>(r: A | F): r is F => 'status' in r;

async function oneByOne<C, A extends object, F extends { status: string }>(ctx: C, reqs: readonly AgentTurnRequest[], ask: Ask<C, A, F>): Promise<A[] | F> {
  const out: A[] = [];
  for (const req of reqs) {
    const r = await ask(ctx, req);
    if (isFailed(r)) return r;
    out.push(r);
  }
  return out;
}

/** Reviewer đầu tiên không xong thì dừng các reviewer còn lại (kể cả đang chờ thử lại), chờ tất cả dừng hẳn rồi mới trả lỗi của nó. */
async function together<C extends Pick<StepContext, 'signal'>, A extends object, F extends { status: string }>(ctx: C, reqs: readonly AgentTurnRequest[], ask: Ask<C, A, F>): Promise<A[] | F> {
  const stop = new AbortController();
  const signal = AbortSignal.any([ctx.signal, stop.signal]);
  const ended: ({ failed: F } | { thrown: unknown })[] = [];
  const end = (why: { failed: F } | { thrown: unknown }): void => {
    ended.push(why);
    stop.abort('reviewer_failed');
  };
  const out: A[] = [];
  await Promise.all(reqs.map(async (req, i) => {
    try {
      const r = await ask({ ...ctx, signal }, { ...req, signal });
      if (isFailed(r)) end({ failed: r });
      else out[i] = r;
    } catch (err) {
      end({ thrown: err });
    }
  }));
  const [first] = ended;
  if (!first) return out;
  if ('thrown' in first) throw first.thrown;
  return first.failed;
}

export function askAll<C extends Pick<StepContext, 'signal'>, A extends object, F extends { status: string }>(
  ctx: C, reqs: readonly AgentTurnRequest[], parallel: boolean, ask: Ask<C, A, F>,
): Promise<A[] | F> {
  return parallel ? together(ctx, reqs, ask) : oneByOne(ctx, reqs, ask);
}
