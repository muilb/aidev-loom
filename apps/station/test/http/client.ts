// Gọi trạm như app sẽ gọi: HTTPS, ghim chứng chỉ, kèm phiên bản kết nối.
import { request } from 'node:https';
import { STATION_PROTOCOL, STATION_PROTOCOL_HEADER, StationErrorSchema } from '@aidev/contracts';
import type { StationCert } from '../../src/cert/index.ts';

export const VERSION = { [STATION_PROTOCOL_HEADER]: String(STATION_PROTOCOL) };

export interface CallOptions {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  pinned: Pick<StationCert, 'certPem'>;
}
/** Gọi trạm, chỉ tin đúng chứng chỉ đã ghim; không so tên máy. */
export function callStation(port: number, { path, method = 'GET', headers = VERSION, body, pinned }: CallOptions): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers, ca: pinned.certPem, agent: false, checkServerIdentity: () => undefined }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (part: string) => (text += part)).on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
    });
    req.on('error', reject).end(body);
  });
}
export const errorCode = (json: unknown): string => StationErrorSchema.parse((json as { error: unknown }).error).code;
