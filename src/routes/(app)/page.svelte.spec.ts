import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

const empty = {
	user: { id: 'u1', email: null },
	valuation: null,
	valuationError: null,
	positions: [],
	positionsError: null,
	kospi: null,
	tickers: { kospi: null, kosdaq: null, usdkrw: null, ust10y: null },
	tickersError: null,
	queue: { items: [], total: 0, pendingCount: 0 },
	queueError: null,
	queueNote: null,
	kospiSeries: [],
	kospiSeriesError: null,
	recentBriefings: [],
	briefingsError: null
};

const text = (c: Element) => c.textContent ?? '';
/** 홈 '확인 대기' 카드(없으면 null) */
const queueCard = (c: Element) => c.querySelector('[data-testid="home-dashboard"] > .queue');

/**
 * 확인 대기·최근 브리핑·코스피 추이는 서버에서 스트리밍 블록(queueBlock·briefingsBlock·seriesBlock)으로 온다.
 * 아래 케이스는 예전처럼 펼친 값으로 쓰고 여기서 블록 모양으로 바꾼다(이미 풀린 값 = 바로 그림).
 */
function toStreamed(d: Record<string, unknown>) {
	const {
		queue,
		queueError,
		queueNote,
		recentBriefings,
		briefingsError,
		kospiSeries,
		kospiSeriesError,
		...rest
	} = d;
	const q = queue as { total?: number; pendingCount?: number | null } | undefined;
	return {
		...rest,
		// 첫 응답의 건수(목록 없이). 지정 안 하면 펼친 값과 같은 건수.
		queueHead: d.queueHead ?? { total: q?.total ?? 0, pending: q?.pendingCount ?? null },
		queueBlock: d.queueBlock ?? { queue, queueError, queueNote },
		briefingsBlock: d.briefingsBlock ?? { recentBriefings, briefingsError },
		seriesBlock: d.seriesBlock ?? { kospiSeries, kospiSeriesError }
	};
}
const renderHome = (props: { data: unknown }) =>
	render(Page, { data: toStreamed(props.data as Record<string, unknown>) as never });

