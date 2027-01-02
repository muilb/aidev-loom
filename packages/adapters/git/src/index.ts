/** @aidev/adapter-git — Worktree, commit, diff, push, PR, khoá repo (execFile, không shell). Spike S6 — ADR-006. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProcessRunner } from '@aidev/contracts';
import { buildChildEnv, createProcessRunner, resolveExecutable } from '@aidev/adapter-process';
import { createGitClient, type GitClient } from './git.ts';
import { createGitWorkspace, type GitWorkspace, type GitWorkspaceOptions } from './workspace.ts';

export const PACKAGE_NAME = '@aidev/adapter-git';

export {
  GitCommandError,
  LOCAL_TIMEOUT_MS,
  NETWORK_SUBCOMMANDS,
  NETWORK_TIMEOUT_MS,
  WorkspaceError,
  createGitClient,
  gitSubcommand,
  pinGit,
  safetyConfig,
} from './git.ts';
export type { GitClient, GitClientOptions, GitRunOptions } from './git.ts';
export { LOCK_RETRY_DELAYS_MS, LOCK_WAIT_WARN_MS, RepoMutex, isGitLockError, withLockRetry } from './lock.ts';
export { MAX_SUBMODULE_DEPTH, assertSubmodulesSafe } from './submodule-links.ts';
export { CleanCopyRemoteError, withCleanCopy, type CleanCopyRequest } from './clean-copy.ts';
export { originHash, originIsRepo, originMatches, originRecord, readOrigin, shownAddress, type OriginAddress, type OriginRecord } from './origin-address.ts';
export { isOriginKey, type OriginState, readOriginState, settleOrigin } from './origin-state.ts';
export { cleanTree, inSparseCone, initializedSubmodules, worktreeGitDir, type CleanTreeRequest } from './clean.ts';
export { commitsBetween, filePatch, isAncestorOf, parseNumstat, parseRaw, readDiff, showFile, withRangeDiff, type DiffStatus, type FilePatch, type RangeDiff, type RawDiffEntry } from './diff.ts';
export { createGitWorkspace, type GitWorkspace, type GitWorkspaceOptions } from './workspace.ts';
export { filesAt, readTextsAt, type SizedFile } from './files-at.ts';
export { checkIgnored } from './ignore.ts';
export {
  GitConfigChangedError, GitConfigLimitError, captureGitConfig, describeGitConfigChanges, diffGitConfig, enforceGitConfig, isRiskyConfigKey, isSecretConfigKey,
  restoreGitConfig,
} from './config-guard.ts';
export type {
  CaptureGitConfigOptions, EnforceGitConfigRequest, GitConfigChange, GitConfigDiff, GitConfigEnforceResult, GitConfigFileSnapshot, GitConfigScope, GitConfigSnapshot,
  GitConfigValue,
} from './config-guard.ts';
export { isApplied, isPacked, markApplied, packFiles, unpackFiles } from './packed-files.ts';
export { captureConfigFile, captureGitDirGroups, enforceGitDirFiles, filesWithoutGitDir, gitDirGroups, type GitDirGroup } from './repo-gitdirs.ts';
export { commitMessage, commitSession } from './commit.ts';
export type { CommitCtx, SessionCommitRequest } from './commit.ts';
export {
  GitConfigError,
  adoptSessionWorktree,
  createSessionWorktree,
  hasSubmodulesAt,
  lfsAvailable,
  lfsRequiredAt,
  resumeSessionWorktree,
  sessionWorktreePath,
} from './worktree.ts';
export type { AdoptWorktreeRequest, SessionWorktree, SessionWorktreeRequest } from './worktree.ts';
export { dirSize, dirUsage, type DirUsage, type DirUsageOptions } from './dir-usage.ts';
export { createRepoInspector, stripCredentials } from './inspect.ts';
export type { GitIdentityInfo, RepoInspectionResult, RepoInspectorImpl, RepoInspectorOptions } from './inspect.ts';
export { clearCreating, halfWorktreesIn, type HalfRecord, markCreating, markedIn } from './creating-mark.ts';
export { isForgotten } from './half-worktree.ts';
export { branchName, memoryBranchName, namespaceTaken, resolveNamespace, sessionSlug } from './branch.ts';
export type { BranchNameRequest, NamespaceRequest, NamespaceSource } from './branch.ts';
export { GH_AUTH_ENV, createGhClient, ghLogin, ghOk } from './gh.ts';
export type { GhClient, GhClientOptions } from './gh.ts';
export { createGhLoginReader, ghAccountStamp, type GhLoginReader, type GhLoginStore } from './gh-login.ts';
export { AIDEV_DIR, MAX_CONFIG_BYTES, TRUST_FILES, aidevDiffers, compareTeamConfig, configCommitOf, configFileAt, listFilesAt, listWorkflowFilesAt, readConfigTree, readFileAt } from './config-read.ts';
export type { ConfigTree, FileAt, TeamConfigCompare } from './config-read.ts';
export { RepoObjectError } from './proven-objects.ts';
export { sweepDiffStores } from './proven-diff.ts';
export { listPathsAt, pathOidAt, type PathRead, readLinkedFileAt, readPathsAt, readTreeFiles, rootFilesAt, type TreeChange, treeChanges, type TreeFile, type TreeFiles, type TreeLimits, type TreeSkipped } from './tree-read.ts';
export { type LastCommit, lastCommitOf } from './last-commit.ts';
export { type MergeBases, mergeBasesOf } from './merge-base.ts';
export { changedRatios, type RatioQuery } from './changed-ratio.ts';
export { isPlainGlob } from './glob-walk.ts';
export { uncommittedFiles } from './uncommitted.ts';
export { commitListing } from './head-diff.ts';
export { FETCH_COALESCE_MS, FETCH_TIMEOUT_MS, commitOf, createBaseResolver, hasOrigin } from './fetch.ts';
export type { BaseResolver, FetchCtx } from './fetch.ts';
export { withRefView, withSharedReads } from './ref-view.ts';
export { baseStatus, type BaseStatusRequest } from './base-status.ts';

/** Biến xác thực git cần khi push / fetch (F10 R5), chỉ truyền cho lệnh ra mạng: không có biến `GIT_*` chuyển hướng repo. */
export const GIT_AUTH_ENV: readonly string[] = ['SSH_AUTH_SOCK', 'GIT_ASKPASS', 'SSH_ASKPASS'];
export { existingPrOf } from './pr-existing.ts';
export { createPr, type CreatePrRequest, type CreatePrResult } from './pr.ts';
export { AIDEV_LABEL } from './pr-gh.ts';
export { type GhRate, type PrReadRequest, type PrReadResult, readPr } from './pr-read.ts';
export { type PrHeadRequest, type PrHeadResult, dropPrHeads, fetchPrHead } from './pr-head.ts';
export { type PrOpenRequest, type PrSourceRequest, type PrSourceResult, readOpenPrs, readPrSource } from './pr-source.ts';
export { type PrReviewSent, type PrReviewState, type PrReviewTarget, findPrReview, readPrReviewState, sendPrReview } from './pr-review-post.ts';
export { prDiffLines } from './pr-diff-lines.ts';
export type { PrWatchRequest, PrWatchResult } from './pr-watch.ts';
export { type PrForeignRequest, type PrForeignResult, readForeignCommits } from './pr-foreign.ts';
export { assertTreePaths, type TreeCommitRequest } from './tree-commit.ts';
export { assertOwnBranch, pushChecked, type PushCtx } from './push.ts';
export { BRANCH_MOVED, deleteRemoteBranches, type DeleteRemoteBranchesRequest, listRemoteBranches, PR_LIST_LIMIT, removeWorktree } from './cleanup.ts';

