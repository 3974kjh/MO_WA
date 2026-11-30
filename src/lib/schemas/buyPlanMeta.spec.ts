/**
 * Q-33 buy_plan meta (IP-1). 픽스처는 모두 가짜 값이다(운영 초안 3건의 실제 meta를 읽지 않음).
 * 기존 초안 모양(meta 없음·빈 객체·Q-20 컨텍스트 키·stock_report_context 식 자유형)이 그대로 읽히고
 * 저장 계약(buyPlanMetaSchema)도 통과하는지, 그리고 각 WARN이 언제 나오는지 본다.
 */
import { describe, expect, it } from 'vitest';
import { PRINCIPLE_CLAUSES } from '$lib/principles/clauses';
import {
	BUY_PLAN_WARN,
	buyPlanMetaSchema,
	readBuyPlanMeta,
	type BuyPlanWarnId
} from './buyPlanMeta';

const FULL = {
	horizon: { term: 'long', period: '3년' },
	max_weight_pct: 10,
	target_return_pct: 30,
	stop_line: { pct: -20 },
	tranches: [
		{ weight_pct: 10, scheduled_date: '2026-12-01', condition: '직전 매수가 미만 또는 쌍끌이' },
		{ weight_pct: 20, scheduled_date: '2026-12-08', condition: '같음' },
		{ weight_pct: 40, scheduled_date: '2026-12-15', condition: '같음' },
		{ weight_pct: 20, scheduled_date: '2026-12-22', condition: '같음' },
		{ weight_pct: 10, scheduled_date: '2026-12-29', condition: '같음' }
	],
	min_interval_days: 7,
	theses: ['검색 광고 점유율 유지'],
	thesis_break_signals: ['광고 매출 2분기 연속 역성장'],
	market_view: { alignment: 'aligned' }
};

const ids = (meta: unknown) => readBuyPlanMeta(meta).warnings.map((w) => w.id);
const clone = <T>(v: T): T => structuredClone(v);

describe('Q-33 buy_plan meta — 기존 초안 모양(가짜 픽스처) 하위 호환', () => {
	const legacy: Array<[string, unknown]> = [
		['meta 없음(null)', null],
		['빈 객체', {}],
		['Q-20 컨텍스트 키만', { selection_reason: '테마 대표', alignment: 'aligned' }],
		[
			'stock_report_context 식 자유형',
			{
				plan_status: 'draft',
				fields: { 기간: '장기', 비중: '10%' },
				history: [{ at: '2026-10-28' }]
			}
		]
	];
	it.each(legacy)('%s: 저장 계약 통과, 읽기 오류 없음, BP-W01 한 건만', (_n, meta) => {
		expect(buyPlanMetaSchema.safeParse(meta).success).toBe(true);
		const before = JSON.stringify(meta);
		const view = readBuyPlanMeta(meta);
		expect(view.fields).toEqual({});
		expect(view.warnings.map((w) => w.id)).toEqual(['BP-W01']);
		expect(JSON.stringify(meta)).toBe(before); // 입력을 바꾸지 않음
	});
	it('형식이 틀린 값도 저장 계약은 통과(WARN만, 막지 않음)', () => {
		const bad = { horizon: 'long', tranches: 'a,b', theses: '하나' };
		expect(buyPlanMetaSchema.safeParse(bad).success).toBe(true);
		const v = readBuyPlanMeta(bad);
		expect(v.fields).toEqual({});
		expect(v.warnings.filter((w) => w.id === 'BP-W03').map((w) => w.field)).toEqual([
			'meta.horizon',
			'meta.tranches',
			'meta.theses'
		]);
	});
	it('meta를 보내지 않으면(undefined) BP-W01 "not sent"', () => {
		const v = readBuyPlanMeta(undefined);
		expect(v.warnings).toHaveLength(1);
		expect(v.warnings[0].message).toContain('not sent');
	});
});

