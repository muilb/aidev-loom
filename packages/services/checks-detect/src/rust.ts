// Rust (F08 R13): `Cargo.toml`.
import type { Detector } from './types.ts';

const file = 'Cargo.toml';

export const rust: Detector = {
  ecosystem: 'rust',
  reads: [],
  detect: (files) => (files.has(file) ? { checks: [{ name: 'unit', run: 'cargo test', file }] } : null),
};
