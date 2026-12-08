// Message contract between the extension host and the webview. No vscode import.
// Backward compatible: extend only by adding union members or optional fields, never rename or
// remove one a running host or webview still sends.

/** Host to webview. */
export type ToWebview =
  | { type: 'init'; version: string }
  | { type: 'theme'; kind: 'light' | 'dark' | 'highContrast' }
  | { type: 'setup'; state: import('./setup').SetupState }
  | { type: 'setupResult'; key: string; ok: boolean; message: string }
  | { type: 'credits'; state: import('./credits').CreditsState }
  | { type: 'snapshots'; state: import('./snapshots').SnapshotsState }
  | { type: 'overview'; state: import('./overview').OverviewState }
  | { type: 'nav'; state: import('./nav').NavState }
  | { type: 'payg'; state: import('./payg').PaygState }
  | import('./element').ElementToWebview
  | import('./hunt').HuntToWebview
  | import('./markets').MarketsToWebview
  | import('./sessions').SessionsToWebview
  | import('./skills').SkillsToWebview
  | import('./mcp-servers').McpServersToWebview
  | import('./permissions').PermissionsToWebview
  | import('./usage-history').UsageHistoryToWebview
  | import('./worktrees').WorktreesToWebview
  | import('./instruction-sync').InstructionSyncToWebview
  | import('./scaffold-repo').ScaffoldToWebview
  | import('./fix-harness').FixHarnessToWebview
  | import('./share').ShareToWebview;

/** Webview to host. */
export type ToHost =
  | { type: 'ready' }
  | { type: 'setupEnable'; key: string; scope: 'user' | 'workspace'; /** true after the second confirmation in the card; required for plain-text settings */ confirmed?: boolean }
  | { type: 'setupDismiss' }
  | { type: 'setupRecheck' }
  | { type: 'creditsManualQuota'; used: number }
  | { type: 'creditsClearManual' }
  | { type: 'creditsReadGithub' }
  | import('./nav').NavToHost
  | import('./element').ElementToHost
  | import('./payg').PaygToHost
  | import('./hunt').HuntToHost
  | import('./markets').MarketsToHost
  | import('./sessions').SessionsToHost
  | import('./skills').SkillsToHost
  | import('./mcp-servers').McpServersToHost
  | import('./permissions').PermissionsToHost
  | import('./usage-history').UsageHistoryToHost
  | import('./worktrees').WorktreesToHost
  | import('./instruction-sync').InstructionSyncToHost
  | import('./scaffold-repo').ScaffoldToHost
  | import('./fix-harness').FixHarnessToHost
  | import('./share').ShareToHost;
