// PHP (F08 R13): `composer.json`.
import { isRecord, manifestOf } from './json.ts';
import type { Detector } from './types.ts';

const MANIFEST = 'composer.json';
const CHECKS = [
  { name: 'unit', script: 'test', run: 'composer run-script test' },
  { name: 'lint', script: 'lint', run: 'composer run-script lint' },
] as const;

/** Script của Composer là một câu hoặc một danh sách câu. */
const usable = (script: unknown): boolean => (Array.isArray(script) ? script : [script]).some((s) => typeof s === 'string' && s.trim() !== '');

export const php: Detector = {
  ecosystem: 'php',
  reads: [MANIFEST],
  detect(files) {
    if (!files.has(MANIFEST)) return null;
    const manifest = manifestOf(files.text(MANIFEST));
    if (!manifest) return 'unreadable';
    const scripts = isRecord(manifest['scripts']) ? manifest['scripts'] : {};
    return {
      setup: { run: 'composer install --no-interaction', file: MANIFEST },
      checks: CHECKS.filter((c) => usable(scripts[c.script])).map((c) => ({ name: c.name, run: c.run, file: MANIFEST, key: `scripts.${c.script}` })),
      cacheDirs: ['vendor'],
      notes: usable(scripts['test']) ? [] : ['no_test_script'],
    };
  },
};
