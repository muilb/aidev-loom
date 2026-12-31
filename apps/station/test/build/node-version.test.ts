// Gói trạm của mọi máy phải kèm đúng một phiên bản Node, và CI đóng gói bằng chính phiên bản đó.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { pinnedNode, requireNode } from '../../build/node-version.ts';

const CI = fs.readFileSync(path.resolve(import.meta.dirname, '../../../../.github/workflows/ci.yml'), 'utf8').replaceAll('\r\n', '\n');

it('phiên bản ghi trong repo là một bản cụ thể, không phải dải', () => {
  expect(pinnedNode()).toMatch(/^22\.\d+\.\d+$/);
});

it('đúng phiên bản thì đóng gói tiếp', () => {
  expect(() => requireNode('22.24.0', '22.24.0')).not.toThrow();
});

it.each(['22.20.0', '22.24.1', '24.0.0'])('máy chạy Node %s thì dừng, nói rõ hai phiên bản', (running) => {
  expect(() => requireNode(running, '22.24.0')).toThrow(new RegExp(`Node 22\\.24\\.0 .*đang chạy Node ${running.replaceAll('.', '\\.')}\\.`));
});

it('mọi job đóng gói trạm trong CI lấy Node từ file đó', () => {
  const jobs = CI.split(/^(?= {2}[a-z-]+:$)/m).filter((job) => job.includes('@aidev/station run package'));
  expect(jobs).toHaveLength(2);
  for (const job of jobs) {
    expect(job).toContain('node-version-file: apps/station/.node-version');
    expect(job).not.toContain('node-version: ');
  }
});