export interface DefaultGitOptions extends Omit<GitWorkspaceOptions, 'git'> {
  runner?: ProcessRunner;
  /** Thư mục hook rỗng; mặc định tạo trong TEMP (app thật: trong AIDEV_HOME). */
  emptyHooksDir?: string;
  extraConfig?: Readonly<Record<string, string>>;
  /** Biến env thêm cho mọi lệnh git. */
  passEnv?: readonly string[];
  /** Biến env thêm chỉ cho lệnh ra mạng; mặc định {@link GIT_AUTH_ENV}. */
  networkPassEnv?: readonly string[];
}

/** Tạo thư mục hook rỗng (không bao giờ chứa file). */
export function ensureEmptyHooksDir(dir?: string): string {
  const d = dir ?? path.join(os.tmpdir(), 'aidev-empty-hooks');
  fs.mkdirSync(d, { recursive: true });
  if (fs.readdirSync(d).length > 0) throw new Error(`Thư mục hook rỗng không rỗng: ${d}`);
  return d;
}

/** git.exe tuyệt đối theo PATH đã lọc của process con (không theo cwd). */
export function resolveGit(parentEnv: Readonly<Record<string, string | undefined>> = process.env): string {
  return resolveExecutable('git', buildChildEnv(parentEnv));
}

/** Ghép sẵn: ProcessRunner (Job Object, env allowlist) + git tuyệt đối + hook rỗng + mutex. */
export function createDefaultGit(o: DefaultGitOptions = {}): { git: GitClient; workspace: GitWorkspace } {
  const git = createGitClient({
    runner: o.runner ?? createProcessRunner(),
    gitPath: resolveGit(),
    emptyHooksDir: ensureEmptyHooksDir(o.emptyHooksDir),
    ...(o.extraConfig ? { extraConfig: o.extraConfig } : {}),
    ...(o.passEnv ? { passEnv: o.passEnv } : {}),
    networkPassEnv: o.networkPassEnv ?? GIT_AUTH_ENV,
  });
  return { git, workspace: createGitWorkspace({ ...o, git }) };
}