describe('Q-33 buy_plan meta — 구조와 WARN', () => {
	it('원칙대로 채운 계획서는 WARN 0, 필드 그대로', () => {
		const v = readBuyPlanMeta(FULL);
		expect(v.warnings).toEqual([]);
		expect(v.fields.tranches).toHaveLength(5);
		expect(v.fields.horizon).toEqual({ term: 'long', period: '3년' });
	});
	it('모르는 키는 그대로 두고(저장 계약) 구조 보기에는 넣지 않음', () => {
		const v = readBuyPlanMeta({ ...FULL, extra: 1, alignment: 'aligned' });
		expect(v.warnings).toEqual([]);
		expect(Object.keys(v.fields)).not.toContain('extra');
	});

	const cases: Array<[BuyPlanWarnId, (m: Record<string, unknown>) => void, string?]> = [
		['BP-W02', (m) => delete m.theses, 'meta.theses'],
		['BP-W02', (m) => delete m.stop_line, 'meta.stop_line'],
		['BP-W03', (m) => (m.max_weight_pct = 0), 'meta.max_weight_pct'],
		['BP-W03', (m) => (m.stop_line = { pct: 5 }), 'meta.stop_line'],
		['BP-W03', (m) => (m.stop_line = {}), 'meta.stop_line'],
		[
			'BP-W03',
			(m) => ((m.tranches as Array<Record<string, unknown>>)[0].scheduled_date = '2026-02-30'),
			'meta.tranches'
		],
		[
			'BP-W03',
			(m) => (m.tranches = Array.from({ length: 11 }, () => ({ weight_pct: 1 }))),
			'meta.tranches'
		],
		[
			'BP-W04',
			(m) => ((m.tranches as Array<Record<string, unknown>>)[0].weight_pct = 15),
			'meta.tranches'
		],
		[
			'BP-W05',
			(m) => ((m.tranches as Array<Record<string, unknown>>)[2].scheduled_date = '2026-12-08'),
			'meta.tranches.2'
		],
		[
			'BP-W06',
			(m) => delete (m.tranches as Array<Record<string, unknown>>)[1].condition,
			'meta.tranches'
		],
		['BP-W07', (m) => (m.stop_line = { pct: -25 }), 'meta.stop_line'],
		[
			'BP-W07',
			(m) => ((m.horizon = { term: 'short' }), (m.stop_line = { pct: -10 })),
			'meta.stop_line'
		],
		['BP-W08', (m) => delete m.market_view, 'meta.market_view'],
		['BP-W08', (m) => (m.market_view = { alignment: 'unchecked' }), 'meta.market_view'],
		['BP-W08', (m) => (m.market_view = { alignment: 'conflict' }), 'meta.market_view']
	];
	it.each(cases)('%s (%#)', (id, mutate, field) => {
		const m = clone(FULL) as Record<string, unknown>;
		mutate(m);
		const w = readBuyPlanMeta(m).warnings;
		const hit = w.find((x) => x.id === id && (!field || x.field === field));
		expect(hit, JSON.stringify(w)).toBeDefined();
		expect(hit!.clause).toBe(BUY_PLAN_WARN[id].clause);
		expect(hit!.message).toContain(`[${hit!.clause} §${PRINCIPLE_CLAUSES[hit!.clause].section}]`);
	});

	it('경계: 손절 정확히 −20%(장기)/−8%(단기)는 WARN 아님, 비중 합 99.95→100.0 반올림', () => {
		expect(ids(FULL)).toEqual([]);
		const s = clone(FULL) as Record<string, unknown>;
		s.horizon = { term: 'short' };
		s.stop_line = { pct: -8 };
		expect(ids(s)).toEqual([]);
		const t = clone(FULL);
		t.tranches[0].weight_pct = 9.95;
		expect(ids(t)).toEqual([]);
		const conflictWithNote = clone(FULL) as Record<string, unknown>;
		conflictWithNote.market_view = { alignment: 'conflict', note: '독립 근거: 자사주 소각' };
		expect(ids(conflictWithNote)).toEqual([]);
	});
	it('가격만 있는 손절선은 BP-W07 비교를 하지 않음, 예정일 없는 회차는 순서 비교 제외', () => {
		const m = clone(FULL) as Record<string, unknown>;
		m.stop_line = { price: 150000 };
		(m.tranches as Array<Record<string, unknown>>).forEach((t) => delete t.scheduled_date);
		expect(ids(m)).toEqual([]);
	});
	it('WARN 순서는 고정(W02 → W03 → 나머지)', () => {
		const m = { horizon: { term: 'long' }, max_weight_pct: 200 };
		expect(ids(m)).toEqual(['BP-W02', 'BP-W02', 'BP-W02', 'BP-W02', 'BP-W02', 'BP-W03', 'BP-W08']);
	});
});

describe('O-6 buy_plan meta 안내(MCP 설명)는 코드 상수에서 생성', () => {
	it('모든 BP-W ID·뜻·조항, 모든 필드 키(필수 *)를 담는다', async () => {
		const { buyPlanMetaGuide, BUY_PLAN_WARN, BUY_PLAN_FIELD_KEYS, BUY_PLAN_REQUIRED_KEYS } =
			await import('./buyPlanMeta');
		const g = buyPlanMetaGuide();
		for (const [id, w] of Object.entries(BUY_PLAN_WARN)) {
			expect(g).toContain(`${id} ${w.what} (${w.clause})`);
		}
		for (const k of BUY_PLAN_FIELD_KEYS) {
			const req = (BUY_PLAN_REQUIRED_KEYS as readonly string[]).includes(k);
			expect(g).toContain(req ? `${k}*` : k);
		}
		expect(g).toContain('WARN');
		expect(g).toContain('market_view.alignment');
	});
});
