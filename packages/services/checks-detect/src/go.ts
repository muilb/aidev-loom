// Go (F08 R13): `go.mod`.
import type { Detector } from './types.ts';

const file = 'go.mod';

export const go: Detector = {
  ecosystem: 'go',
  reads: [],
  detect: (files) =>
    files.has(file) ? { checks: [{ name: 'unit', run: 'go test ./...', file }, { name: 'lint', run: 'go vet ./...', file }] } : null,
};