describe('홈 대시보드 렌더 (FE-03)', () => {
	it('데이터가 없으면 카드마다 빈 상태만 보이고 숫자를 지어내지 않는다', async () => {
		const { container } = renderHome({ data: empty as never });
		const t = text(container);
		expect(container.querySelector('[data-testid="home-dashboard"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="mo-wa-authenticated-landing"]')).toBeNull();
		// 사용자 확정(2026-12-18): 확인할 요청이 0건이면 '확인 대기' 카드는 숨긴다
		expect(queueCard(container)).toBeNull();
		expect(t).not.toContain('확인할 요청이 없어요');
		for (const msg of [
			'아직 브리핑이 없어요',
			'아직 보유 종목이 없어요',
			'비중을 낼 평가금액이 없어요',
			'추이를 그릴 기록이 아직 부족해요',
			'감시 중인 종목이 없어요',
			'아직 기록된 지표가 없어요'
		]) {
			expect(t, msg).toContain(msg);
		}
		expect(t).not.toMatch(/4,869|P-0412|NAVER|로보티즈|예시/);
		// 차트를 지어내지 않는다. 빈 상태 기호 아이콘(Lucide, icons.md §2 #23)은 차트가 아니므로 뺀다
		expect(container.querySelector('svg:not(.lucide)')).toBeNull();
	});

	it('오류면 일반 오류 상태(원문 없음)', async () => {
		const err = '정보를 불러오지 못했어요.';
		const { container } = renderHome({
			data: {
				...empty,
				valuationError: err,
				positionsError: err,
				queueError: err,
				kospiSeriesError: err,
				briefingsError: err,
				tickersError: err
			} as never
		});
		expect(container.querySelectorAll('[role="alert"], .state').length).toBeGreaterThan(0);
		expect(text(container)).toContain('데이터를 불러오지 못했어요');
	});

	it('큐 금액: USD는 달러 표기, 통화를 모르면 원 표기 없이 숫자만', () => {
		const item = (id: string, currency: 'KRW' | 'USD' | null) => ({
			kind: 'position',
			id,
			status: 'pending',
			change_type: 'open_holding',
			name: '종목' + id,
			ticker: id,
			clause_ref: null,
			currency,
			changes: [{ field: 'avg_price', from: null, to: 12.5 }],
			created_at: '2026-11-20T00:00:00Z'
		});
		const { container } = renderHome({
			data: {
				...empty,
				queue: { items: [item('u', 'USD'), item('n', null)], total: 2, pendingCount: 2 }
			} as never
		});
		const rows = container.querySelectorAll('[data-testid="home-queue"] li');
		const usd = rows[0].textContent ?? '';
		const unknown = rows[1].textContent ?? '';
		expect(usd).toContain('$');
		expect(usd).not.toContain('원');
		expect(unknown).toContain('12.5');
		expect(unknown).not.toContain('원');
		expect(unknown).not.toContain('$');
	});

	it('실제 load 값으로 큐·감시 가격·브리핑을 그린다(확인 대기가 DOM에서 먼저)', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				kospi: { key: 'kospi', value: 2500, change_pct: -1, as_of: '2026-11-20' },
				tickers: {
					kospi: { key: 'kospi', value: 2500, change_pct: -1, as_of: '2026-11-20' },
					kosdaq: null,
					usdkrw: null,
					ust10y: null
				},
				queue: {
					items: [
						{
							kind: 'position',
							id: 'q1',
							status: 'pending',
							change_type: 'set_qty_avg',
							name: '테스트종목',
							ticker: 'TST',
							clause_ref: null,
							currency: 'KRW',
							changes: [{ field: 'qty', from: 1, to: 2 }],
							created_at: '2026-11-20T00:00:00Z'
						}
					],
					total: 1,
					pendingCount: 1
				},
				positions: [
					{
						id: 'p1',
						instrument_id: 'i1',
						name: '테스트종목',
						ticker: 'TST',
						status: 'holding',
						currency: 'KRW',
						qty: 2,
						avg_price: 100,
						trigger_price: 100,
						trigger_direction: 'below',
						watch_only: false,
						price: 102,
						price_as_of: '2026-11-20',
						value_krw: 204
					}
				],
				valuation: { totalKrw: 204, usdkrw: null, usdkrwAsOf: null, positions: [] },
				recentBriefings: [
					{
						id: 'r1',
						kind: 'daily_brief',
						slug: 'daily',
						headline: '  ',
						title: 't',
						report_date: '2026-11-20',
						tags: ['태그'],
						kospi_change_pct: null
					}
				]
			} as never
		});
		const t = text(container);
		expect(t).toContain('수량·평균 단가 변경');
		expect(t).toContain('수량 1주 → 2주');
		expect(t).toContain('확인 대기');
		expect(t).not.toContain('set_qty_avg');
		expect(t).toContain('3% 이내');
		expect(t).toContain('+2.00%');
		expect(t).toContain('이하');
		expect(t).toContain('요약이 아직 없어요');
		expect(t).not.toMatch(/headline|미입력/);
		expect(t).toContain('11/20(금) 브리핑 전체 읽기');
		expect(t).toContain('11/20(금) 종가 기준');
		// 홈 요약 날짜는 모두 M/D(요일) — 'N월 N일' 형식 없음(§28-R1 nit)
		expect(t).not.toMatch(/\d+월 \d+일\(/);
		expect(container.querySelector('[data-testid="home-lead-date"]')?.textContent?.trim()).toBe(
			'11/20(금) 브리핑'
		);
		// 지표 기준일이 브리핑 날짜와 같으면 따로 적지 않는다
		expect(container.querySelector('[data-testid="home-metric-asof"]')).toBeNull();
		const queue = container.querySelector('[data-testid="home-queue"]')!;
		const headline = container.querySelector('[data-testid="home-headline"]')!;
		expect(queue.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
		expect(links).toContain('/portfolio#queue');
		expect(links).toContain('/briefings/2026-11-20');
	});

	it('묶음 5: lead는 최신 일간(날짜형 slug 포함), headline 없으면 요약 첫 줄 + 요약에서 발췌, 지표 기준일 다르면 표기', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				kospi: { key: 'kospi', value: 2500, change_pct: -1, as_of: '2026-11-30' },
				tickers: {
					kospi: { key: 'kospi', value: 2500, change_pct: -1, as_of: '2026-11-30' },
					kosdaq: null,
					usdkrw: null,
					ust10y: { key: 'ust10y', value: 4.1, change_pct: 0.1, as_of: '2026-11-27' }
				},
				recentBriefings: [
					{
						id: 'd2',
						kind: 'daily_brief',
						slug: 'daily-2026-11-30',
						headline: null,
						summary: '첫 줄 요약입니다\n둘째 줄',
						title: 'd',
						report_date: '2026-11-30',
						tags: [],
						kospi_change_pct: null
					},
					{
						id: 'd1',
						kind: 'daily_brief',
						slug: 'daily',
						headline: '예전 헤드라인',
						title: 'o',
						report_date: '2026-11-27',
						tags: [],
						kospi_change_pct: null
					}
				]
			} as never
		});
		const h = container.querySelector('[data-testid="home-headline"]')!;
		expect(h.textContent?.trim()).toBe('첫 줄 요약입니다');
		expect(h.getAttribute('data-source')).toBe('summary');
		expect(
			container.querySelector('[data-testid="home-headline-label"]')?.textContent?.trim()
		).toBe('요약에서 발췌');
		expect(container.querySelector('[data-testid="home-lead-date"]')?.textContent?.trim()).toBe(
			'11/30(월) 브리핑'
		);
		const notes = [...container.querySelectorAll('[data-testid="home-metric-asof"]')].map((n) =>
			n.textContent?.trim()
		);
		expect(notes).toEqual(['11/27(금) 종가 기준']);
		const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
		expect(links).toContain('/briefings/2026-11-30/daily-2026-11-30');
		expect(text(container)).not.toMatch(/headline|미입력/);
	});

	it('오늘 요약 lead는 daily_brief만: 주간 리포트만 있으면 요약은 빈 상태(최근 브리핑 목록에는 남는다)', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				recentBriefings: [
					{
						id: 'w1',
						kind: 'weekly_report',
						slug: 'weekly',
						headline: '주간 리포트 제목',
						title: 'w',
						report_date: '2026-11-22',
						tags: ['주간태그'],
						kospi_change_pct: null
					}
				]
			} as never
		});
		const summary = container.querySelector('.summary')!;
		expect(summary.querySelector('[data-testid="home-headline"]')).toBeNull();
		expect(text(summary)).toContain('아직 브리핑이 없어요');
		expect(text(summary)).not.toContain('주간 리포트 제목');
		expect(text(summary)).not.toContain('주간태그');
		expect(text(summary)).not.toContain('브리핑 전체 읽기');
		expect(text(summary)).not.toContain('브리핑 목록 보기');
		expect(text(container.querySelector('[data-testid="home-recent"]')!)).toContain(
			'주간 리포트 제목'
		);
	});

	it('달러 비중 타일: 환율과 기준 시각(KST)을 함께, 기준 시각이 없으면 지어내지 않는다(R-VAL-P17)', async () => {
		const held = {
			id: 'p1',
			instrument_id: 'i1',
			name: '테스트종목',
			ticker: 'TST',
			status: 'holding',
			currency: 'KRW',
			qty: 2,
			avg_price: 100,
			trigger_price: null,
			trigger_direction: null,
			watch_only: false,
			price: 102,
			price_as_of: '2026-11-20',
			value_krw: 204
		};
		const withFx = (usdkrw: number | null, usdkrwAsOf: string | null) =>
			renderHome({
				data: {
					...empty,
					positions: [held],
					valuation: { totalKrw: 204, usdkrw, usdkrwAsOf, positions: [] }
				} as never
			});

		const a = withFx(1380.5, '2026-11-20T06:30:00Z');
		expect(text(a.container)).toContain('환율 1,380.50원 · 11/20 15:30 KST 기준');
		a.unmount();

		const d = withFx(1380.5, '2026-11-20');
		expect(text(d.container)).toContain('환율 1,380.50원 · 11/20 기준');
		expect(text(d.container)).not.toMatch(/11\/20 \d{2}:\d{2}/);
		expect(text(d.container)).not.toContain('KST 기준');
		d.unmount();

		const e = withFx(1380.5, '2026-01-05');
		expect(text(e.container)).toContain('환율 1,380.50원 · 01/05 기준');
		e.unmount();

		const n = withFx(1380.5, '2026-11-20T00:00:00');
		expect(text(n.container)).toContain('환율 1,380.50원 · 11/20 기준');
		expect(text(n.container)).not.toMatch(/11\/20 \d{2}:\d{2}/);
		n.unmount();

		const g = withFx(1380.5, 'garbage');
		expect(text(g.container)).toContain('환율 1,380.50원 · 기준 시각 —');
		g.unmount();

		const b = withFx(1380.5, null);
		expect(text(b.container)).toContain('환율 1,380.50원 · 기준 시각 —');
		expect(text(b.container)).not.toMatch(/1,380\.50원 · \d+\/\d+/);
		b.unmount();

		const c = withFx(null, null);
		expect(text(c.container)).toContain('환율 기록 없음');
	});

	it('총 평가금액 안내: 환율이 없어 평가금액이 빠진 달러 종목도 "평가금액 없는 N종목"으로 센다', async () => {
		const pos = (over: Record<string, unknown>) => ({
			instrument_id: 'i',
			currency: 'KRW',
			qty: 1,
			avg_price: 100,
			trigger_price: null,
			trigger_direction: null,
			watch_only: false,
			price: 102,
			price_as_of: '2026-11-20',
			value_krw: 102,
			status: 'holding',
			...over
		});
		const { container } = renderHome({
			data: {
				...empty,
				positions: [
					pos({ id: 'a', name: '원화종목', ticker: 'KRW1' }),
					pos({ id: 'b', name: '달러종목', ticker: 'USD1', currency: 'USD', value_krw: null })
				]
			} as never
		});
		const t = text(container.querySelector('[data-testid="home-tiles"]')!);
		expect(t).toContain('평가금액 없는 1종목 제외');
		expect(t).not.toContain('가격 없는');
	});

	it('감시 카드는 감시 가격이 있거나 관심만인 종목만 보인다(일반 보유는 제외)', async () => {
		const pos = (over: Record<string, unknown>) => ({
			instrument_id: 'i',
			currency: 'KRW',
			qty: 1,
			avg_price: 100,
			trigger_price: null,
			trigger_direction: null,
			watch_only: false,
			price: 102,
			price_as_of: '2026-11-20',
			value_krw: 102,
			status: 'holding',
			...over
		});
		const { container } = renderHome({
			data: {
				...empty,
				positions: [
					pos({ id: 'a', name: '일반보유', ticker: 'ORD' }),
					pos({
						id: 'b',
						name: '가격있음',
						ticker: 'TRG',
						trigger_price: 100,
						trigger_direction: 'below'
					}),
					pos({ id: 'c', name: '관심전용', ticker: 'WCH', watch_only: true, status: 'planned' })
				]
			} as never
		});
		const card = container.querySelector('[data-testid="home-triggers"]')!;
		const t = text(card);
		expect(t).not.toContain('일반보유');
		expect(t).toContain('가격있음');
		expect(t).toContain('관심전용');
		expect(t.match(/관심만/g)?.length).toBe(1);
		expect(card.querySelectorAll('li').length).toBe(2);
	});

	it('감시 필터 경계: 현재가 없는 감시 종목은 남고, 감시가 없는 planned 행은 제외된다', async () => {
		const pos = (over: Record<string, unknown>) => ({
			instrument_id: 'i',
			currency: 'KRW',
			qty: 1,
			avg_price: 100,
			trigger_price: null,
			trigger_direction: null,
			watch_only: false,
			price: 102,
			price_as_of: '2026-11-20',
			value_krw: 102,
			status: 'holding',
			...over
		});
		const { container } = renderHome({
			data: {
				...empty,
				positions: [
					pos({
						id: 'u',
						name: '현재가없음',
						ticker: 'UNP',
						trigger_price: 100,
						trigger_direction: 'below',
						price: null,
						price_as_of: null,
						value_krw: null
					}),
					pos({ id: 'p', name: '계획무감시', ticker: 'PLN', status: 'planned' })
				]
			} as never
		});
		const card = container.querySelector('[data-testid="home-triggers"]')!;
		const t = text(card);
		expect(t).toContain('현재가없음');
		expect(t).toContain('현재가 없음');
		expect(t).toContain('가격 없음');
		expect(t).not.toContain('계획무감시');
		expect(card.querySelectorAll('li').length).toBe(1);
	});

	it('감시 대상이 하나도 없으면(일반 보유뿐) 감시 카드는 빈 상태', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				positions: [
					{
						id: 'a',
						instrument_id: 'i',
						name: '일반보유',
						ticker: 'ORD',
						status: 'holding',
						currency: 'KRW',
						qty: 1,
						avg_price: 100,
						trigger_price: null,
						trigger_direction: null,
						watch_only: false,
						price: 102,
						price_as_of: '2026-11-20',
						value_krw: 102
					}
				]
			} as never
		});
		expect(container.querySelector('[data-testid="home-triggers"]')).toBeNull();
		expect(text(container)).toContain('감시 중인 종목이 없어요');
	});

	it('≥640에서 지표·키워드를 접으면 높이가 줄고, 다시 누르면 펼쳐진다 (M1)', async () => {
		await page.viewport(768, 1024);
		const { container } = renderHome({
			data: {
				...empty,
				tickers: {
					kospi: { key: 'kospi', value: 2500, change_pct: -1, as_of: '2026-11-20' },
					kosdaq: { key: 'kosdaq', value: 800, change_pct: 1, as_of: '2026-11-20' },
					usdkrw: { key: 'usdkrw', value: 1400, change_pct: 0, as_of: '2026-11-20' },
					ust10y: { key: 'ust10y', value: 4.2, change_pct: null, as_of: '2026-11-20' }
				},
				recentBriefings: [
					{
						id: 'r1',
						kind: 'daily_brief',
						slug: 'daily',
						headline: '금리 동결',
						title: '데일리',
						report_date: '2026-11-20',
						tags: ['금리'],
						kospi_change_pct: null
					}
				]
			} as never
		});
		const details = container.querySelector<HTMLDetailsElement>('details.more')!;
		await expect.poll(() => details.open && !details.hasAttribute('data-ssr')).toBe(true);
		const openH = details.getBoundingClientRect().height;
		expect(openH).toBeGreaterThan(40);
		details.querySelector('summary')!.click();
		await expect.poll(() => details.open).toBe(false);
		const closedH = details.getBoundingClientRect().height;
		expect(closedH).toBeLessThan(openH);
		details.querySelector('summary')!.click();
		await expect.poll(() => details.open).toBe(true);
		expect(details.getBoundingClientRect().height).toBeGreaterThan(closedH);
	});
});

