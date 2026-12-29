/** @aidev/provider-claude — Agent provider Claude — package DUY NHẤT import @anthropic-ai/claude-agent-sdk. */
export const PACKAGE_NAME = '@aidev/provider-claude';
export { createClaudeProvider, claudeAuthStatus, claudeLoginDir, STOP_GRACE_MS, toModelInfo } from './provider.ts';
export type { ClaudeProviderOptions, ClaudeQueryFn, ClaudeQueryHandle } from './provider.ts';
export { CLAUDE_AUTH_ENV, CLAUDE_MANIFEST, CLAUDE_STATIC_MODELS, claudeToolSet, familyOf } from './manifest.ts';
export { buildClaudeOptions, CLAUDE_DIR_ENV, MAX_STRUCTURED_OUTPUT_RETRIES, pluginName, preToolUseHook, skillFilter, withClaudeDirs } from './options.ts';
export type { ClaudeDirs } from './options.ts';
export { claudeSessionFiles, claudeSessionPaths } from './session-files.ts';
export { finalUsageEvents, mapMessage, newTurnState, RATE_LIMIT_WAIT_CAP_MS } from './map.ts';
