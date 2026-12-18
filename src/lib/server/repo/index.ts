/**
 * Repository public API.
 *
 * M-4: db lives only in a module-internal WeakMap (`db.ts`) — never exported.
 * Do not import repo/client, repo/db, or botIdentityBrand from outside repo
 * (ESLint). Mint BotRepoIdentity only inside mcp/auth after mcp_authenticate
 * (mint is not re-exported). M-5: Do not call runRules from create/update paths.
 */
export {
	forBot,
	forUser,
	serverCreateStamps,
	stripClientIdentity,
	type BotRepoIdentity,
	type RepoActor,
	type RepoClient
} from './client';
export {
	formatOwnerDisplayId,
	isOwnerDisplayId,
	parseOwnerDisplayId,
	type DisplayIdPrefix
} from './displayId';
export { OwnerScopeError, requireOwnerId, withOwnerFilter } from './owner';
export {
	SYSTEM_PATCH_BLOCKLIST,
	pickPatchable,
	REPORT_PATCHABLE,
	POSITION_PATCHABLE,
	JOURNAL_PATCHABLE,
	INSTRUMENT_PATCHABLE,
	DECISION_PATCHABLE,
	EVENT_PATCHABLE
} from './patch';
export { archiveRow, restoreRow, type ArchivableTable } from './archive';
export { createRepoAuditSink } from './mcpAuditSink';
export * from './instruments.repo';
export * from './journal.repo';
export * from './decisions.repo';
export * from './events.repo';
export * from './positions.repo';
export * from './proposals.repo';
export * from './reports.repo';
export * from './proposalActions.repo';
export * from './market.repo';
export * from './auditStats.repo';
export * from './auditLog.repo';
export * from './botClients.repo';
export * from './webLoads.repo';
export * from './assetTrend.repo';
export * from './fxEstimated.repo';
export * from './journalWeb.repo';
export * from './journalReview.repo';
export * from './archiveWeb.repo';
export * from './stocks.repo';
export * from './principles.repo';
export * from './realestate.repo';
export * from './stockProfiles.repo';
export * from './journalRef.repo';
export * from './household.repo';
export * from './widget.repo';
export * from './realestateSync.repo';
export * from './reCriteria.repo';
export * from './reJeonseCriteria.repo';
export * from './goalPlans.repo';
export * from './goalPlanChecks.repo';
export * from './dataStatus.repo';
export * from './alerts.repo';
export * from './returnSeries.repo';
