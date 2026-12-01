/**
 * 묶음5b — upsert_stock_profile (scope stocks:profile, 1회 1종목).
 * 계약: /workspace/mowa-bundle-5/stock-profile-contract.md · 입력 스키마: ./stockProfileSchema.ts
 * - 소유자는 키에서만(R-PERM-03). 종목은 소유자 instruments(보관 아님, stock|etf)에 있어야 한다.
 * - 멱등: (owner, ticker) 최신본 1행. 같은 as_of + 같은 정규화 sha256 → unchanged(쓰지 않음).
 *   기존보다 과거 as_of → CONFLICT(R-SP-06, 쓰지 않음). 그 밖은 created/updated.
 * - dry_run=true: 검증과 결과 상태만 돌려주고 쓰지 않는다.
 * - 쓰기 전 감사 기록(auditIntent)을 못 남기면 쓰지 않는다. 쓰기 후 감사 실패는 명시적 오류(재전송은 멱등).
 * - 규칙: R-SP-01 스키마 · R-SP-02 크기 · R-SP-03 태그꼴/스킴 · R-SP-04 종목 · R-SP-05 날짜 · R-SP-06 과거 as_of ·
 *   R-SP-07 시계열 · R-SP-08 통화 · R-SP-09 동시 쓰기 · R-SP-10 저장소 미적용 · R-PERM-03 신원 필드.
 * - CPU: 요청 크기 선검사(≤96KB+여유) → zod 1회 → 정규화 JSON 1회 → sha256 1회. 마크다운 렌더 없음.
 */
import { z } from 'zod';
import {
	getInstrumentByTicker,
	getStockProfileHead,
	insertStockProfile,
	updateStockProfile,
	type RepoClient
} from '$lib/server/repo';
import {
	STOCK_PROFILE_MAX_BYTES,
	summarizeProfile,
	type StockProfilePayload
} from '$lib/stocks/profile';
import { sha256Hex } from '../crypto';
import { McpToolError } from '../errors';
import { addDays, kstDate } from '../marketCalendar';
import { filterToolsByScopes } from '../scopes';
import type { McpRuleIssue } from '../types';
import { unwrapDb } from './db-error';
import {
	registerAuditedTool,
	type ToolHandlerInput,
	type ToolHandlerOutcome,
	type ToolRegistrationContext
} from './register';
import {
	canonicalJson,
	jsonbTextBytes,
	SP_RULES,
	stockProfileInputSchema,
	stockProfileInputShape
} from './stockProfileSchema';

export const STOCK_PROFILE_TOOL_NAME = 'upsert_stock_profile';
/** 요청 전체 크기 선검사 상한(payload 96KB + 머리 필드 여유). zod 전에 거부해 CPU를 아낀다. */
export const STOCK_PROFILE_MAX_REQUEST_BYTES = STOCK_PROFILE_MAX_BYTES + 4096;
/** as_of 허용 범위: 오늘(KST)부터 10일 전까지 */
export const STOCK_PROFILE_MAX_AGE_DAYS = 10;

/** 시계(시험에서 바꾼다) */
export const stockProfileClock = { now: () => Date.now() };

const KRX_RE = /^\d{6}$/;
const US_RE = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;
const enc = new TextEncoder();

function issue(rule: string, message: string, field?: string): McpRuleIssue {
	return { rule, message, ...(field ? { field } : {}) };
}

function requireRepo(repo: RepoClient | null): RepoClient {
	if (!repo) throw new Error('repo unavailable for stock profile tool');
	return repo;
}

function zodIssues(err: z.ZodError): McpRuleIssue[] {
	return err.issues.slice(0, 20).map((iss) => {
		const markup = iss.message.startsWith(SP_RULES.markup);
		const series = iss.message.startsWith(SP_RULES.series);
		return {
			rule: markup ? SP_RULES.markup : series ? SP_RULES.series : SP_RULES.schema,
			field: iss.path.join('.').slice(0, 80) || '(root)',
			// unknown-key messages echo caller-supplied key names — keep them short
			message: iss.message.slice(0, 160)
		};
	});
}

function pgCode(err: unknown): unknown {
	return err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
}

type Status = 'created' | 'updated' | 'unchanged';