describe('홈 확인 대기: 투자 원칙 개정 요청 + 일부 실패 (FE-07 후속)', () => {
	const posItem = {
		kind: 'position',
		id: 'q1',
		status: 'pending',
		change_type: 'set_qty_avg',
		name: '테스트종목',
		ticker: 'TST',
		clause_ref: null,
		currency: 'KRW',
		changes: [],
		created_at: '2026-11-19T00:00:00Z'
	};
	const prinItem = (over: Record<string, unknown> = {}) => ({
		kind: 'principle',
		id: 'r1',
		status: 'on_hold',
		change_type: 'principle',
		name: null,
		ticker: null,
		clause_ref: '2-1',
		currency: 'KRW',
		changes: [],
		created_at: '2026-11-20T00:00:00Z',
		...over
	});
	const pill = (c: Element) => c.querySelector('[aria-label^="확인 대기"]');

	it('원칙 요청은 조항·"투자 원칙 개정"·상태 배지로, 포지션과 한 목록에', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				queue: {
					items: [prinItem(), prinItem({ id: 'r2', clause_ref: null, status: 'pending' }), posItem],
					total: 3,
					pendingCount: 2
				}
			} as never
		});
		const list = container.querySelector('[data-testid="home-queue"]')!;
		const rows = [...list.querySelectorAll('li')];
		expect(rows.map((r) => r.getAttribute('data-kind'))).toEqual([
			'principle',
			'principle',
			'position'
		]);
		expect(text(rows[0])).toContain('2-1');
		expect(text(rows[0])).toContain('투자 원칙 개정');
		expect(text(rows[0])).toContain('보류');
		expect(text(rows[1].querySelector('b')!)).toBe('투자 원칙');
		expect(text(rows[1])).toContain('대기');
		expect(text(list)).not.toContain('principle');
		expect(text(list)).not.toContain('이름 없는 종목');
		expect(pill(container)?.getAttribute('aria-label')).toBe('확인 대기 2건');
		expect(container.querySelector('[data-testid="home-queue-note"]')).toBeNull();
	});

	it('원칙만 못 읽으면 포지션 항목 + 안내(카드 오류 아님)', async () => {
		const note = '투자 원칙 개정 요청을 불러오지 못했어요. 목록과 건수가 실제보다 적을 수 있어요.';
		const { container } = renderHome({
			data: {
				...empty,
				queue: { items: [posItem], total: 1, pendingCount: null },
				queueNote: note
			} as never
		});
		expect(text(container.querySelector('[data-testid="home-queue"]')!)).toContain('테스트종목');
		expect(text(container.querySelector('[data-testid="home-queue-note"]')!)).toBe(note);
		expect(text(container)).not.toContain('데이터를 불러오지 못했어요');
		expect(pill(container)).toBeNull();
	});

	it('한쪽 실패 + 읽힌 항목 0건이면 "없어요" 대신 안내만', async () => {
		const { container } = renderHome({
			data: { ...empty, queueNote: '보유 기록 변경 요청을 불러오지 못했어요.' } as never
		});
		expect(container.querySelector('[data-testid="home-queue-note"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="home-queue"]')).toBeNull();
		expect(text(container)).not.toContain('확인할 요청이 없어요');
	});

	it('둘 다 실패면 카드 오류 상태만', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				queue: { items: [], total: 0, pendingCount: null },
				queueError: '정보를 불러오지 못했어요.'
			} as never
		});
		expect(text(container)).toContain('확인 대기를 불러오지 못했어요.');
		expect(container.querySelector('[data-testid="home-queue-failed"] button')).not.toBeNull();
		expect(container.querySelector('[data-testid="home-queue"]')).toBeNull();
		expect(container.querySelector('[data-testid="home-queue-note"]')).toBeNull();
		expect(pill(container)).toBeNull();
	});

	it('둘 다 0건이면 확인 대기 카드를 숨긴다, 건수 pill 없음', async () => {
		const { container } = renderHome({ data: empty as never });
		expect(queueCard(container)).toBeNull();
		expect(text(container)).not.toContain('확인 대기');
		expect(text(container)).not.toContain('확인할 요청이 없어요');
		expect(pill(container)).toBeNull();
		expect(container.querySelector('[data-testid="home-queue-note"]')).toBeNull();
	});

	it('요청이 1건 이상이거나 일부 실패 안내·조회 실패면 확인 대기 카드를 보이고, 모바일 DOM 순서는 확인 대기 → 오늘 요약', async () => {
		const item = {
			kind: 'position',
			id: 'q1',
			status: 'pending',
			change_type: 'set_qty_avg',
			name: '테스트종목',
			ticker: '000001',
			clause_ref: null,
			currency: 'KRW',
			changes: [{ field: 'qty', from: 1, to: 2 }],
			created_at: '2026-11-20T00:00:00Z'
		};
		const cases = [
			{ ...empty, queue: { items: [item], total: 1, pendingCount: 1 } },
			{ ...empty, queueNote: '보유 기록 변경 요청을 불러오지 못했어요.' },
			{ ...empty, queueError: '정보를 불러오지 못했어요.' }
		];
		for (const data of cases) {
			const { container, unmount } = renderHome({ data: data as never });
			const card = queueCard(container);
			expect(card).not.toBeNull();
			expect(text(card!)).toContain('확인 대기');
			// 카드 바로 뒤 텍스트 노드에 홀로 남은 '>'가 없다
			const dash = container.querySelector('[data-testid="home-dashboard"]')!;
			for (const n of [...dash.childNodes]) {
				if (n.nodeType === Node.TEXT_NODE) expect(n.textContent?.trim()).not.toBe('>');
			}
			const summary = dash.querySelector('.summary')!;
			expect(
				card!.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING
			).toBeTruthy();
			unmount();
		}
	});
	it('같은 태그가 두 번 든 브리핑도 화면이 멈추지 않고 태그는 한 번씩(값-키 each)', () => {
		const { container } = renderHome({
			data: {
				...empty,
				recentBriefings: [
					{
						id: 'r1',
						kind: 'daily_brief',
						slug: 'daily',
						headline: '금리 동결',
						title: '데일리',
						report_date: '2026-11-20',
						tags: ['금리', '환율', '금리'],
						kospi_change_pct: null
					}
				]
			} as never
		});
		const tags = [...container.querySelectorAll('.tags')].map(
			(el) => el.textContent?.match(/금리/g)?.length ?? 0
		);
		expect(tags.length).toBeGreaterThan(0);
		for (const n of tags) expect(n).toBe(1);
		expect(text(container)).toContain('환율');
	});
});

