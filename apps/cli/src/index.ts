/** @aidev/cli — aidev-cli headless. */
export const PACKAGE_NAME = '@aidev/cli';
export { ArgsError, DEFAULT_TIMEOUT_MS, parseCliArgs, parseEvalArgs, parseResumeArgs, parseRunArgs, USAGE } from './args.ts';
export type { CliArgs, EvalArgs, ResumeArgs, RunArgs } from './args.ts';
export { AIDEV_HOME_ENV, startCliEngine } from './engine.ts';
export type { CliEngine } from './engine.ts';
export { parseMemoryLintArgs, runMemoryLint } from './memory-lint.ts';
export type { MemoryLintArgs } from './memory-lint.ts';
export { parseMemoryEvalArgs, renderMemoryEval } from './memory-eval.ts';
export type { MemoryEvalArgs } from './memory-eval.ts';
export { EXIT_FAILED, EXIT_INPUT, EXIT_OK, EXIT_WAITING_APPROVAL, runCli } from './run.ts';
export type { RunIo } from './run.ts';
export { EXIT_UNVERIFIED, parseVerifyArgs, runVerify } from './verify.ts';
export type { VerifyArgs } from './verify.ts';
