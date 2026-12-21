/** @aidev/provider-claude — Agent provider Claude — package DUY NHẤT import @anthropic-ai/claude-agent-sdk. */
export const PACKAGE_NAME = '@aidev/provider-claude';
export { createClaudeProvider, claudeAuthStatus, STOP_GRACE_MS, toModelInfo } from './provider.ts';
export type { ClaudeProviderOptions, ClaudeQueryFn, ClaudeQueryHandle } from './provider.ts';
export { CLAUDE_AUTH_ENV, CLAUDE_MANIFEST, CLAUDE_STATIC_MODELS, claudeToolSet, familyOf } from './manifest.ts';
export { buildClaudeOptions, MAX_STRUCTURED_OUTPUT_RETRIES, pluginName, preToolUseHook, skillFilter } from './options.ts';
export { finalUsageEvents, mapMessage, newTurnState, RATE_LIMIT_WAIT_CAP_MS } from './map.ts';
