import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	listPositionCards: vi.fn(),
	loadDashboardValuation: vi.fn(),
	listReturnSeries: vi.fn(),
	listReturnSeriesKeys: vi.fn(),
	getActiveGoalPlan: vi.fn(),
	listGoalPlansForPage: vi.fn(),
	listRecentGoalPlanChecks: vi.fn(),
	setGoalPlanStatus: vi.fn(),
	saveGoalPlan: vi.fn(),
	getGoalPlanHead: vi.fn(),
	insertThesisCheck: vi.fn(),
	listThesisChecks: vi.fn()
}));
vi.mock('$lib/server/repo', () => repo);

import { actions, load } from './+page.server';

const card = (o: Record<string, unknown>) => ({
	id: 'p1',
	instrument_id: 'i1',
	status: 'holding',
	currency: 'KRW',
	qty: 10,
	avg_price: 1000,
	label: { id: 'i1', name: '삼성전자', ticker: '005930' },
	...o
});

const run = (user: unknown) =>
	load({ locals: { user, supabase: {} } } as never) as Promise<{
		title: string;
		holdings: Array<{
			id: string;
			name: string;
			ticker: string | null;
			currency: string;
			valueKrw: number | null;
		}>;
		holdingsError: string | null;
		returnSeries: {
			status: string;
			asOf?: string;
			series?: Array<Record<string, unknown>>;
			onRequest?: string[];
		};
		savedPlan: { status: string; plan?: Record<string, unknown> };
		planError: string | null;
	}>;

beforeEach(() => {
	repo.listRecentGoalPlanChecks.mockResolvedValue({ data: [], error: null, missing: false });
	repo.listGoalPlansForPage.mockImplementation(async () => {
		const r = await repo.getActiveGoalPlan();
		if (!r) return { data: [], error: null, missing: false };
		return { data: r.data ? [r.data] : [], error: r.error ?? null, missing: Boolean(r.missing) };
	});
	repo.listPositionCards.mockReset();
	repo.loadDashboardValuation.mockReset();
	repo.listReturnSeries.mockReset();
	// 기본: 표가 아직 없음(마이그레이션 적용 전)
	repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: true });
	repo.listReturnSeriesKeys.mockReset();
	repo.listReturnSeriesKeys.mockResolvedValue({ data: [], error: null, missing: true });
	repo.getActiveGoalPlan.mockReset();
	repo.getActiveGoalPlan.mockResolvedValue({ data: null, error: null, missing: true });
	repo.saveGoalPlan.mockReset();
	repo.listThesisChecks.mockReset();
	repo.listThesisChecks.mockResolvedValue({ data: [], error: null, missing: true });
});

describe('/goal load (G4)', () => {
	it('비로그인은 401이고 DB를 읽지 않는다', async () => {
		await expect(Promise.resolve().then(() => run(null))).rejects.toMatchObject({ status: 401 });
		expect(repo.listPositionCards).not.toHaveBeenCalled();
	});
	it('보유 종목만(계획·종료·수량 0 제외), 평가금액은 valuation 값, 과거 데이터는 unavailable', async () => {
		repo.listPositionCards.mockResolvedValue({
			data: [
				card({}),
				card({ id: 'p2', currency: 'USD', label: { name: '알파벳', ticker: 'GOOGL' } }),
				card({ id: 'p3', status: 'planned' }),
				card({ id: 'p4', status: 'closed' }),
				card({ id: 'p5', qty: 0 }),
				card({ id: 'p6', qty: null })
			],
			error: null
		});
		repo.loadDashboardValuation.mockResolvedValue({
			data: {
				positions: [
					{ id: 'p1', valueKrw: 700_000 },
					{ id: 'p2', valueKrw: null }
				]
			},
			error: null
		});
		const d = await run({ id: 'u1' });
		expect(d.title).toBe('목표 전략');
		expect(d.holdings).toEqual([
			{ id: 'p1', name: '삼성전자', ticker: '005930', currency: 'KRW', valueKrw: 700_000 },
			{ id: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', valueKrw: null }
		]);
		expect(d.holdingsError).toBeNull();
		expect(d).not.toHaveProperty('returns');
	});
	it('이름이 없으면 티커, 둘 다 없으면 안내 이름', async () => {
		repo.listPositionCards.mockResolvedValue({
			data: [card({ label: { name: ' ', ticker: 'AAA' } }), card({ id: 'p2', label: null })],
			error: null
		});
		repo.loadDashboardValuation.mockResolvedValue({ data: { positions: [] }, error: null });
		const d = await run({ id: 'u1' });
		expect(d.holdings.map((h) => h.name)).toEqual(['AAA', '이름 없는 종목']);
	});
	it('읽기 실패: 빈 목록 + 일반 문구만(DB 원문 없음)', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listPositionCards.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'permission denied for table secret_tbl' }
		});
		const d = await run({ id: 'u1' });
		expect(d.holdings).toEqual([]);
		expect(d.holdingsError).toBe('정보를 불러오지 못했어요.');
		expect(JSON.stringify(d)).not.toContain('secret_tbl');
		spy.mockRestore();
	});
	it('가치 계산만 실패해도 종목은 보이고 평가금액만 비어 있다', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listPositionCards.mockResolvedValue({ data: [card({})], error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: null, error: new Error('x') });
		const d = await run({ id: 'u1' });
		expect(d.holdings).toEqual([
			{ id: 'p1', name: '삼성전자', ticker: '005930', currency: 'KRW', valueKrw: null }
		]);
		expect(d.holdingsError).toBe('정보를 불러오지 못했어요.');
		spy.mockRestore();
	});
});