export async function upsertStockProfileHandler(
	input: ToolHandlerInput
): Promise<ToolHandlerOutcome> {
	if (input.ruleIds.includes(SP_RULES.identity)) {
		throw new McpToolError('VALIDATION', [
			issue(
				SP_RULES.identity,
				'identity fields are server-owned; the owner comes from the key',
				'owner_id'
			)
		]);
	}
	// 1) 크기 선검사(파싱 전)
	let rawBytes: number;
	try {
		rawBytes = enc.encode(JSON.stringify(input.args)).length;
	} catch {
		throw new McpToolError('VALIDATION', [issue(SP_RULES.schema, 'arguments must be plain JSON')]);
	}
	if (rawBytes > STOCK_PROFILE_MAX_REQUEST_BYTES) {
		throw new McpToolError('PAYLOAD_TOO_LARGE', [
			issue(
				SP_RULES.tooLarge,
				`request is ${rawBytes} bytes; max ${STOCK_PROFILE_MAX_REQUEST_BYTES}`,
				'profile'
			)
		]);
	}
	// 2) 스키마(strict)
	const parsed = stockProfileInputSchema.safeParse(input.args);
	if (!parsed.success) throw new McpToolError('VALIDATION', zodIssues(parsed.error));
	const args = parsed.data;
	const profile = args.profile as StockProfilePayload;

	// 3) 저장 형태 크기 — DB CHECK octet_length(payload::text)와 같은 기준(jsonb 텍스트 출력)
	const canonical = canonicalJson(profile);
	const bytes = jsonbTextBytes(profile);
	if (bytes > STOCK_PROFILE_MAX_BYTES) {
		throw new McpToolError('PAYLOAD_TOO_LARGE', [
			issue(
				SP_RULES.tooLarge,
				`profile is ${bytes} bytes as stored (jsonb text); max ${STOCK_PROFILE_MAX_BYTES}`,
				'profile'
			)
		]);
	}

	// 4) 날짜
	const now = stockProfileClock.now();
	const today = kstDate(now);
	if (args.as_of > today || args.as_of < addDays(today, -STOCK_PROFILE_MAX_AGE_DAYS)) {
		throw new McpToolError('VALIDATION', [
			issue(
				SP_RULES.asOf,
				`as_of must be between ${addDays(today, -STOCK_PROFILE_MAX_AGE_DAYS)} and ${today} (KST)`,
				'as_of'
			)
		]);
	}
	if (Date.parse(args.generated_at) > now + 10 * 60_000) {
		throw new McpToolError('VALIDATION', [
			issue(SP_RULES.asOf, 'generated_at is in the future', 'generated_at')
		]);
	}

	// 5) 종목
	const ticker = args.ticker.trim();
	if (!KRX_RE.test(ticker) && !US_RE.test(ticker)) {
		throw new McpToolError('VALIDATION', [
			issue(SP_RULES.ticker, 'ticker must be a KRX 6-digit code or a US ticker', 'ticker')
		]);
	}
	const repo = requireRepo(input.repo);
	const inst = unwrapDb(await getInstrumentByTicker(repo, ticker));
	if (!inst || inst.archived_at || (inst.asset_type !== 'stock' && inst.asset_type !== 'etf')) {
		throw new McpToolError('NOT_FOUND', [
			issue(
				SP_RULES.ticker,
				'no active stock/etf instrument with this ticker for this owner; register it first (upsert_instrument / PM)',
				'ticker'
			)
		]);
	}
	const expectCcy = inst.market === 'KRX' ? 'KRW' : 'USD';
	if (profile.header.currency !== expectCcy) {
		throw new McpToolError('VALIDATION', [
			issue(
				SP_RULES.currency,
				`header.currency must be ${expectCcy} for market ${inst.market}`,
				'profile.header.currency'
			)
		]);
	}

	// 6) 현재 행과 비교
	const head = await getStockProfileHead(repo, inst.id);
	if (head.missing) {
		throw new McpToolError('INTERNAL', [
			issue(SP_RULES.storage, 'stock profile storage is not enabled yet; nothing was written')
		]);
	}
	if (head.error) unwrapDb({ data: null, error: head.error });
	const sha = await sha256Hex(canonical);
	const cur = head.data;
	if (cur && cur.as_of > args.as_of) {
		throw new McpToolError('CONFLICT', [
			issue(
				SP_RULES.stale,
				`stored profile is newer (as_of ${cur.as_of}); older as_of is rejected`,
				'as_of'
			)
		]);
	}
	const status: Status = !cur
		? 'created'
		: cur.as_of === args.as_of && cur.payload_sha256 === sha
			? 'unchanged'
			: 'updated';
	const result = { ticker, as_of: args.as_of, sha256: sha, bytes };
	const summaryNote = (dry: boolean) => ({
		rule: 'R-SP-00',
		message: `dry_run=${dry} status=${status} as_of=${args.as_of} bytes=${bytes}`
	});

	if (args.dry_run) {
		return { data: { dry_run: true, status, ...result }, auditNotes: [summaryNote(true)] };
	}
	if (status === 'unchanged') {
		return { data: { dry_run: false, status, ...result }, auditNotes: [summaryNote(false)] };
	}

	// 7) 쓰기(감사 기록 먼저)
	await input.auditIntent([
		{
			rule: 'R-SP-00',
			message: `pre-write intent: ${status} ${ticker} as_of=${args.as_of} prev_as_of=${cur?.as_of ?? '-'}`
		}
	]);
	const summary = summarizeProfile(profile);
	const row = {
		as_of: args.as_of,
		generated_at: args.generated_at,
		schema_version: args.schema_version,
		payload: profile,
		summary,
		payload_sha256: sha
	};
	const written = cur
		? await updateStockProfile(repo, cur.id, cur.payload_sha256, row)
		: await insertStockProfile(repo, { instrument_id: inst.id, ...row });
	if (written.error) {
		// 백스톱: 앱 크기 기준과 DB CHECK가 같아 정상 경로에선 안 오지만, 혹시 CHECK 위반(23514)이면 재시도 무의미 → PAYLOAD_TOO_LARGE
		if (pgCode(written.error) === '23514') {
			throw new McpToolError('PAYLOAD_TOO_LARGE', [
				issue(
					SP_RULES.tooLarge,
					'profile was rejected by the storage size/shape check; shrink it (do not resend as is)',
					'profile'
				)
			]);
		}
		if (pgCode(written.error) === '23505') {
			throw new McpToolError('CONFLICT', [
				issue(
					SP_RULES.concurrent,
					'another write for this ticker happened at the same time; resend (idempotent)'
				)
			]);
		}
		unwrapDb({ data: null, error: written.error });
	}
	if (!written.data) {
		throw new McpToolError('CONFLICT', [
			issue(SP_RULES.concurrent, 'stored profile changed during this call; resend (idempotent)')
		]);
	}
	return {
		data: { dry_run: false, status, ...result },
		affectedIds: [{ table: 'stock_profiles', id: String(written.data.id) }],
		auditNotes: [summaryNote(false)],
		auditRequired: true
	};
}

