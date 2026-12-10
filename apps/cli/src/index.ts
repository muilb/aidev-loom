/** @aidev/cli — aidev-cli headless. */
export const PACKAGE_NAME = '@aidev/cli';
export { ArgsError, DEFAULT_TIMEOUT_MS, parseRunArgs, USAGE } from './args.ts';
export type { RunArgs } from './args.ts';
export { AIDEV_HOME_ENV, startCliEngine } from './engine.ts';
export type { CliEngine } from './engine.ts';
export { EXIT_FAILED, EXIT_INPUT, EXIT_OK, runCli } from './run.ts';
export type { RunIo } from './run.ts';
