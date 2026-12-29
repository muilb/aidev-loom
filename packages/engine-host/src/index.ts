/** @aidev/engine-host — Khởi động engine (utilityProcess / headless); RPC server; registry provider. */
export const PACKAGE_NAME = '@aidev/engine-host';
export {
  ANCHORS_FILE, DB_FILE, HANDLER_REGISTRARS, anchorFileSink, diagnosticsOptions, handlerRegistrars, registerAppHandlers, startEngine,
  type RegistrarDeps,
} from './engine.ts';
export { CLAUDE_EXE_PACKAGED, claudeExecutable, createProviders, echoScript } from './providers.ts';
export type { CreateProvidersOptions } from './providers.ts';
export { CODEX_EXE_PACKAGED } from './providers.ts';
export { EMPTY_HOOKS_DIR, createEngineRuntime, defaultEngineGit } from './runtime.ts';
export type { EngineGit, EngineRuntime, EngineRuntimeOptions } from './runtime.ts';
export { HIDDEN_BUILTIN_WORKFLOWS, WORKFLOWS_DIR, builtInWorkflowsDir, yamlWorkflowSource } from './workflows.ts';
export { gitConfigReader } from './config.ts';
export { gitMemoryPorts, gitMemoryTree } from './memory-tree.ts';
export { lintMemoryAt, type MemoryLintAt, MemoryHistoryError, MemoryLintError, type MemoryVerify, verifyMemoryAt } from './memory-lint.ts';
export { engineCatalog, type EngineCatalogDeps, projectWorkflowSource } from './project-workflows.ts';
export { projectPromptPort, promptRepoPath, checkedWorkflowFiles, type WorkflowTrustDeps } from './workflow-trust.ts';
export { PLUGINS_DIR, PLUGIN_LIMITS, PLUGIN_NAME, createPluginStore, pluginEntries, pluginSnapshotSlot, sessionPluginOpener } from './plugin-snapshot.ts';
export type { PluginDir, PluginSlot, PluginSlotDeps, PluginStore } from './plugin-snapshot.ts';
export { workspacePrecheckPort } from './workspace-precheck.ts';
export { cleanupPort, type CleanupDeps } from './cleanup.ts';
export { createDiskUsage, DISK_USAGE_LIMITS, registerDiskUsageHandler, type DiskUsageDeps, type DiskUsageLimits } from './disk-usage.ts';
export { SELF_TEST_PREFIX, selfTestPort, type SelfTestDeps } from './self-test.ts';
export { addDecisionKeyEnv, decisionsSettingsReader, jevKeyEnv } from './decisions-settings.ts';
export { createDecisions, type DecisionsDeps, type DecisionsWiring, fakeDecisionProvider } from './decisions.ts';
export { createDecisionEval, type DecisionEval, EvalInputError, type EvalReport, type PreparedEval } from './decide-eval.ts';
export { decisionStore, type DecisionStore, readDecisionState, sweepDecisionStates } from './decision-store.ts';
export { sessionGitPort, type SessionGitDeps } from './session-git.ts';
export { sessionWorktreePort, type WorktreePortDeps } from './worktrees.ts';
export { CHECK_CACHE_MAX, checksWiring, type ChecksWiring, type ChecksWiringDeps } from './checks.ts';
export type { WorkspacePrecheckDeps } from './workspace-precheck.ts';
export { createSessionPort } from './session-port.ts';
export type { Engine, EngineOptions } from './engine.ts';
export { AUDIT_KEY_ENV, DESKTOP_KEYRING_FILE, HeadlessError, headlessKeyring, startHeadless } from './headless.ts';
export type { Headless, HeadlessOptions } from './headless.ts';
export { MAX_EVENTS_PER_PUSH, PUSH_WINDOW_MS, REAL_TIMERS, createPushBatcher } from './push.ts';
export type { PushBatcher, PushTimers } from './push.ts';
export { createRouter, safeMessage, sessionTopic } from './router.ts';
export { IDLE_SLOTS, NO_APPROVALS, initialPushes } from './snapshots.ts';
export type { SnapshotServices, TopicSnapshotSource } from './snapshots.ts';
export type { RouterHost, RouterOptions, ServerTransport } from './router.ts';
export { builtInPromptFile } from './prompt-files.ts';
export { FAKE_SCRIPT_SCHEMA, FakeScriptError, fakeScriptRunner, parseFakeScript, runningAgentStep } from './fake-script.ts';
export type { FakeScriptSpec, FakeScriptTurn, FakeStepRef } from './fake-script.ts';
export { electronPortTransport, stdioTransport } from './transports.ts';
export type { ElectronPortLike, StdioTransport } from './transports.ts';
export { runUtilityProcess } from './utility.ts';
export { STATION_KEY_TIMEOUT_MS, stationKeyChannel, type StationKeyPort } from './station-key.ts';
export type { ParentPortLike, UtilityOptions } from './utility.ts';