const levels = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);
const series = (over: Record<string, unknown> = {}) => ({
	series_key: 'US:GOOGL',
	name: 'Alphabet',
	asset_class: 'stock',
	market: 'NASDAQ',
	currency: 'USD',
	basis: 'total_return',
	dividends_included: true,
	first_month: '2016-01',
	last_month: '2026-11',
	levels: levels(131),
	source: {},
	quality: { flagged_months: [] },
	sha256: 'a'.repeat(64),
	fetched_at: '2026-12-18T07:05:00+09:00',
	archived_at: null,
	...over
});
const heldTwo = () => {
	repo.listPositionCards.mockResolvedValue({
		data: [
			card({}),
			card({ id: 'p2', currency: 'USD', label: { name: '알파벳', ticker: 'GOOGL' } })
		],
		error: null
	});
	repo.loadDashboardValuation.mockResolvedValue({
		data: {
			positions: [
				{ id: 'p1', valueKrw: 700_000 },
				{ id: 'p2', valueKrw: 900_000 }
			]
		},
		error: null
	});
};

describe('/goal load — 과거 시계열(G7b·G8), 표가 없어도 안전', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-18T10:00:00+09:00'));
	});
	afterEach(() => vi.useRealTimers());

	it('표가 아직 없으면(마이그레이션 전) 오류 없이 준비 중 그대로: returnSeries unavailable, 보유는 그대로', async () => {
		heldTwo();
		const d = await run({ id: 'u1' });
		expect(d.returnSeries).toEqual({ status: 'unavailable' });
		expect(d.holdingsError).toBeNull();
		expect(d.holdings.map((h) => h.id)).toEqual(['p1', 'p2']);
	});
	it('읽다 던지거나 일반 DB 오류여도 페이지는 살아 있고 준비 중(원문은 로그에만)', async () => {
		heldTwo();
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReturnSeries.mockRejectedValue(new Error('boom'));
		expect((await run({ id: 'u1' })).returnSeries).toEqual({ status: 'unavailable' });
		repo.listReturnSeries.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'permission denied for secret_tbl' },
			missing: false
		});
		const d = await run({ id: 'u1' });
		expect(d.returnSeries).toEqual({ status: 'unavailable' });
		expect(JSON.stringify(d)).not.toContain('secret_tbl');
		expect(d.holdingsError).toBeNull();
		spy.mockRestore();
	});
	it('표는 있으나 시리즈가 아직 없으면 empty', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: false });
		repo.listReturnSeriesKeys.mockResolvedValue({ data: [], error: null, missing: false });
		expect((await run({ id: 'u1' })).returnSeries).toEqual({ status: 'empty' });
	});
	it('보유 종목 키 조회만 실패해도 unavailable(원문 없음)', async () => {
		heldTwo();
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.listReturnSeries.mockResolvedValue({ data: [series()], error: null, missing: false });
		repo.listReturnSeriesKeys.mockResolvedValue({
			data: [],
			error: { code: '42501', message: 'secret_tbl' },
			missing: false
		});
		const d = await run({ id: 'u1' });
		expect(d.returnSeries).toEqual({ status: 'unavailable' });
		expect(JSON.stringify(d)).not.toContain('secret_tbl');
		spy.mockRestore();
	});
	it('L-3: 값(levels)은 환율·기준 지수만 읽고, 보유 종목은 키(있는지)만 묻는다', async () => {
		heldTwo();
		await run({ id: 'u1' });
		const opts = repo.listReturnSeries.mock.calls[0][1] as { keys: string[] };
		expect(opts.keys).toEqual(['FX:USDKRW', 'IDX:SP500TR', 'US:SPY', 'IDX:KOSPI']);
		expect(repo.listReturnSeries).toHaveBeenCalledTimes(1);
		expect(repo.listReturnSeriesKeys.mock.calls[0][1]).toEqual(['KRX:005930', 'US:GOOGL']);
	});
	it('L-3: 지수 시계열이 없어도 보유 종목 키가 있으면 ready(onRequest만)', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({ data: [], error: null, missing: false });
		repo.listReturnSeriesKeys.mockResolvedValue({
			data: ['US:GOOGL', 'KRX:005930'],
			error: null,
			missing: false
		});
		const d = await run({ id: 'u1' });
		expect(d.returnSeries).toMatchObject({
			status: 'ready',
			series: [],
			onRequest: ['KRX:005930', 'US:GOOGL']
		});
	});
	it('보유가 없어도 환율·기준 지수는 읽는다', async () => {
		repo.listPositionCards.mockResolvedValue({ data: [], error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: { positions: [] }, error: null });
		await run({ id: 'u1' });
		expect((repo.listReturnSeries.mock.calls[0][1] as { keys: string[] }).keys).toEqual([
			'FX:USDKRW',
			'IDX:SP500TR',
			'US:SPY',
			'IDX:KOSPI'
		]);
		expect(repo.listReturnSeriesKeys.mock.calls[0][1]).toEqual([]);
	});
	it('ready(G8): 확률 계산용 levels와 출처 요약(1순위·검증·정규장·해시 8자리)을 넘기고, 판단 보류는 오늘(KST)로 다시 계산', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({
			data: [
				series({
					source: { primary: 'fdr', cross_check: 'stooq', krx_regular_close: false, secret: 'x' }
				}),
				series({
					series_key: 'KRX:005930',
					first_month: '2024-01',
					last_month: '2026-06',
					levels: levels(30),
					source: { primary: 'fdr', krx_regular_close: true }
				})
			],
			error: null,
			missing: false
		});
		repo.listReturnSeriesKeys.mockResolvedValue({
			data: ['US:GOOGL'],
			error: null,
			missing: false
		});
		const d = await run({ id: 'u1' });
		expect(d.returnSeries.status).toBe('ready');
		expect(d.returnSeries.asOf).toBe('2026-12-18');
		expect(d.returnSeries.onRequest).toEqual(['US:GOOGL']);
		const [g, k] = d.returnSeries.series!;
		expect(g.levels).toEqual(levels(131));
		expect(k.levels).toEqual(levels(30));
		expect(g).toMatchObject({
			series_key: 'US:GOOGL',
			name: 'Alphabet',
			primary: 'fdr',
			crossCheck: 'stooq',
			krxRegularClose: false,
			sha8: 'aaaaaaaa'
		});
		expect(k).toMatchObject({ crossCheck: null, krxRegularClose: true });
		expect((g.hold as { historyMonths: number }).historyMonths).toBe(130);
		expect(g.hold).toMatchObject({ hold: false, reasons: [] });
		expect(k.hold).toMatchObject({ hold: true });
		expect((k.hold as { reasons: string[] }).reasons).toEqual(['SHORT_HISTORY', 'STALE']);
		// 원본 출처 객체·전체 해시·품질 상세는 싣지 않는다
		expect(g).not.toHaveProperty('sha256');
		expect(g).not.toHaveProperty('source');
		expect(g).not.toHaveProperty('quality');
		expect(JSON.stringify(d.returnSeries)).not.toContain('secret');
	});
	it('저장된 hold를 믿지 않는다: 같은 행도 날짜가 지나면 STALE', async () => {
		heldTwo();
		repo.listReturnSeries.mockResolvedValue({ data: [series()], error: null, missing: false });
		vi.setSystemTime(new Date('2027-04-02T10:00:00+09:00'));
		const d = await run({ id: 'u1' });
		expect((d.returnSeries.series![0].hold as { reasons: string[] }).reasons).toContain('STALE');
	});
	it('보유 목록은 시계열 유무와 상관없이 같다(읽기만, 쓰기 함수 호출 없음)', async () => {
		heldTwo();
		const a = await run({ id: 'u1' });
		repo.listReturnSeries.mockResolvedValue({ data: [series()], error: null, missing: false });
		const b = await run({ id: 'u1' });
		expect(b.holdings).toEqual(a.holdings);
		// 쓰기 함수는 저장 액션 전용(G5 saveGoalPlan·G10 insertThesisCheck) — 읽기(load)에서는 부르지 않는다
		expect(
			Object.keys(repo).filter((k) => /^(insert|update|upsert|delete|archive|save)/.test(k))
		).toEqual(['saveGoalPlan', 'insertThesisCheck']);
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
		expect(repo.insertThesisCheck).not.toHaveBeenCalled();
	});
});

