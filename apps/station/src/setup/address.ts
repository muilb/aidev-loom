// Trạm chỉ nghe trong mạng nội bộ hoặc mạng riêng ảo (F17 R35). Địa chỉ khác phải do người giữ trạm khai báo rõ.
import { BlockList, isIP } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';

const PRIVATE = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
// Dải mà các mạng riêng ảo như Tailscale dùng.
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addAddress('::1', 'ipv6');

/** Tên máy không tính: nó có thể trỏ sang địa chỉ khác bất cứ lúc nào. */
export function isPrivateAddress(host: string): boolean {
  const family = isIP(host);
  return family !== 0 && PRIVATE.check(host, family === 4 ? 'ipv4' : 'ipv6');
}

/** Địa chỉ mạng nội bộ của máy này, để `init` chọn sẵn. */
export function localAddresses(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  return Object.values(interfaces).flatMap((list) => list ?? []).filter((i) => !i.internal && i.family === 'IPv4' && isPrivateAddress(i.address)).map((i) => i.address);
}

export const stationUrl = (host: string, port: number): string => `https://${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