export function registerStockProfileTools(reg: ToolRegistrationContext): void {
	const allowed = new Set(filterToolsByScopes([STOCK_PROFILE_TOOL_NAME], reg.ctx));
	if (!allowed.has(STOCK_PROFILE_TOOL_NAME)) return;
	registerAuditedTool(reg, {
		name: 'upsert_stock_profile',
		title: 'Upsert stock profile (latest per ticker)',
		description:
			'종목 리포트 최신본 1건(scope stocks:profile 전용, 1회 1종목, 요청 ≤96KB). 종목당 1행을 덮어쓴다. ' +
			'dry_run 필수: true면 검증과 결과 상태(created/updated/unchanged)만 돌려주고 쓰지 않는다. ' +
			'strict 입력(모르는 키 거부)·평문/숫자만(HTML·태그꼴 "<x" 거부, URL은 https만)·배열 길이 상한. ' +
			'같은 as_of + 같은 내용은 unchanged(no-op), 저장된 것보다 과거 as_of는 CONFLICT(R-SP-06). ' +
			'as_of는 오늘(KST)~10일 전, header.currency는 KRX=KRW·그 외 USD. 종목은 먼저 instruments에 있어야 한다(NOT_FOUND). ' +
			'송신 창 18:40–19:30 KST, 실패 시 21:00까지 순차 재시도(병렬 금지). 소유자는 키에서만 정한다(R-PERM-03).',
		inputSchema: stockProfileInputShape,
		strictInput: true,
		annotations: { idempotentHint: true, destructiveHint: false },
		handler: upsertStockProfileHandler
	});
}