// ---- G5: 계획 읽기·저장 ----
import { EMPTY_FORM } from '$lib/goal/form';
import { EMPTY_RULES } from '$lib/goal/rules';

const PID = '11111111-1111-4111-8111-111111111111';
const planRow = (over: Record<string, unknown> = {}) => ({
	id: PID,
	title: '노후 계획',
	status: 'active',
	version: 3,
	updated_at: '2026-12-18T01:00:00+00:00',
	locked_until: null,
	instruments: [
		{ holding_id: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', ai_exposed: true },
		{ broken: true }
	],
	cost_profile: { buyFeePct: '0.25', evil: 3 },
	rules: { refPrice: '270', tiers: [{ drop: '10', extra: '50' }, { drop: 1 }], maxAi: 7 },
	assumptions: { form: { targetDate: '2036-12-31', targetValue: '', start: 5, unknownKey: 'x' } },
	...over
});
const goodDraft = () => ({
	title: '노후 계획',
	form: {
		...EMPTY_FORM,
		targetDate: '2036-12-31',
		targetValue: '500000000',
		start: '10000000',
		monthly: '1000000'
	},
	rules: { ...EMPTY_RULES, refPrice: '270', tiers: [{ drop: '10', extra: '50' }] },
	instruments: [
		{ holdingId: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', aiExposed: true }
	]
});
const post = (body: unknown, user: unknown = { id: 'u1' }) => {
	const fd = new FormData();
	fd.set('plan', typeof body === 'string' ? body : JSON.stringify(body));
	const request = new Request('http://local/goal?/savePlan', { method: 'POST', body: fd });
	return actions.savePlan({ request, locals: { user, supabase: {} } } as never) as Promise<
		| { status: number; data: Record<string, unknown> }
		| { ok: true; id: string; version: number; updatedAt: string }
	>;
};

describe('/goal 계획 읽기(G5) — 표가 없어도 화면은 그대로', () => {
	beforeEach(() => {
		repo.listPositionCards.mockResolvedValue({ data: [], error: null });
		repo.loadDashboardValuation.mockResolvedValue({ data: { positions: [] }, error: null });
	});
	it('표가 없으면(마이그레이션 전) unavailable, 오류 문구 없음', async () => {
		const d = await run({ id: 'u1' });
		expect(d.savedPlan).toEqual({ status: 'unavailable' });
		expect(d.planError).toBeNull();
	});
	it('읽기 오류·예외: unavailable + 일반 문구(원문 없음)', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.getActiveGoalPlan.mockResolvedValue({
			data: null,
			error: { code: '42501', message: 'secret_tbl' },
			missing: false
		});
		let d = await run({ id: 'u1' });
		expect(d.savedPlan).toEqual({ status: 'unavailable' });
		expect(d.planError).toBe('정보를 불러오지 못했어요.');
		expect(JSON.stringify(d)).not.toContain('secret_tbl');
		repo.getActiveGoalPlan.mockRejectedValue(new Error('boom'));
		d = await run({ id: 'u1' });
		expect(d.savedPlan).toEqual({ status: 'unavailable' });
		spy.mockRestore();
	});
	it('계획이 없으면 none', async () => {
		repo.getActiveGoalPlan.mockResolvedValue({ data: null, error: null, missing: false });
		expect((await run({ id: 'u1' })).savedPlan).toEqual({ status: 'none' });
	});
	it('있으면 입력 글자 그대로 돌려준다 — 깨진 칸·모르는 칸은 빈 값(숫자를 만들지 않는다)', async () => {
		repo.getActiveGoalPlan.mockResolvedValue({ data: planRow(), error: null, missing: false });
		const d = await run({ id: 'u1' });
		expect(d.savedPlan.status).toBe('ready');
		const p = d.savedPlan.plan as {
			id: string;
			version: number;
			form: Record<string, unknown>;
			rules: Record<string, unknown>;
			instruments: unknown[];
		};
		expect(p.id).toBe(PID);
		expect(p.version).toBe(3);
		expect(p.form.targetDate).toBe('2036-12-31');
		expect(p.form.start).toBe('');
		expect(p.form.buyFeePct).toBe('0.25');
		expect(p.form).not.toHaveProperty('unknownKey');
		expect(p.rules).toMatchObject({
			refPrice: '270',
			maxAi: '',
			tiers: [{ drop: '10', extra: '50' }]
		});
		expect(p.instruments).toEqual([
			{ holdingId: 'p2', name: '알파벳', ticker: 'GOOGL', currency: 'USD', aiExposed: true }
		]);
	});
});

describe('/goal ?/savePlan (G5)', () => {
	it('비로그인은 401, 저장하지 않는다', async () => {
		await expect(post({ draft: goodDraft(), id: null, version: null }, null)).rejects.toMatchObject(
			{
				status: 401
			}
		);
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
	});
	it('깨진 본문·모양·id/버전 조합은 400', async () => {
		for (const body of [
			'not json',
			'[1]',
			{ draft: { ...goodDraft(), extra: 1 }, id: null, version: null },
			{ draft: goodDraft(), id: 'nope', version: 1 },
			{ draft: goodDraft(), id: PID, version: null },
			{ draft: goodDraft(), id: null, version: 2 },
			{ draft: goodDraft(), id: PID, version: 0 },
			{ draft: goodDraft(), id: null, version: null, lastResult: { hack: 'x' } }
		]) {
			const r = (await post(body)) as { status: number };
			expect(r.status).toBe(400);
		}
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
	});
	it('빈 핵심 칸·오류 칸이 있으면 400(빈 칸을 숫자로 바꿔 저장하지 않는다)', async () => {
		const d = goodDraft();
		d.form.monthly = '';
		const r = (await post({ draft: d, id: null, version: null })) as {
			status: number;
			data: { message: string };
		};
		expect(r.status).toBe(400);
		expect(r.data.message).toContain('월 적립');
		const d2 = goodDraft();
		d2.rules.tiers = [{ drop: '10', extra: '' }];
		expect(
			((await post({ draft: d2, id: null, version: null })) as { status: number }).status
		).toBe(400);
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
	});
	it('새 계획: DB 칸은 해석 값, 본문은 글자 그대로', async () => {
		repo.saveGoalPlan.mockResolvedValue({
			status: 'saved',
			id: PID,
			version: 1,
			updatedAt: '2026-12-18T01:00:00+00:00',
			lockedUntil: null
		});
		const r = await post({
			draft: goodDraft(),
			id: null,
			version: null,
			lastResult: { required: '연 7.2%', asOf: '2026-12-18' }
		});
		expect(r).toEqual({
			ok: true,
			id: PID,
			version: 1,
			updatedAt: '2026-12-18T01:00:00+00:00',
			lockedUntil: null,
			status: 'pending_review',
			changeKind: 'initial'
		});
		const arg = repo.saveGoalPlan.mock.calls[0][1] as {
			id: string | null;
			expectedVersion: number | null;
			columns: Record<string, unknown>;
		};
		expect(arg.id).toBeNull();
		expect(arg.expectedVersion).toBeNull();
		expect(arg.columns).toMatchObject({
			title: '노후 계획',
			status: 'pending_review',
			target_date: '2036-12-31',
			target_kind: 'amount',
			target_value: 500000000,
			start_amount: 10000000,
			monthly_amount: 1000000,
			max_drawdown_pct: null,
			last_result: { required: '연 7.2%', asOf: '2026-12-18' }
		});
		expect((arg.columns.assumptions as { form: Record<string, string> }).form.lossLimitPct).toBe(
			''
		);
		expect(arg.columns).not.toHaveProperty('version');
		expect(arg.columns).not.toHaveProperty('owner_id');
	});
	it('409: 다른 곳에서 먼저 바뀌면 최신 계획을 함께 돌려준다(덮어쓰지 않음)', async () => {
		repo.saveGoalPlan.mockResolvedValue({ status: 'conflict' });
		repo.getActiveGoalPlan.mockResolvedValue({
			data: planRow({ version: 4 }),
			error: null,
			missing: false
		});
		const r = (await post({ draft: goodDraft(), id: PID, version: 3 })) as {
			status: number;
			data: { code: string; savedPlan: { status: string; plan: { version: number } } };
		};
		expect(r.status).toBe(409);
		expect(r.data.code).toBe('CONFLICT');
		expect(r.data.savedPlan.plan.version).toBe(4);
		// G10: 저장 전에 지금 계획을 읽어 버전이 다르면 바로 409(옛 버전 기준으로 잠금을 판정하지 않는다)
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
	});
	it('409: 읽은 뒤 저장 사이에 바뀌어도(0행) 최신 계획을 돌려준다', async () => {
		repo.saveGoalPlan.mockResolvedValue({ status: 'conflict' });
		repo.getActiveGoalPlan
			.mockResolvedValueOnce({ data: planRow({ version: 3 }), error: null, missing: false })
			.mockResolvedValue({ data: planRow({ version: 4 }), error: null, missing: false });
		const r = (await post({
			draft: goodDraft(),
			id: PID,
			version: 3,
			reason: '목표 다시 정함'
		})) as {
			status: number;
			data: { code: string; savedPlan: { status: string; plan: { version: number } } };
		};
		expect(r.status).toBe(409);
		expect(r.data.savedPlan.plan.version).toBe(4);
		expect(repo.saveGoalPlan.mock.calls[0][1]).toMatchObject({ id: PID, expectedVersion: 3 });
	});
	it('표가 없으면 503 준비 중, 일반 오류는 500 일반 문구(원문 없음)', async () => {
		repo.saveGoalPlan.mockResolvedValue({ status: 'missing' });
		const a = (await post({ draft: goodDraft(), id: null, version: null })) as {
			status: number;
			data: { message: string };
		};
		expect(a.status).toBe(503);
		expect(a.data.message).toContain('준비 중');
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		repo.saveGoalPlan.mockResolvedValue({
			status: 'error',
			error: { code: '42501', message: 'secret_tbl' }
		});
		const b = (await post({ draft: goodDraft(), id: null, version: null })) as {
			status: number;
			data: unknown;
		};
		expect(b.status).toBe(500);
		expect(JSON.stringify(b.data)).not.toContain('secret_tbl');
		spy.mockRestore();
	});
	it('본문이 64KB를 넘으면 400', async () => {
		const r = (await post('x'.repeat(70_000))) as { status: number };
		expect(r.status).toBe(400);
	});
});

describe('/goal 저장 — DB가 거절할 글자·크기는 쓰기 전에 400(G5 L-1)', () => {
	it.each([
		['이름의 NUL', { title: '노후\u0000계획' }, '계획 이름에 쓸 수 없는 글자'],
		[
			'종목 이름의 짝 없는 서로게이트',
			{
				instruments: [
					{ holdingId: 'p2', name: 'A\ud800', ticker: null, currency: 'USD', aiExposed: false }
				]
			},
			'종목 이름에 쓸 수 없는 글자'
		],
		[
			'같은 종목 두 번',
			{
				instruments: [
					{ holdingId: 'p2', name: 'A', ticker: null, currency: 'USD', aiExposed: false },
					{ holdingId: 'p2', name: 'B', ticker: null, currency: 'USD', aiExposed: false }
				]
			},
			'같은 종목이 두 번'
		]
	])('%s', async (_n, over, msg) => {
		repo.saveGoalPlan.mockClear();
		const r = (await post({ draft: { ...goodDraft(), ...over }, id: null, version: null })) as {
			status: number;
			data: { message: string };
		};
		expect(r.status).toBe(400);
		expect(r.data.message).toContain(msg);
		expect(repo.saveGoalPlan).not.toHaveBeenCalled();
	});
});
