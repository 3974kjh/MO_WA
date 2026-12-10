import { DANGEROUS_KEYS, toSnakeLower } from './audit';
import type { McpContext } from './types';

/**
 * Canonical snake_lower identity keys (R-PERM-03).
 * Matching uses toSnakeLower so ownerId / owner-id / owner_id all hit.
 * Underscore-free forms like OWNERID are NOT identity keys (no separator to split).
 * DANGEROUS_KEYS (__proto__/constructor/prototype) are skipped as whole keys —
 * never inspect nested owner_id inside them.
 */
const IDENTITY_CANONICAL = new Set([
	'owner_id',
	'user_id',
	'source_bot_id',
	'bot_client_id',
	'created_by',
	'proposed_by',
	'proposed_by_type',
	'proposed_by_user',
	'proposed_by_user_id',
	'proposed_by_bot_id',
	'proposer_type'
]);

/** Public list of common aliases (docs / tests). Matching is via toSnakeLower. */
export const IMPERSONATION_KEYS = [
	'owner_id',
	'ownerId',
	'owner-id',
	'user_id',
	'userId',
	'source_bot_id',
	'sourceBotId',
	'bot_client_id',
	'botClientId',
	'created_by',
	'createdBy',
	'proposed_by',
	'proposedBy',
	'proposed_by_type',
	'proposedByType',
	'proposed_by_user',
	'proposedByUser',
	'proposed_by_user_id',
	'proposedByUserId',
	'proposed_by_bot_id',
	'proposedByBotId',
	'proposer_type',
	'proposerType'
] as const;

export type ImpersonationKey = (typeof IMPERSONATION_KEYS)[number];

export type SanitizeIdentityResult = {
	args: Record<string, unknown>;
	identityMismatch: boolean;
	ruleIds: string[];
	/**
	 * B8: 버린 위험 키(__proto__·constructor·prototype)의 경로('patch.principle_checks.constructor').
	 * B9 L-1: 버린 신원 키(owner_id·ownerId·user_id·source_bot_id·created_by …)의 경로도 같은 목록에 남긴다(값은 남기지 않는다).
	 * 공통 동작(조용히 버림)은 그대로이고, 기록만 해서 원하는 도구가 거부할 수 있게 한다(최대 DROPPED_KEYS_MAX개).
	 */
	droppedKeys: string[];
	/**
	 * B9 L-1 안전망: 원래는 키가 1개 이상 있었는데 정리 뒤 빈 객체가 된 객체의 경로('patch.principle_checks').
	 * 무엇 때문에 비었는지(위험 키·신원 키·앞으로 추가될 규칙)와 상관없이 구조만 보고 남긴다(최대 DROPPED_KEYS_MAX개).
	 */
	emptiedPaths: string[];
};

export const DROPPED_KEYS_MAX = 20;

export function botProposalIdentity(ctx: Pick<McpContext, 'botClientId'>): {
	proposed_by: string;
	proposed_by_type: 'bot';
	proposed_by_user: null;
} {
	return {
		proposed_by: ctx.botClientId,
		proposed_by_type: 'bot',
		proposed_by_user: null
	};
}

export function isIdentityKey(key: string): boolean {
	if (DANGEROUS_KEYS.has(key)) return false;
	return IDENTITY_CANONICAL.has(toSnakeLower(key));
}

function expectedForCanonical(
	canonical: string,
	ctx: Pick<McpContext, 'ownerId' | 'botClientId'>
): unknown {
	switch (canonical) {
		case 'owner_id':
			return ctx.ownerId;
		case 'source_bot_id':
		case 'bot_client_id':
		case 'proposed_by':
		case 'proposed_by_bot_id':
		case 'created_by':
			return ctx.botClientId;
		case 'proposed_by_type':
		case 'proposer_type':
			return 'bot';
		case 'proposed_by_user':
		case 'proposed_by_user_id':
		case 'user_id':
			return null;
		default:
			return undefined;
	}
}

/** UUID-aware compare (case-insensitive for strings). */
export function identityValuesDiffer(sent: unknown, expected: unknown): boolean {
	if (expected === null) {
		return sent !== null && sent !== undefined;
	}
	if (typeof sent === 'string' && typeof expected === 'string') {
		return sent.toLowerCase() !== expected.toLowerCase();
	}
	return sent !== expected;
}

/**
 * Strip identity fields recursively. R-PERM-03 only when a sent value differs from ctx.
 */
export function sanitizeIdentityFields(
	args: Record<string, unknown>,
	ctx: Pick<McpContext, 'ownerId' | 'botClientId'>
): SanitizeIdentityResult {
	let identityMismatch = false;
	const droppedKeys: string[] = [];
	const emptiedPaths: string[] = [];
	const note = (list: string[], p: string) => {
		if (list.length < DROPPED_KEYS_MAX) list.push(p);
	};

	const walk = (value: unknown, path = ''): unknown => {
		if (Array.isArray(value)) {
			return value.map((item, i) => walk(item, path ? `${path}.${i}` : String(i)));
		}
		if (typeof value !== 'object' || value === null) {
			return value;
		}
		const obj = value as Record<string, unknown>;
		const out: Record<string, unknown> = Object.create(null);
		const entries = Object.entries(obj);
		let kept = 0;
		for (const [key, child] of entries) {
			const at = path ? `${path}.${key}` : key;
			if (DANGEROUS_KEYS.has(key)) {
				note(droppedKeys, at);
				continue;
			}
			if (isIdentityKey(key)) {
				const canonical = toSnakeLower(key);
				const expected = expectedForCanonical(canonical, ctx);
				if (identityValuesDiffer(child, expected)) {
					identityMismatch = true;
				}
				note(droppedKeys, at);
				continue;
			}
			out[key] = walk(child, at);
			kept++;
		}
		if (entries.length > 0 && kept === 0) note(emptiedPaths, path);
		return out;
	};

	const stripped = walk(args) as Record<string, unknown>;
	return {
		args: stripped,
		identityMismatch,
		ruleIds: identityMismatch ? ['R-PERM-03'] : [],
		droppedKeys,
		emptiedPaths
	};
}