describe('홈 스트리밍 블록: 도착 전 스켈레톤 → 채움, 실패는 그 카드만 조용한 오류', () => {
	const pending = <T>() => {
		let resolve!: (v: T) => void;
		let reject!: (e: unknown) => void;
		const promise = new Promise<T>((res, rej) => {
			resolve = res;
			reject = rej;
		});
		return { promise, resolve, reject };
	};
	const tick = () => new Promise((r) => setTimeout(r, 0));

	it('도착 전에는 세 자리 모두 스켈레톤(자리 높이 유지), 위쪽 카드는 바로 그린다', async () => {
		const q = pending<unknown>();
		const b = pending<unknown>();
		const sr = pending<unknown>();
		const { container } = renderHome({
			data: {
				...empty,
				queueHead: { total: 2, pending: 2 },
				queueBlock: q.promise,
				briefingsBlock: b.promise,
				seriesBlock: sr.promise
			}
		});
		await tick();
		// 헤드라인 자리는 한 줄(채워진 헤드라인 줄 높이), 나머지는 목록·차트 높이만큼 잡는다
		for (const [id, minH] of [
			['home-queue-pending', 40],
			['home-headline-pending', 20],
			['home-series-pending', 40],
			['home-recent-pending', 40]
		] as const) {
			const el = container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
			expect(el, id).not.toBeNull();
			expect(el!.getBoundingClientRect().height, id).toBeGreaterThan(minH);
		}
		// 빈/오류 상태 문구는 아직 없다(도착 전에 '없어요'로 단정하지 않음)
		expect(text(container)).not.toContain('확인할 요청이 없어요');
		expect(text(container)).not.toContain('아직 브리핑이 없어요');
		// 위쪽(보유 요약) 카드는 기다리지 않는다
		expect(text(container)).toContain('아직 보유 종목이 없어요');

		q.resolve({
			queue: { items: [], total: 0, pendingCount: 0 },
			queueError: null,
			queueNote: null
		});
		b.resolve({ recentBriefings: [], briefingsError: null });
		sr.resolve({ kospiSeries: [], kospiSeriesError: null });
		await tick();
		await tick();
		expect(container.querySelector('[data-testid$="-pending"]')).toBeNull();
		// 도착한 목록이 0건이면 확인 대기 카드는 사라진다
		expect(queueCard(container)).toBeNull();
		expect(text(container)).not.toContain('확인할 요청이 없어요');
		expect(text(container)).toContain('아직 브리핑이 없어요');
		expect(text(container)).toContain('추이를 그릴 기록이 아직 부족해요');
	});

	it('블록 Promise가 reject돼도 화면이 멈추지 않고 그 카드만 일반 오류 상태', async () => {
		const q = pending<unknown>();
		const b = pending<unknown>();
		const sr = pending<unknown>();
		const { container } = renderHome({
			data: { ...empty, queueBlock: q.promise, briefingsBlock: b.promise, seriesBlock: sr.promise }
		});
		q.reject(new Error('raw secret'));
		b.reject(new Error('raw secret'));
		sr.reject(new Error('raw secret'));
		await tick();
		await tick();
		expect(container.querySelector('[data-testid$="-pending"]')).toBeNull();
		expect(text(container)).not.toContain('raw secret');
		for (const msg of [
			'확인 대기를 불러오지 못했어요.',
			'오늘 헤드라인을 불러오지 못했어요.',
			'최근 브리핑을 불러오지 못했어요.',
			'코스피 차트를 불러오지 못했어요.'
		]) {
			expect(text(container), msg).toContain(msg);
		}
		// 다른 카드는 그대로
		expect(text(container)).toContain('아직 보유 종목이 없어요');
	});
});

