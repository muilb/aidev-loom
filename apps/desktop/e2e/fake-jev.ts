// Máy chủ Jev giả trên loopback cho E2E bản đóng gói (T-12-42, T-03-24): adapter Jev thật của engine gửi request tới đây khi
// app chạy với `AIDEV_E2E_JEV_URL` (engine-host `e2e-deps.ts`). Test quyết định câu trả lời qua `answer`.
// File này không khớp `*.e2e.ts` nên Playwright không chạy nó như test.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type JevQuestion = { type: string; instructions: string; criteria: Record<string, string> | string[] };
export type JevSeen = { method: string; path: string; authOk: boolean };

export interface FakeJevOptions {
  /** Khoá đúng; sai / thiếu khoá → 401. */
  key: string;
  /** Câu trả lời theo dạng wire của Jev cho một câu hỏi và state đi kèm. */
  answer(q: JevQuestion, state: unknown): unknown;
}

/** `seen` ghi method, path và khoá có đúng không (không ghi khoá, state hay câu trả lời). */
export async function fakeJev({ key, answer }: FakeJevOptions): Promise<{ origin: string; seen: JevSeen[]; close(): void }> {
  const seen: JevSeen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const authOk = req.headers.authorization === `Bearer ${key}`;
      const url = new URL(req.url ?? '/', 'http://x');
      seen.push({ method: req.method ?? '', path: url.pathname, authOk });
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (!authOk) return send(401, { detail: 'Invalid API key' });
      if (req.method === 'GET' && url.pathname === '/v1/models') return send(200, { data: [{ id: 'jev-latest' }] });
      if (req.method === 'POST' && url.pathname === '/v1/systemone') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string; state: unknown; questions: Record<string, JevQuestion> };
        const answers = Object.fromEntries(Object.entries(body.questions).map(([k, q]) => [k, answer(q, body.state)]));
        return send(200, { model: body.model, answers, usage: { input_tokens: 21, output_tokens: 3 } });
      }
      send(404, { detail: 'not found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() };
}
