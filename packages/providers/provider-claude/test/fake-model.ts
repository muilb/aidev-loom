// Model giả ở 127.0.0.1 cho test chạy Claude Code thật (bản ghim): ghi lại thân request, trả lời theo kịch bản. Không gọi mạng ngoài.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };
interface Message { role: string; content: string | { type: string; text?: string }[] }
export interface Request { system?: unknown; messages: Message[] }

export interface FakeModel {
  url: string;
  requests: Request[];
  /** Trả lời cho các request kế tiếp; hết thì trả `ok`. */
  replies: Block[][];
  close(): Promise<void>;
}

const sse = (o: { type: string }): string => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;

function stream(blocks: readonly Block[]): string {
  const usage = { input_tokens: 10, output_tokens: 1 };
  const body = blocks.flatMap((b, index) => [
    { type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } },
    { type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } },
    { type: 'content_block_stop', index },
  ]);
  return [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage } },
    ...body,
    { type: 'message_delta', delta: { stop_reason: blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ].map(sse).join('');
}

export async function fakeModel(): Promise<FakeModel> {
  const requests: Request[] = [];
  const replies: Block[][] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
    req.on('end', () => {
      if (!/\/v1\/messages(\?|$)/.test(req.url ?? '')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"input_tokens":10}');
        return;
      }
      requests.push(JSON.parse(raw) as Request);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(stream(replies.shift() ?? [{ type: 'text', text: 'ok' }]));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, replies,
    close: () => new Promise((r) => (server.close(() => r()), server.closeAllConnections())),
  };
}