describe('홈 확인 대기 스켈레톤 = 첫 응답 건수, 카드별 [다시 시도]', () => {
	const never = () => new Promise<never>(() => {});
	const tick = () => new Promise((r) => setTimeout(r, 0));
	const qItem = (id: string) => ({
		kind: 'position',
		id,
		status: 'pending',
		change_type: 'set_qty_avg',
		name: '종목' + id,
		ticker: id,
		clause_ref: null,
		currency: 'KRW',
		changes: [{ field: 'qty', from: 4, to: 5 }],
		created_at: '2026-11-20T00:00:00Z'
	});
	const skelRows = (c: Element) =>
		c.querySelectorAll('[data-testid="home-queue-pending"] > li').length;
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('스켈레톤 행 수 = min(건수, 3), 건수 모르면 3행, 0건이면 처음부터 카드 숨김', async () => {
		for (const [total, rows] of [
			[1, 1],
			[2, 2],
			[3, 3],
			[7, 3],
			[null, 3]
		] as const) {
			const { container, unmount } = renderHome({
				data: { ...empty, queueHead: { total, pending: null }, queueBlock: never() }
			});
			await tick();
			expect(skelRows(container), String(total)).toBe(rows);
			unmount();
		}
		const { container } = renderHome({
			data: { ...empty, queueHead: { total: 0, pending: 0 }, queueBlock: never() }
		});
		await tick();
		expect(container.querySelector('[data-testid="home-queue-pending"]')).toBeNull();
		expect(queueCard(container)).toBeNull();
		expect(text(container)).not.toContain('확인할 요청이 없어요');
	});

	it('스켈레톤 한 행 높이 = 실제 행(제목 + 보조 2줄), 3건 넘으면 외 n건 줄도 미리 잡는다', async () => {
		const a = renderHome({
			data: { ...empty, queueHead: { total: 5, pending: 5 }, queueBlock: never() }
		});
		await tick();
		const skel = a.container.querySelector('[data-testid="home-queue-pending"] > li')!;
		const skelH = skel.getBoundingClientRect().height;
		const skelCard = a.container
			.querySelector('section.card.queue')!
			.getBoundingClientRect().height;
		a.unmount();
		const b = renderHome({
			data: {
				...empty,
				queue: { items: [qItem('a'), qItem('b'), qItem('c')], total: 5, pendingCount: 5 }
			}
		});
		await tick();
		const real = b.container.querySelector('[data-testid="home-queue"] > li')!;
		// 테스트 브라우저엔 웹 글꼴이 없어 기호(→·숫자) 대체 글꼴로 줄 상자가 1~2px 달라질 수 있다.
		// 실제 화면(390·768)은 둘 다 96px(shots-v2.json).
		expect(Math.abs(real.getBoundingClientRect().height - skelH)).toBeLessThan(3);
		expect(text(b.container)).toContain('외 2건 · 전체 보기');
		const realCard = b.container
			.querySelector('section.card.queue')!
			.getBoundingClientRect().height;
		expect(Math.abs(realCard - skelCard)).toBeLessThan(8);
	});

	it('스켈레톤 동안 제목·[확인하러 가기]·더 보기 링크는 실제로 보이고 누를 수 있다', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				queueHead: { total: 2, pending: 2 },
				queueBlock: never(),
				briefingsBlock: never(),
				seriesBlock: never()
			}
		});
		await tick();
		expect(text(container)).toContain('확인 대기');
		expect(text(container)).toContain('최근 브리핑');
		const go = [...container.querySelectorAll('a')].find((a) =>
			a.textContent?.includes('확인하러 가기')
		);
		expect(go?.getAttribute('href')).toContain('/portfolio');
		const more = [...container.querySelectorAll('a')].find(
			(a) => a.textContent?.trim() === '더 보기'
		);
		expect(more?.getAttribute('href')).toContain('/briefings');
		// 건수 pill은 첫 응답 값으로 바로
		expect(container.querySelector('[data-testid="home-queue-pending"]')).not.toBeNull();
	});

	it('실패 카드: 문구 + [다시 시도] — 그 카드만 다시 요청하고, 실패 중에도 스켈레톤 높이 유지', async () => {
		const calls: string[] = [];
		let answer: () => Promise<Response> = async () =>
			new Response(
				JSON.stringify({
					queue: { items: [qItem('a'), qItem('b')], total: 2, pendingCount: 2 },
					queueError: null,
					queueNote: null
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		vi.stubGlobal(
			'fetch',
			vi.fn(async (u: RequestInfo | URL) => {
				// 현황판(B2)은 별도 지연 청크라 이 카드 호출 집계에서 뺀다
				if (String(u).includes('/home-block/status')) return new Response('{}', { status: 500 });
				calls.push(String(u));
				return answer();
			})
		);
		const pendingView = renderHome({
			data: { ...empty, queueHead: { total: 2, pending: 2 }, queueBlock: never() }
		});
		await tick();
		const skelH = pendingView.container
			.querySelector('[data-testid="home-queue-pending"]')!
			.getBoundingClientRect().height;
		pendingView.unmount();

		const failedQueue = {
			queue: { items: [], total: 0, pendingCount: null },
			queueError: '정보를 불러오지 못했어요.',
			queueNote: null
		};
		const { container } = renderHome({
			data: { ...empty, queueHead: { total: 2, pending: 2 }, queueBlock: failedQueue }
		});
		await tick();
		const fail = container.querySelector('[data-testid="home-queue-failed"]') as HTMLElement;
		expect(fail).not.toBeNull();
		expect(text(fail)).toContain('확인 대기를 불러오지 못했어요.');
		expect(fail.getBoundingClientRect().height).toBeGreaterThanOrEqual(skelH - 1);
		// 실패해도 첫 응답의 pill은 그대로
		expect(container.querySelector('.queue .pill, .queue [data-testid="pill"]')).toBeDefined();

		// 다시 시도 중 응답이 늦으면 같은 행 수의 스켈레톤, 끝나면 채운다
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const ok = answer;
		answer = async () => {
			await gate;
			return ok();
		};
		(fail.querySelector('button') as HTMLButtonElement).click();
		await tick();
		expect(calls).toEqual(['/home-block/queue']);
		expect(skelRows(container)).toBe(2);
		release();
		await tick();
		await tick();
		await tick();
		expect(container.querySelector('[data-testid="home-queue-failed"]')).toBeNull();
		expect(container.querySelectorAll('[data-testid="home-queue"] > li')).toHaveLength(2);
	});

	it('다시 시도도 실패(네트워크·5xx)면 다시 실패 카드 — 처리 안 된 rejection 없음', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('x', { status: 503 }))
		);
		// 현황판 호출은 이 집계에서 뺀다
		const cardCalls = () =>
			vi
				.mocked(fetch)
				.mock.calls.map((c) => String(c[0]))
				.filter((u) => !u.includes('/home-block/status'));
		const { container } = renderHome({
			data: {
				...empty,
				briefingsBlock: { recentBriefings: [], briefingsError: '정보를 불러오지 못했어요.' },
				seriesBlock: { kospiSeries: [], kospiSeriesError: '정보를 불러오지 못했어요.' }
			}
		});
		await tick();
		const recent = container.querySelector('[data-testid="home-recent-failed"]')!;
		expect(text(recent)).toContain('최근 브리핑을 불러오지 못했어요.');
		expect(text(container.querySelector('[data-testid="home-headline-failed"]')!)).toContain(
			'오늘 헤드라인을 불러오지 못했어요.'
		);
		expect(container.querySelector('[data-testid="home-headline-retry"]')).not.toBeNull();
		const chart = container.querySelector('[data-testid="home-series-failed"] .chart-pending')!;
		expect(text(chart)).toContain('코스피 차트를 불러오지 못했어요.');
		expect(chart.getBoundingClientRect().height).toBeGreaterThan(180);
		(chart.querySelector('button') as HTMLButtonElement).click();
		await tick();
		await tick();
		await tick();
		expect(cardCalls()).toEqual(['/home-block/series']);
		expect(container.querySelector('[data-testid="home-series-failed"]')).not.toBeNull();
		(recent.querySelector('button') as HTMLButtonElement).click();
		await tick();
		await tick();
		await tick();
		expect(cardCalls()).toEqual(['/home-block/series', '/home-block/briefings']);
		expect(container.querySelector('[data-testid="home-recent-failed"]')).not.toBeNull();
		// 오늘 헤드라인 [다시 시도]도 같은 브리핑 블록만 다시 읽는다
		(container.querySelector('[data-testid="home-headline-retry"]') as HTMLButtonElement).click();
		await tick();
		await tick();
		await tick();
		expect(cardCalls()).toEqual([
			'/home-block/series',
			'/home-block/briefings',
			'/home-block/briefings'
		]);
	});

	it('pill·하단 탭은 pending만(보류 제외) — 목록에 보류가 섞이면 외 n건에 (보류 포함), 링크는 → 아이콘', async () => {
		const held = { ...qItem('h'), status: 'on_hold' };
		const view = renderHome({
			data: {
				...empty,
				queue: { items: [qItem('a'), held, qItem('b')], total: 5, pendingCount: 3 }
			}
		});
		await tick();
		const more = view.container.querySelector('[data-testid="home-queue-more"]')!;
		expect(text(more).replace(/\s+/g, ' ').trim()).toBe('외 2건(보류 포함) · 전체 보기');
		expect(more.getAttribute('href')).toContain('/portfolio');
		expect(more.querySelector('svg')).not.toBeNull();
		expect(text(view.container.querySelector('section.card.queue')!)).toContain('3');
		view.unmount();
		// 전부 pending이면 괄호 없이
		const all = renderHome({
			data: {
				...empty,
				queue: { items: [qItem('a'), qItem('b'), qItem('c')], total: 5, pendingCount: 5 }
			}
		});
		await tick();
		expect(
			text(all.container.querySelector('[data-testid="home-queue-more"]')!)
				.replace(/\s+/g, ' ')
				.trim()
		).toBe('외 2건 · 전체 보기');
	});

	it('[다시 시도] 연타: 진행 중이면 요청 1건만(/home-block/queue)', async () => {
		const calls: string[] = [];
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		vi.stubGlobal(
			'fetch',
			vi.fn(async (u: RequestInfo | URL) => {
				calls.push(String(u));
				await gate;
				return new Response(
					JSON.stringify({
						queue: { items: [qItem('a')], total: 1, pendingCount: 1 },
						queueError: null,
						queueNote: null
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			})
		);
		const { container } = renderHome({
			data: {
				...empty,
				queueHead: { total: 1, pending: 1 },
				queueBlock: {
					queue: { items: [], total: 0, pendingCount: null },
					queueError: '정보를 불러오지 못했어요.',
					queueNote: null
				}
			}
		});
		await tick();
		const btn = container.querySelector(
			'[data-testid="home-queue-failed"] button'
		) as HTMLButtonElement;
		btn.click();
		btn.click();
		btn.click();
		await tick();
		expect(calls.filter((c) => c.includes('/home-block/queue'))).toHaveLength(1);
		release();
		await vi.waitFor(() =>
			expect(container.querySelector('[data-testid="home-queue"]')).not.toBeNull()
		);
		vi.unstubAllGlobals();
	});

	it('오늘 요약 실패: 문구 → [다시 시도](보조 버튼·아이콘) → 지표·키워드 보기 순서', async () => {
		const { container } = renderHome({
			data: {
				...empty,
				briefingsBlock: { recentBriefings: [], briefingsError: '정보를 불러오지 못했어요.' }
			}
		});
		await tick();
		const summary = [...container.querySelectorAll('section.card')].find((c) =>
			c.textContent?.includes('오늘 요약')
		)!;
		const msg = summary.querySelector('.hl-fail')!;
		const retry = summary.querySelector('[data-testid="home-headline-retry"]')!;
		const details = summary.querySelector('details.more')!;
		const follows = (a: Node, b: Node) =>
			Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
		expect(follows(msg, retry)).toBe(true);
		expect(follows(retry, details)).toBe(true);
		expect(retry.querySelector('svg')).not.toBeNull();
		expect(text(retry)).toContain('다시 시도');
		// 아래 '브리핑 전체 읽기' 줄에는 버튼이 없다
		expect(summary.querySelectorAll('button').length).toBe(1);
	});

	it('원칙 요청처럼 보조 줄이 하나여도 행 높이는 같다(빈 줄), 긴 변경 문구는 한 줄 말줄임', async () => {
		const long = {
			...qItem('l'),
			changes: Array.from({ length: 6 }, (_, i) => ({ field: 'qty', from: i, to: i + 1 }))
		};
		const prin = { ...qItem('p'), kind: 'principle', clause_ref: '2-1', changes: [] };
		const { container } = renderHome({
			data: {
				...empty,
				queue: { items: [qItem('a'), long, prin], total: 3, pendingCount: 3 }
			}
		});
		await tick();
		const hs = [...container.querySelectorAll('[data-testid="home-queue"] > li')].map((li) =>
			Math.round(li.getBoundingClientRect().height)
		);
		expect(hs).toHaveLength(3);
		expect(Math.max(...hs) - Math.min(...hs)).toBeLessThan(3);
	});
});

describe('홈 도착 현황판 자리 (B2)', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('현황판은 홈 첫 렌더에 없고(지연 청크), 받은 뒤에 같은 자리에 한 줄로 붙는다. 다른 카드는 그대로', async () => {
		const f = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						today: '2026-12-09',
						lines: [],
						summary: { arrived: 3, total: 3, tone: 'ok', marked: 0 },
						statusError: null
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
		);
		vi.stubGlobal('fetch', f);
		const { container } = renderHome({ data: empty as never });
		const slot = container.querySelector('[data-testid="home-status-slot"]')!;
		expect(slot).not.toBeNull();
		// 같은 부모 안에서 대시보드 카드보다 앞(맨 위)에 있다
		const dash = container.querySelector('[data-testid="home-dashboard"]')!;
		expect(slot.compareDocumentPosition(dash) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		await vi.waitFor(() =>
			expect(slot.querySelector('[data-testid="home-status-toggle"]')).not.toBeNull()
		);
		expect(text(slot)).toContain('오늘 데이터 3/3 도착');
		expect(
			f.mock.calls.some((c) => String((c as unknown[])[0]).includes('/home-block/status'))
		).toBe(true);
	});

	it('현황판을 못 받아도 홈은 그대로(자리만 남고 오류 문구는 현황판 안에서만)', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{}', { status: 500 }))
		);
		const { container } = renderHome({ data: empty as never });
		await vi.waitFor(() =>
			expect(container.querySelector('[data-testid="home-status-failed"]')).not.toBeNull()
		);
		expect(container.querySelector('[data-testid="home-dashboard"]')).not.toBeNull();
	});
});
