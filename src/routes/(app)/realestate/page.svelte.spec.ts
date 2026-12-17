/**
 * FE-12 /realestate(client): 5탭 · 키 없음 폴백(네트워크 요청 없음) · 목록 대안 · 모바일 목록|지도 전환·시트 · 빈/오류 상태.
 * 키가 있는 경로(지도 상태기계)는 ComplexMap.svelte.spec.ts에서 가짜 SDK로 본다.
 */
import { DEFAULT_CRITERIA } from '$lib/realestate/criteria';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import { flushSync } from 'svelte';
import { buildComplexMapModel, type ComplexRow } from '$lib/maps/points';
import Page from './+page.svelte';

// 주소(sel·go)는 $app/state에서 읽고, 선택 동기화는 replaceState(얕은 이동)로 쓴다
const nav = vi.hoisted(() => ({
	replaceState: vi.fn<(url: string, state: unknown) => void>(),
	invalidateAll: vi.fn(async () => {}),
	goto: vi.fn(async () => {})
}));
const pageMock = vi.hoisted(() => ({
	url: new URL('http://localhost/realestate?tab=map'),
	state: {}
}));
// afterNavigate: 실제 SvelteKit처럼 마운트 직후(첫 이동 완료) 한 번 부른다
vi.mock('$app/navigation', async () => {
	const { onMount } = await import('svelte');
	return {
		...nav,
		pushState: vi.fn(),
		afterNavigate: (fn: () => void) => onMount(() => fn())
	};
});
vi.mock('$app/state', () => ({ page: pageMock }));
const at = (search: string) => {
	pageMock.url = new URL(`http://localhost/realestate${search}`);
};
beforeEach(() => {
	nav.replaceState.mockClear();
	at('?tab=map');
});

const row = (o: Partial<ComplexRow>): ComplexRow => ({
	id: '00000000-0000-4000-8000-000000000001',
	name: '샘플',
	sido: '경기도',
	sigungu: '파주시',
	address: '경기도 파주시 샘플로 1',
	lat: 37.7,
	lng: 126.73,
	households: 3042,
	built_year: 2020,
	main_type: '59㎡대',
	total_score: 78.6,
	rating: 4,
	is_target: true,
	roles: ['target'],
	...o
});
const ROWS = [
	row({ id: '00000000-0000-4000-8000-000000000001', name: '가단지' }),
	row({
		id: '00000000-0000-4000-8000-000000000002',
		name: '나단지',
		total_score: 60,
		rating: 3
	}),
	row({
		id: '00000000-0000-4000-8000-000000000003',
		name: '<b>다</b>단지',
		lat: null,
		lng: null,
		total_score: null,
		rating: null,
		is_target: false,
		roles: ['candidate']
	})
];
const data = (o: Record<string, unknown> = {}) =>
	({
		title: '부동산',
		query: { tab: 'map', c: null },
		loadedAt: '2026-11-28T12:00:00Z',
		todayKst: '2026-12-04',
		error: null,
		priceError: null,
		mapKeyId: null,
		briefs: [],
		trend: null,
		trendQuery: { src: 'reb', cad: 'weekly', metric: 'sale' },
		criteria: {
			value: DEFAULT_CRITERIA,
			isDefault: true,
			updatedAt: null,
			updatedBy: null,
			error: false
		},
		...buildComplexMapModel(ROWS, [
			{ complex_id: '00000000-0000-4000-8000-000000000001', as_of: '2026-11-04', med_price: 59600 }
		]),
		...o
	}) as never;
/** B6: 지도 탭(MapTab)은 지연 청크 — 뜰 때까지 기다린다 */
const mapReady = () =>
	vi.waitFor(() => expect(document.querySelector('.rm')).not.toBeNull(), { timeout: 5000 });
const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';

describe('FE-12 /realestate 탭', () => {
	it('탭 줄은 6탭이 모두 링크(준비 중·비활성 없음), 현재 탭만 aria-current', () => {
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const nav = document.querySelector('nav[aria-label="부동산 하위 탭"]')!;
		const links = [...nav.querySelectorAll('a')];
		expect(links.map((a) => a.textContent)).toEqual([
			'오늘 브리핑',
			'시세 동향',
			'청약',
			'관심 단지',
			'지도',
			'예산'
		]);
		expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([
			null,
			null,
			null,
			'page',
			null,
			null
		]);
		expect(links.map((a) => new URL(a.href).searchParams.get('tab'))).toEqual([
			'brief',
			'trend',
			'subs',
			'watch',
			'map',
			'budget'
		]);
		expect(nav.querySelector('[aria-disabled]')).toBeNull();
		expect(text()).not.toContain('준비 중');
		r.unmount();
	});

	it('브리핑·시세·청약 탭은 자료가 없으면 빈 상태이고 지도 코드·요청은 없다', async () => {
		for (const tab of ['brief', 'trend', 'subs']) {
			const r = render(Page, {
				data: data({ query: { tab, c: null }, items: [], located: 0, missing: 0 })
			});
			await new Promise((res) => setTimeout(res, 20));
			expect(document.querySelector('[data-testid="complex-map"]')).toBeNull();
			expect(document.querySelector('.rm')).toBeNull();
			expect(document.querySelector('script[src*="oapi.map.naver.com"]')).toBeNull();
			expect(text()).toMatch(/아직 없어요/);
			r.unmount();
		}
	});

	const BRIEFS = [
		{
			id: 'b1',
			slug: 'daily',
			title: '2026-12-01 수도권 부동산·청약 브리핑',
			headline: '새 청약 공고 없음: 11/30 이후 수도권 새 공고 없음',
			summary: '첫 줄 요약\n둘째 줄 요약',
			report_date: '2026-12-01'
		},
		{
			id: 'b2',
			slug: 'sudogwon-brief',
			title: '2026-11-26 수도권 부동산·청약 브리핑',
			headline: null,
			summary: '아르뮤제자이 2순위도 대거 미달',
			report_date: '2026-11-26'
		},
		{
			id: 'b3',
			slug: 'daily',
			title: '2026-10-30 수도권 부동산·청약 브리핑',
			headline: null,
			summary: null,
			report_date: '2026-10-30'
		}
	];

	it('오늘 브리핑 탭: 최근 1건은 헤드라인·요약, 나머지는 월별 날짜 목록(본문 없음) · 링크는 상세 경로', () => {
		const r = render(Page, {
			data: data({ query: { tab: 'brief', c: null }, items: [], briefs: BRIEFS })
		});
		const kicker = document.querySelector('[data-testid="re-brief-kicker"]')!.textContent!;
		expect(kicker).toContain('가장 최근 브리핑');
		expect(kicker).toContain('12월 1일(화)');
		// 오늘(12/04) 것이 아니면 그렇게 알려 준다
		expect(document.querySelector('[data-testid="re-brief-not-today"]')!.textContent).toContain(
			'오늘 12/4(금) 브리핑은 아직 없어요'
		);
		expect(text()).toContain('새 청약 공고 없음');
		expect(text()).toContain('첫 줄 요약');
		expect(text()).toContain('둘째 줄 요약');
		const open = document.querySelector<HTMLAnchorElement>('[data-testid="re-brief-open"]')!;
		expect(new URL(open.href).pathname).toBe('/realestate/briefs/2026-12-01/daily');
		const det = document.querySelector<HTMLAnchorElement>('[data-testid="re-brief-open-detail"]')!;
		expect(new URL(det.href).search).toBe('?mode=detail');
		const rows = [...document.querySelectorAll('[data-testid="re-brief-list"] a.row')];
		expect(rows.map((a) => new URL((a as HTMLAnchorElement).href).pathname)).toEqual([
			'/realestate/briefs/2026-11-26/sudogwon-brief',
			'/realestate/briefs/2026-10-30/daily'
		]);
		// 헤드라인 없음 → 요약 첫 줄, 둘 다 없음 → 안내 문구
		expect(rows[0].textContent).toContain('아르뮤제자이 2순위도 대거 미달');
		expect(rows[1].textContent).toContain('요약이 아직 없어요');
		expect(document.querySelector('.month-head')).not.toBeNull();
		r.unmount();
	});

	it('오늘 브리핑 탭: 최신 브리핑이 오늘 것이면 "오늘 브리핑", 안내 문구 없음', () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'brief', c: null },
				items: [],
				todayKst: '2026-12-01',
				briefs: BRIEFS
			})
		});
		expect(document.querySelector('[data-testid="re-brief-kicker"]')!.textContent).toContain(
			'오늘 브리핑'
		);
		expect(document.querySelector('[data-testid="re-brief-not-today"]')).toBeNull();
		r.unmount();
	});

	it('오늘 브리핑 탭: 오류면 일반 문구와 다시 시도(목록은 없음)', async () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'brief', c: null },
				items: [],
				briefs: [],
				error: '목록을 불러오지 못했어요.'
			})
		});
		expect(text()).toContain('부동산 브리핑을 불러오지 못했어요');
		expect(document.querySelector('[data-testid="re-brief-tab"]')).toBeNull();
		await page.getByRole('button', { name: '다시 시도하기' }).click();
		expect(nav.invalidateAll).toHaveBeenCalled();
		r.unmount();
	});

	const TREND = {
		columns: [
			{ asOf: '2026-11-23', publishedAt: '2026-11-26' },
			{ asOf: '2026-11-16', publishedAt: '2026-11-19' }
		],
		rows: [
			{ region: '서울', sido: true, cells: [0.01, 0.03] },
			{ region: '경기', sido: true, cells: [0.17, 0.21] },
			{ region: '서울 송파', sido: false, cells: [-0.5, -0.42] },
			{ region: '경기 이천', sido: false, cells: [null, -0.18] }
		],
		tiles: [
			{ region: '서울', value: 0.01, prev: 0.03 },
			{ region: '경기', value: 0.17, prev: 0.21 }
		],
		links: [{ href: 'https://example.com/a', host: 'example.com' }],
		asOf: '2026-11-23',
		publishedAt: '2026-11-26'
	};

	it('시세 동향 탭: 큰 숫자 칸 · 지역×기준일 표(최신 먼저, 빈 칸 –) · 기준일·발표일 · 출처 링크', () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'trend', c: null },
				items: [],
				trend: TREND,
				trendQuery: { src: 'reb', cad: 'weekly', metric: 'sale' }
			})
		});
		const tiles = [...document.querySelectorAll('[data-testid="re-trend-tiles"] .tile')];
		expect(tiles.map((t) => t.querySelector('.tl')!.textContent)).toEqual(['서울', '경기']);
		expect(tiles[0].querySelector('.tv')!.textContent).toBe('+0.01');
		expect(tiles[0].querySelector('.tp')!.textContent).toBe('전주 +0.03');
		const heads = [...document.querySelectorAll('[data-testid="re-trend-table"] thead th')].map(
			(t) => t.textContent
		);
		expect(heads).toEqual(['지역', '11/23', '11/16']);
		const body = [...document.querySelectorAll('[data-testid="re-trend-table"] tbody tr')].map(
			(tr) => [...tr.children].map((c) => c.textContent)
		);
		expect(body).toEqual([
			['서울', '+0.01', '+0.03'],
			['경기', '+0.17', '+0.21'],
			['서울 송파', '\u22120.50', '\u22120.42'],
			['경기 이천', '–', '\u22120.18']
		]);
		const meta = document.querySelector('[data-testid="re-trend-meta"]')!.textContent!;
		expect(meta).toContain('기준일 11/23');
		expect(meta).toContain('발표 11/26');
		expect(meta).toContain('전주 대비 변동률(%)');
		const a = document.querySelector<HTMLAnchorElement>('[data-testid="re-trend-links"] a')!;
		expect(a.getAttribute('href')).toBe('https://example.com/a');
		expect(a.rel).toContain('noopener');
		// 이모지·색 배지 없음
		expect(document.querySelector('[data-testid="re-trend-tab"] .badge')).toBeNull();
		r.unmount();
	});

	it('시세 동향 탭: 출처·주기·지표 링크는 주소로 바뀌고 현재 선택만 aria-current, 매수우위는 KB 주간에만', () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'trend', c: null },
				items: [],
				trend: TREND,
				trendQuery: { src: 'reb', cad: 'weekly', metric: 'sale' }
			})
		});
		const group = (label: string) => [
			...document.querySelectorAll<HTMLAnchorElement>(`nav[aria-label="${label}"] a`)
		];
		expect(group('출처').map((a) => a.textContent)).toEqual(['부동산원', 'KB']);
		expect(group('출처').map((a) => a.getAttribute('aria-current'))).toEqual(['true', null]);
		expect(group('지표').map((a) => a.textContent)).toEqual(['매매', '전세']);
		expect(new URL(group('출처')[1].href).search).toBe('?tab=trend&src=kb');
		expect(new URL(group('주기')[1].href).search).toBe('?tab=trend&cad=monthly');
		r.unmount();
		const r2 = render(Page, {
			data: data({
				query: { tab: 'trend', c: null },
				items: [],
				trend: TREND,
				trendQuery: { src: 'kb', cad: 'weekly', metric: 'buyer_dominance' }
			})
		});
		expect(group('지표').map((a) => a.textContent)).toEqual(['매매', '전세', '매수우위']);
		expect(document.querySelector('[data-testid="re-trend-meta"]')!.textContent).toContain(
			'100 미만이면 매도자 우위'
		);
		r2.unmount();
	});

	it('시세 동향 탭: 오류·빈 조합 상태에서도 선택 링크는 남는다', () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'trend', c: null },
				items: [],
				trend: null,
				error: '목록을 불러오지 못했어요.'
			})
		});
		expect(text()).toContain('시세 자료를 불러오지 못했어요');
		expect(document.querySelectorAll('nav[aria-label="출처"] a')).toHaveLength(2);
		r.unmount();
		const r2 = render(Page, {
			data: data({
				query: { tab: 'trend', c: null },
				items: [],
				trend: { ...TREND, rows: [], tiles: [], columns: [], links: [] }
			})
		});
		expect(text()).toContain('시세 동향 자료가 아직 없어요');
		expect(document.querySelectorAll('nav[aria-label="출처"] a')).toHaveLength(2);
		r2.unmount();
	});

	it('청약 탭은 그대로 빈 상태', () => {
		const r = render(Page, { data: data({ query: { tab: 'subs', c: null }, items: [] }) });
		expect(text()).toContain('청약 일정이 아직 없어요');
		r.unmount();
	});

	it('관심 단지 탭: 단지 카드(태블릿 2열)·지도 보기 링크, 위치 없는 단지는 지도 링크 없음', async () => {
		await page.viewport(768, 900);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const grid = document.querySelector('[data-testid="watch-cards"]') as HTMLElement;
		expect(getComputedStyle(grid).gridTemplateColumns.split(' ')).toHaveLength(2);
		expect(grid.querySelectorAll('article').length).toBeGreaterThan(0);
		const go = grid.querySelector('a[href*="tab=map&sel="]') as HTMLAnchorElement;
		expect(new URL(go.href).searchParams.get('go')).toBe('1');
		r.unmount();
		await page.viewport(414, 896);
		const r2 = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const g2 = document.querySelector('[data-testid="watch-cards"]') as HTMLElement;
		expect(getComputedStyle(g2).gridTemplateColumns.split(' ')).toHaveLength(1);
		r2.unmount();
	});
});

describe('관심 단지 카드 (사용자 제보 2026-11-29: 카드 안쪽 여백 없음)', () => {
	const cards = () => [...document.querySelectorAll('[data-testid="watch-card"]')] as HTMLElement[];

	it('안쪽 여백 20(390은 16), 격자 간격 16, 1280 3열 · 768 2열 · 390 1열', async () => {
		for (const [w, cols, pad] of [
			[1280, 3, '20px'],
			[768, 2, '20px'],
			[390, 1, '16px']
		] as const) {
			await page.viewport(w, 900);
			const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
			const grid = document.querySelector('[data-testid="watch-cards"]') as HTMLElement;
			const gs = getComputedStyle(grid);
			expect(gs.gridTemplateColumns.split(' '), `${w}`).toHaveLength(cols);
			expect(gs.rowGap).toBe('16px');
			const cs = getComputedStyle(cards()[0]);
			expect([cs.paddingTop, cs.paddingLeft], `${w}`).toEqual([pad, pad]);
			expect(cs.borderLeftWidth).toBe(cs.borderRightWidth);
			r.unmount();
		}
	});

	it('위계: 이름(title 전체)·등급 배지 한 줄, 점수|중앙값 2열 라벨, 기준일, 구분선 아래 같은 폭 44 버튼 2개', async () => {
		await page.viewport(768, 900);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const c = cards()[0];
		const name = c.querySelector('h3')!;
		expect(name.getAttribute('title')).toBe('가단지');
		expect(getComputedStyle(name).fontSize).toBe('17px');
		expect(c.querySelector('.top .gb')).toBeTruthy();
		expect([...c.querySelectorAll('.vals dt')].map((d) => d.textContent)).toEqual([
			'점수',
			'실거래 중앙값'
		]);
		expect(c.querySelector('.vals dd')?.textContent?.replace(/\s/g, '')).toBe('78.6/100');
		expect(c.querySelector('.asof')?.textContent).toBe('2026-11-04 기준');
		const btns = [...c.querySelectorAll('.acts a')] as HTMLElement[];
		expect(btns.map((b) => b.textContent?.replace('(가단지, 새 창)', '').trim())).toEqual([
			'지도에서 위치 보기',
			'네이버 지도'
		]);
		const [a, b] = btns.map((x) => x.getBoundingClientRect());
		expect(Math.round(a.width)).toBe(Math.round(b.width));
		expect(a.height).toBeGreaterThanOrEqual(44);
		expect(a.top).toBe(b.top);
		// 두 버튼이 각 칸을 꽉 채운다: (행 폭 − gap 8) ÷ 2, 내용 가운데
		const row = c.querySelector('.acts')!.getBoundingClientRect();
		expect(Math.abs(a.width - (row.width - 8) / 2)).toBeLessThan(1);
		expect(b.right).toBeCloseTo(row.right, 0);
		for (const x of btns) expect(getComputedStyle(x).justifyContent).toBe('center');
		// 지도 = 보조 채움(accent-soft 면, 회색 tonal 아님), 네이버 = 배경 없는 텍스트 버튼
		expect(btns[0].classList.contains('preset-tonal-primary')).toBe(true);
		expect(btns[0].classList.contains('preset-tonal')).toBe(false);
		expect(getComputedStyle(btns[1]).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		// 태블릿 2열 실제 카드 폭(안쪽 278)처럼 좁아져도 두 버튼 폭이 같고 글자가 넘치지 않는다
		c.style.width = '318px';
		const [na, nb] = btns.map((x) => x.getBoundingClientRect());
		expect(Math.round(na.width)).toBe(Math.round(nb.width));
		for (const x of btns) expect(x.scrollWidth).toBeLessThanOrEqual(x.clientWidth);
		c.style.width = '';
		expect(getComputedStyle(c.querySelector('.tip')!).textDecorationLine).toBe('none');
		r.unmount();
	});

	it('같은 줄 카드는 높이가 같고 액션 줄은 카드 바닥에 붙는다', async () => {
		await page.viewport(768, 900);
		const two = buildComplexMapModel(
			[
				row({ id: '00000000-0000-4000-8000-000000000011', name: '가단지' }),
				row({
					id: '00000000-0000-4000-8000-000000000012',
					name: '이름이 아주 긴 단지 이름이 아주 긴 단지 이름이 아주 긴 단지 이름이 아주 긴 단지',
					address: null
				})
			],
			[]
		);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null }, ...two }) });
		const [c1, c2] = cards();
		const [r1, r2] = [c1, c2].map((c) => c.getBoundingClientRect());
		expect(r1.top).toBe(r2.top);
		expect(r1.height).toBe(r2.height);
		for (const c of [c1, c2]) {
			const acts = c.querySelector('.acts')!.getBoundingClientRect();
			const pb = parseFloat(getComputedStyle(c).paddingBottom);
			expect(Math.round(c.getBoundingClientRect().bottom - acts.bottom - pb)).toBeLessThanOrEqual(
				1
			);
		}
		r.unmount();
	});

	it('카드 아무 곳이나 누르면 점수 근거 시트, 지도 버튼·금액은 시트를 열지 않는다(버튼 안에 컨트롤 중첩 없음)', async () => {
		await page.viewport(768, 900);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const c = cards()[0];
		const opener = c.querySelector('button.opener') as HTMLButtonElement;
		expect(opener.querySelector('a, button, [tabindex]')).toBeNull();
		// 카드 빈 곳(메타 줄 위치)을 실제로 누른다 → 늘린 층이 받는다
		const meta = c.querySelector('.meta')!.getBoundingClientRect();
		const hit = document.elementFromPoint(meta.left + 4, meta.top + 4);
		expect(hit).toBe(opener);
		const link = c.querySelector('.acts a') as HTMLElement;
		const lr = link.getBoundingClientRect();
		expect(document.elementFromPoint(lr.left + lr.width / 2, lr.top + lr.height / 2)).toBe(link);
		const money = c.querySelector('.tip') as HTMLElement;
		const mr = money.getBoundingClientRect();
		expect(document.elementFromPoint(mr.left + 2, mr.top + mr.height / 2)?.closest('.tip')).toBe(
			money
		);
		opener.click();
		flushSync();
		const sheet = document.querySelector('[data-testid="score-sheet"]');
		expect(sheet).toBeTruthy();
		const dlg = sheet!.closest('[role="dialog"]') as HTMLElement;
		expect(dlg.textContent).toContain('가단지');
		// 시트 꼬리 [지도에서 위치 보기]도 카드와 같은 보조 채움(accent-soft 면 + accent 글자) — 흰 배경에 묻히는 primary-50 아님
		const sheetMap = [...dlg.querySelectorAll('a')].find((a) =>
			a.textContent?.includes('지도에서 위치 보기')
		) as HTMLElement;
		expect(sheetMap.classList.contains('map')).toBe(true);
		// 테스트 환경엔 tokens.css가 없어 라이트 값만 심어 비교
		const tok = document.createElement('style');
		tok.textContent = ':root{--color-accent-soft:#DDF1EE;--color-accent:#0B6E67}';
		document.head.append(tok);
		const ss = getComputedStyle(sheetMap);
		const cs = getComputedStyle(link);
		expect([ss.backgroundColor, ss.color]).toEqual(['rgb(221, 241, 238)', 'rgb(11, 110, 103)']);
		expect([ss.backgroundColor, ss.color]).toEqual([cs.backgroundColor, cs.color]);
		tok.remove();
		r.unmount();
	});

	it('지도 핀의 점수 근거 보기(?c=)로 들어오면 그 단지 시트가 열려 있다', async () => {
		const r = render(Page, {
			data: data({ query: { tab: 'watch', c: '00000000-0000-4000-8000-000000000002' } })
		});
		flushSync();
		const dlg = document.querySelector('[data-testid="score-sheet"]')!.closest('[role="dialog"]');
		expect(dlg?.querySelector('h2')?.textContent).toBe('나단지');
		r.unmount();
	});
});

describe('FE-12 /realestate 지도 탭', () => {
	it('키가 없으면 안내(nokey, 다시 시도 없음) + 목록 + 행마다 네이버 링크 · SDK 요청 없음 · 화면에 키 이름 없음', async () => {
		await page.viewport(1280, 800);
		const r = render(Page, { data: data() });
		await mapReady();
		await new Promise((res) => setTimeout(res, 50));
		const box = document.querySelector('[data-testid="complex-map"]') as HTMLElement;
		expect(box.dataset.state).toBe('nokey');
		const fb = box.querySelector('[data-testid="map-fallback"]')!;
		expect(fb.getAttribute('data-reason')).toBe('nokey');
		expect(fb.querySelector('button')).toBeNull();
		expect(document.querySelector('.rm')?.getAttribute('data-fallback')).toBe('1');
		expect(document.querySelector('script[src*="oapi.map.naver.com"]')).toBeNull();
		expect(document.querySelector('link[href*="pstatic.net"]')).toBeNull();
		expect(
			performance.getEntriesByType('resource').some((e) => e.name.includes('map.naver.com'))
		).toBe(false);
		expect(document.querySelector('[data-testid="map-fallback"] .t')?.textContent).toBe(
			'지도를 불러오지 못했어요'
		);
		expect(text()).toContain('지도 연결 설정이 끝나지 않아 이 자리의 지도를 열 수 없어요');
		expect(text()).not.toContain('관리자');
		expect(document.querySelector('a[href="#re-list"]')?.textContent).toBe(
			'지도 건너뛰고 단지 목록으로'
		);
		const rowLinks = document.querySelectorAll(
			'[data-testid="complex-list"] a[href^="https://map.naver.com/p/search/"]'
		);
		expect(rowLinks).toHaveLength(2);
		expect(text()).not.toMatch(/PUBLIC_|ncpKeyId|Client ID|navermap/);
		r.unmount();
	});

	it('목록: 위치 있는 단지만 등급·점수 순, 위치 없는 단지는 접힌 목록(이름+네이버 링크), 처음엔 아무것도 안 고름', async () => {
		const r = render(Page, { data: data() });
		await mapReady();
		expect(
			document.querySelector('[data-testid="re-asof"]')?.textContent?.replace(/\s+/g, ' ')
		).toMatch(/지도 2곳 ?· 위치 정보 없음 1곳/);
		expect(text()).toContain('2026-11-04 기준');
		const btns = [
			...document.querySelectorAll('[data-testid="complex-list"] button')
		] as HTMLButtonElement[];
		expect(btns.map((b) => b.getAttribute('aria-label')?.split(',')[0])).toEqual([
			'가단지',
			'나단지'
		]);
		expect(btns.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
		const nogeo = document.querySelector('[data-testid="complex-nogeo"]') as HTMLDetailsElement;
		expect(nogeo.open).toBe(false);
		expect(nogeo.querySelector('summary')?.textContent).toContain('위치 정보가 없는 단지 1곳');
		expect(nogeo.textContent).toContain('지도에는 찍지 않았어요. 이름으로 찾아볼 수 있어요.');
		// DB 문자열은 텍스트로만(태그로 해석하지 않음)
		expect(document.querySelector('[data-testid="complex-nogeo"] b')).toBeNull();
		expect(nogeo.textContent).toContain('<b>다</b>단지');
		const a = nogeo.querySelector('a') as HTMLAnchorElement;
		expect(a.href.startsWith('https://map.naver.com/p/search/')).toBe(true);
		expect(a.target).toBe('_blank');
		expect(a.rel).toContain('noopener');
		expect(a.rel).toContain('noreferrer');
		r.unmount();
	});

	it('등급 범례: 끄면 목록이 줄고(aria-pressed·안내), 전부 끄면 [모든 등급 켜기]', async () => {
		const r = render(Page, { data: data() });
		await mapReady();
		const chips = [...document.querySelectorAll('.rm-lc')] as HTMLButtonElement[];
		expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual([
			'최우선 1곳 표시',
			'일반 1곳 표시'
		]);
		chips[0].click();
		flushSync();
		expect(chips[0].getAttribute('aria-pressed')).toBe('false');
		expect(document.querySelectorAll('[data-testid="complex-list"] button')).toHaveLength(1);
		expect(document.querySelector('.rm-live')?.textContent).toContain(
			'최우선 단지 숨김. 지금 1곳이 보여요.'
		);
		chips[1].click();
		flushSync();
		expect(document.querySelectorAll('[data-testid="complex-list"] button')).toHaveLength(0);
		expect(text()).toContain('보이는 단지가 없어요');
		const all = [...document.querySelectorAll('button')].find((b) =>
			b.textContent?.includes('모든 등급 켜기')
		)!;
		all.click();
		flushSync();
		expect(document.querySelectorAll('[data-testid="complex-list"] button')).toHaveLength(2);
		r.unmount();
	});

	it('주소의 c로 처음 고를 단지를 정한다', async () => {
		const r = render(Page, {
			data: data({ query: { tab: 'map', c: '00000000-0000-4000-8000-000000000002' } })
		});
		await mapReady();
		const pressed = document.querySelector('[data-testid="complex-list"] [aria-pressed="true"]');
		expect(pressed?.getAttribute('aria-label')).toContain('나단지');
		r.unmount();
	});

	it('빈 상태 · 오류 상태 · 가격만 실패하면 배너', () => {
		let r = render(Page, {
			data: data({ items: [], located: 0, missing: 0, priceAsOf: null })
		});
		expect(text()).toContain('지도에 표시할 단지가 없어요');
		r.unmount();
		r = render(Page, {
			data: data({ error: '목록을 불러오지 못했어요.', items: [], located: 0, missing: 0 })
		});
		expect(text()).toContain('부동산 자료를 불러오지 못했어요');
		r.unmount();
		r = render(Page, { data: data({ priceError: '정보를 불러오지 못했어요.' }) });
		expect(text()).toContain('가격 자료를 불러오지 못해 가격 없이 보여요');
		r.unmount();
	});

	it('위치 있는 단지가 하나도 없으면 안내 카드 + 위치 없는 단지 목록이 펼쳐진 채', async () => {
		const nogeoRows = ROWS.slice(2);
		const r = render(Page, {
			data: data({ ...buildComplexMapModel(nogeoRows, []), mapKeyId: 'placeholderKey01' })
		});
		await mapReady();
		expect(text()).toContain('지도에 표시할 단지가 없어요');
		expect(text()).toContain('위치가 없는 단지는 아래 목록에서 이름으로 볼 수 있어요.');
		expect(
			(document.querySelector('[data-testid="complex-nogeo"]') as HTMLDetailsElement).open
		).toBe(true);
		expect(document.querySelector('.rm a[href*="tab=watch"]')?.textContent).toBe('관심 단지 보기');
		r.unmount();
	});
});

describe('FE-12 /realestate 모바일 목록|지도 전환·시트', () => {
	it('전환 버튼(aria-pressed)이 면을 바꾸고, 지도 모드에서만 페이지 스크롤을 잠근다', async () => {
		await page.viewport(414, 896);
		// 키가 있어도 SDK는 이 시험의 대상이 아니다: 청크·SDK가 오기 전(로딩 면)까지의 전환만 본다
		const r = render(Page, { data: data({ mapKeyId: 'placeholderKey01' }) });
		await mapReady();
		const rm = document.querySelector('.rm') as HTMLElement;
		const seg = [...document.querySelectorAll('.rm-seg button')] as HTMLButtonElement[];
		expect(seg.map((b) => b.textContent?.trim())).toEqual(['목록', '지도']);
		expect(rm.dataset.view).toBe('map');
		expect(seg.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
		expect(document.documentElement.classList.contains('rm-lock')).toBe(true);
		for (const b of seg) expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		seg[0].click();
		flushSync();
		expect(rm.dataset.view).toBe('list');
		expect(seg.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
		expect(document.documentElement.classList.contains('rm-lock')).toBe(false);
		expect(getComputedStyle(document.querySelector('.rm-mapcol')!).display).toBe('none');
		seg[1].click();
		flushSync();
		expect(document.documentElement.classList.contains('rm-lock')).toBe(true);
		expect(getComputedStyle(document.querySelector('.rm-mapcol')!).position).toBe('fixed');
		r.unmount();
		expect(document.documentElement.classList.contains('rm-lock')).toBe(false);
	});

	it('범례 버튼은 aria-expanded로 패널을 열고 접는다', async () => {
		await page.viewport(414, 896);
		const r = render(Page, { data: data() });
		await mapReady();
		const btn = document.querySelector('.rm-legbtn') as HTMLButtonElement;
		expect(btn.getAttribute('aria-expanded')).toBe('false');
		expect(btn.textContent).toContain('2/2');
		btn.click();
		flushSync();
		expect(btn.getAttribute('aria-expanded')).toBe('true');
		expect(document.querySelector('.rm')?.getAttribute('data-legend')).toBe('open');
		r.unmount();
	});

	it('목록 행을 누르면 바텀시트(모달·본문·꼬리 [점수 근거 보기]), 닫으면 시트가 사라진다', async () => {
		(globalThis as { __mwSheetGhost?: boolean }).__mwSheetGhost = true;
		await page.viewport(414, 896);
		const r = render(Page, { data: data() });
		await mapReady();
		const row = document.querySelector('[data-testid="complex-list"] button') as HTMLButtonElement;
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		row.click();
		flushSync();
		await new Promise((res) => setTimeout(res, 50));
		const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
		expect(dlg).not.toBeNull();
		expect(dlg.getAttribute('aria-modal')).toBe('true');
		expect(dlg.textContent).toContain('가단지');
		expect(dlg.textContent).toContain('실거래 중앙값');
		expect(dlg.querySelector('a[href*="tab=watch"]')?.textContent).toBe('점수 근거 보기');
		expect(row.getAttribute('aria-pressed')).toBe('true');
		expect(document.querySelector('.rm-live')?.textContent).toContain('정보 시트가 열렸어요');
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		flushSync();
		await new Promise((res) => setTimeout(res, 50));
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		// PPMB-50: 처음부터 열린 시트도 닫힘 전환 — 겉모습 복제(읽기·포커스 없음)가 open 없이 잠깐 남았다 사라진다
		const ghost = document.querySelector('.sheet-ghost');
		expect(ghost).not.toBeNull();
		expect(ghost!.querySelector('.sheet')!.classList.contains('open')).toBe(false);
		expect(ghost!.getAttribute('aria-hidden')).toBe('true');
		expect(ghost!.querySelector('[role], [id], [data-testid]')).toBeNull();
		await vi.waitFor(() => expect(document.querySelector('.sheet-ghost')).toBeNull(), {
			timeout: 1500
		});
		(globalThis as { __mwSheetGhost?: boolean }).__mwSheetGhost = false;
		r.unmount();
	});
});

describe('지도 → 관심 단지 카드 도착(v1.7.9 §25-A)', () => {
	const ID2 = '00000000-0000-4000-8000-000000000002';
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
	const cardOf = (id: string) =>
		document.querySelector(`#w-${id} [data-testid="watch-card"]`) as HTMLElement;
	const liveText = () =>
		[...document.querySelectorAll('[role="status"][aria-live="polite"]')]
			.map((e) => e.textContent)
			.join('|');

	it('?sel=&go=1: 카드 가운데로 스크롤·제목 포커스·지속 선택(윤곽·틴트·칩·aria-current)·안내, 주소의 go는 지운다', async () => {
		await page.viewport(768, 500);
		const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
		at(`?tab=watch&sel=${ID2}&go=1`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		await sleep(50);
		flushSync();
		const card = cardOf(ID2);
		expect(spy).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
		expect(spy.mock.contexts.at(-1)).toBe(document.getElementById(`w-${ID2}`));
		expect(card.getAttribute('aria-current')).toBe('true');
		expect(card.querySelector('.picked')?.textContent).toBe('지도에서 선택');
		expect(document.activeElement).toBe(card.querySelector('h3'));
		expect(liveText()).toContain('나단지 선택됨');
		expect(nav.replaceState).toHaveBeenLastCalledWith(
			`/realestate?tab=watch&sel=${ID2}`,
			expect.anything()
		);
		// 테스트 환경엔 tokens.css가 없어 라이트 값만 심는다
		const tok = document.createElement('style');
		tok.textContent =
			':root{--color-accent:#0B6E67;--color-accent-soft:#DDF1EE;--color-surface:#FFFFFF}';
		document.head.append(tok);
		const cs = getComputedStyle(card);
		expect([cs.outlineStyle, cs.outlineWidth, cs.outlineOffset]).toEqual(['solid', '2px', '-1px']);
		// 다른 카드는 선택 표시가 없고, 윤곽(outline)이라 크기가 같다
		const other = document.querySelector(
			'[data-testid="watch-card"]:not([aria-current])'
		) as HTMLElement;
		expect(other.querySelector('.picked')).toBeNull();
		expect(card.getBoundingClientRect().width).toBe(other.getBoundingClientRect().width);
		expect(cs.backgroundColor).not.toBe(getComputedStyle(other).backgroundColor);
		// 스크롤이 끝나면 하이라이트 1회(1.2s)
		await sleep(800);
		flushSync();
		expect(card.classList.contains('arrive')).toBe(true);
		expect(getComputedStyle(card).animationName).toContain('sel-arrive');
		expect(getComputedStyle(card).animationDuration).toBe('1.2s');
		expect(getComputedStyle(card).animationIterationCount).toBe('1');
		tok.remove();
		spy.mockRestore();
		r.unmount();
	});

	it('reduced-motion이면 즉시 점프하고 하이라이트 페이드 없이 최종 상태만', async () => {
		await page.viewport(768, 500);
		const real = window.matchMedia.bind(window);
		const mm = vi
			.spyOn(window, 'matchMedia')
			.mockImplementation((q: string) =>
				q.includes('prefers-reduced-motion')
					? ({ ...real(q), matches: true, media: q } as MediaQueryList)
					: real(q)
			);
		const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
		at(`?tab=watch&sel=${ID2}&go=1`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		await sleep(800);
		flushSync();
		expect(spy).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
		expect(cardOf(ID2).getAttribute('aria-current')).toBe('true');
		expect(cardOf(ID2).classList.contains('arrive')).toBe(false);
		spy.mockRestore();
		mm.mockRestore();
		r.unmount();
	});

	it('go 없이 sel만(탭을 바꿔 선택 유지): 선택만 보이고 스크롤·포커스·주소 변경 없음 · Esc로 해제', async () => {
		await page.viewport(768, 900);
		const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
		at(`?tab=watch&sel=${ID2}`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		await sleep(50);
		flushSync();
		expect(cardOf(ID2).getAttribute('aria-current')).toBe('true');
		expect(spy).not.toHaveBeenCalled();
		expect(nav.replaceState).not.toHaveBeenCalled();
		expect(document.activeElement?.closest('[data-testid="watch-card"]')).toBeNull();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		flushSync();
		expect(cardOf(ID2).getAttribute('aria-current')).toBeNull();
		expect(cardOf(ID2).querySelector('.picked')).toBeNull();
		expect(nav.replaceState).toHaveBeenLastCalledWith('/realestate?tab=watch', expect.anything());
		expect(liveText()).toContain('나단지 선택 해제');
		spy.mockRestore();
		r.unmount();
	});

	it('선택된 카드를 다시 탭하면 점수 시트만 열고 선택은 유지 — 시트를 Esc로 닫아도 선택이 남는다(검수 ②)', async () => {
		await page.viewport(768, 900);
		at(`?tab=watch&sel=${ID2}`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		flushSync();
		(cardOf(ID2).querySelector('button.opener') as HTMLElement).click();
		flushSync();
		expect(document.querySelector('[data-testid="score-sheet"]')).not.toBeNull();
		expect(cardOf(ID2).getAttribute('aria-current')).toBe('true');
		expect(nav.replaceState).not.toHaveBeenCalled();
		// 시트의 Esc는 시트만 닫는다(선택 해제로 번지지 않음)
		const dlg = document.querySelector('.sheet-root .sheet.open[role="dialog"]') as HTMLElement;
		dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		flushSync();
		await sleep(400);
		flushSync();
		expect(document.querySelector('.sheet-root .sheet.open')).toBeNull();
		expect(cardOf(ID2).getAttribute('aria-current')).toBe('true');
		expect(cardOf(ID2).querySelector('.picked')?.textContent).toBe('지도에서 선택');
		// 시트가 닫힌 뒤의 Esc는 선택 해제
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		flushSync();
		expect(cardOf(ID2).getAttribute('aria-current')).toBeNull();
		r.unmount();
	});

	it('선택 카드의 키보드 포커스 링은 선택 윤곽 바깥: offset 3px·--color-focus, 선택 윤곽은 안쪽 2px로 남음(재검수 Nit)', async () => {
		await page.viewport(768, 900);
		const tok = document.createElement('style');
		tok.textContent =
			':root{--color-accent:#0B6E67;--color-accent-soft:#DDF1EE;--color-surface:#FFFFFF;--color-focus:#123456}';
		document.head.append(tok);
		at(`?tab=watch&sel=${ID2}`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		flushSync();
		await userEvent.click(cardOf(ID2).querySelector('button.opener') as HTMLElement);
		await sleep(300);
		// 키보드 Esc로 시트를 닫으면 포커스가 카드 버튼으로 돌아온다(focus-visible)
		await userEvent.keyboard('{Escape}');
		await sleep(400);
		flushSync();
		const card = cardOf(ID2);
		expect(document.activeElement).toBe(card.querySelector('button.opener'));
		expect(card.querySelector('button.opener')!.matches(':focus-visible')).toBe(true);
		expect(card.getAttribute('aria-current')).toBe('true');
		const cs = getComputedStyle(card);
		expect([cs.outlineStyle, cs.outlineWidth, cs.outlineOffset, cs.outlineColor]).toEqual([
			'solid',
			'2px',
			'3px',
			'rgb(18, 52, 86)'
		]);
		expect(cs.boxShadow).toContain('inset');
		expect(cs.boxShadow).toContain('rgb(11, 110, 103)');
		tok.remove();
		r.unmount();
	});

	it('다른 카드를 누르면 이전 지속 선택은 풀린다', async () => {
		await page.viewport(768, 900);
		at(`?tab=watch&sel=${ID2}`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		flushSync();
		const other = document.querySelector(
			'[data-testid="watch-card"]:not([aria-current]) button.opener'
		) as HTMLElement;
		other.click();
		flushSync();
		expect(cardOf(ID2).getAttribute('aria-current')).toBeNull();
		expect(document.querySelectorAll('[data-testid="watch-card"][aria-current]')).toHaveLength(0);
		r.unmount();
	});

	it('틴트 값: 라이트 지속 5%·도착 16%, 다크 6%·18% · 선택 카드 안 [지도에서 위치 보기]는 면 + 1px accent 테두리', async () => {
		await page.viewport(768, 900);
		at(`?tab=watch&sel=${ID2}`);
		const tok = document.createElement('style');
		tok.textContent =
			':root{--color-accent:#0B6E67;--color-accent-soft:#DDF1EE;--color-surface:#FFFFFF}' +
			":root[data-theme='dark']{--color-accent:#4FC4B8;--color-accent-soft:#12332F;--color-surface:#161B22}";
		document.head.append(tok);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		flushSync();
		const card = cardOf(ID2);
		const list = card.closest('.re-cards') as HTMLElement;
		// color-mix 결과를 같은 식의 기준 요소와 비교(브라우저의 색 표기와 무관)
		const mix = (accent: string, pct: number, surface: string) => {
			const ref = document.createElement('div');
			ref.style.background = `color-mix(in srgb, ${accent} ${pct}%, ${surface})`;
			document.body.append(ref);
			const v = getComputedStyle(ref).backgroundColor;
			ref.remove();
			return v;
		};
		const root = document.documentElement;
		root.dataset.theme = 'light';
		const ls = getComputedStyle(list);
		expect(ls.getPropertyValue('--sel-tint-pct').trim()).toBe('5%');
		expect(ls.getPropertyValue('--sel-tint-arrive-pct').trim()).toBe('16%');
		expect(getComputedStyle(card).backgroundColor).toBe(mix('#0B6E67', 5, '#FFFFFF'));
		const btn = card.querySelector('a.map') as HTMLElement;
		const bs = getComputedStyle(btn);
		expect(bs.backgroundColor).toBe('rgb(255, 255, 255)');
		expect([bs.borderTopStyle, bs.borderTopWidth, bs.borderTopColor]).toEqual([
			'solid',
			'1px',
			'rgb(11, 110, 103)'
		]);
		expect(btn.getBoundingClientRect().height).toBe(44);
		// 선택 안 된 카드의 버튼은 기존 tonal 면 그대로
		const otherBtn = document.querySelector(
			'[data-testid="watch-card"]:not([aria-current]) a.map'
		) as HTMLElement;
		expect(getComputedStyle(otherBtn).backgroundColor).toBe('rgb(221, 241, 238)');
		expect(getComputedStyle(otherBtn).borderTopWidth).toBe('0px');
		root.dataset.theme = 'dark';
		const ds = getComputedStyle(list);
		expect(ds.getPropertyValue('--sel-tint-pct').trim()).toBe('6%');
		expect(ds.getPropertyValue('--sel-tint-arrive-pct').trim()).toBe('18%');
		expect(getComputedStyle(card).backgroundColor).toBe(mix('#4FC4B8', 6, '#161B22'));
		delete root.dataset.theme;
		tok.remove();
		r.unmount();
	});

	it('하위 탭 링크는 단지 탭(관심 단지·지도)끼리 선택(sel)을 이어 간다', async () => {
		at(`?tab=watch&sel=${ID2}`);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const links = [...document.querySelectorAll('.subnav a')] as HTMLAnchorElement[];
		const sel = (t: string) =>
			new URL(links.find((a) => new URL(a.href).searchParams.get('tab') === t)!.href).searchParams;
		expect(sel('map').get('sel')).toBe(ID2);
		expect(sel('watch').get('sel')).toBe(ID2);
		expect(sel('map').get('go')).toBeNull();
		expect(sel('brief').get('sel')).toBeNull();
		r.unmount();
	});
});

describe('B6 /realestate 예산 탭', () => {
	it('예산 탭은 지연 청크로 뜨고, 서버가 준 후보를 보여 준다', async () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'budget', c: null },
				items: [],
				budget: {
					hh: null,
					hhState: 'missing',
					candidates: [
						{
							id: 'z1',
							name: '예산단지',
							region: '경기도 파주시',
							households: 900,
							medMan: 30000,
							askMan: null,
							priceAsOf: '2026-12-01'
						}
					],
					candError: null,
					priceAsOf: '2026-12-01'
				}
			})
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="budget-tab"]')).not.toBeNull()
		);
		expect(text()).toContain('가정 기반 · 예상');
		expect(text()).toContain('예산단지');
		const nav = document.querySelector('nav[aria-label="부동산 하위 탭"]')!;
		expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('예산');
		r.unmount();
	});
});

describe('B6 이월 Nit(B7): 탭 줄·지연 탭', () => {
	it('390에서 여섯 번째 탭 "예산"까지 잘리지 않고 한 줄에 보인다(높이 44 유지)', async () => {
		await page.viewport(390, 800);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		const nav = document.querySelector('nav[aria-label="부동산 하위 탭"]') as HTMLElement;
		const links = [...nav.querySelectorAll('a')] as HTMLElement[];
		const box = nav.getBoundingClientRect();
		const last = links[5].getBoundingClientRect();
		expect(links[5].textContent).toBe('예산');
		expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth);
		expect(last.right).toBeLessThanOrEqual(box.right + 0.5);
		for (const a of links) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(new Set(links.map((a) => Math.round(a.getBoundingClientRect().top))).size).toBe(1);
		r.unmount();
		await page.viewport(1280, 800);
	});
	it('지연 탭은 받는 동안 스켈레톤(role=status) 자리를 두고, 링크에 포커스하면 청크를 미리 받는다', async () => {
		const r = render(Page, {
			data: data({
				query: { tab: 'budget', c: null },
				items: [],
				budget: {
					hh: null,
					hhState: 'missing',
					candidates: [],
					candError: null,
					priceAsOf: null
				}
			})
		});
		// 첫 그림: 청크가 오기 전에는 스켈레톤이 패널 자리에 있다(빈칸 아님)
		const first = document.querySelector('.re-panel [data-testid="tab-loading"]');
		const ready = document.querySelector('[data-testid="budget-tab"]');
		expect(first !== null || ready !== null).toBe(true);
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="budget-tab"]')).not.toBeNull()
		);
		expect(document.querySelector('.re-panel [data-testid="tab-loading"]')).toBeNull();
		// 미리 받기: 지도 링크에 포커스 → 청크 요청(지도 SDK 요청은 없음)
		const mapLink = [...document.querySelectorAll('.subnav a')].find(
			(a) => a.textContent === '지도'
		) as HTMLAnchorElement;
		const seen = performance.getEntriesByType('resource').length;
		mapLink.focus();
		await vi.waitFor(() =>
			expect(
				performance.getEntriesByType('resource').some((e) => /MapTab\.svelte/.test(e.name))
			).toBe(true)
		);
		// 이번 포커스로 새로 생긴 요청만 본다(앞선 테스트가 남긴 항목과 섞이지 않게)
		expect(
			performance
				.getEntriesByType('resource')
				.slice(seen)
				.some((e) => /oapi\.map\.naver|openapi\.map/.test(e.name))
		).toBe(false);
		r.unmount();
	});

	it('R1 Nit 8: 가능 표시의 계산 시점은 "예상 · n일 전 예산 탭 계산"처럼 구분자 앞뒤에 공백이 있다', async () => {
		localStorage.setItem(
			'mowa.re.budget.can.v1',
			JSON.stringify({
				at: Date.now() - 2 * 86_400_000,
				ids: ['00000000-0000-4000-8000-000000000001']
			})
		);
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="budget-can-age"]')).not.toBeNull()
		);
		const t = document
			.querySelector('[data-testid="budget-can"]')!
			.textContent!.replace(/\s+/g, ' ');
		expect(t).toContain('예상 · ');
		expect(t).toMatch(/예상 · \d+일 전 예산 탭 계산/);
		localStorage.removeItem('mowa.re.budget.can.v1');
		r.unmount();
	});

	it('B10: 예산 입력이 남아 있으면 관심 단지 탭이 예산 탭을 열지 않고도 지금 가격으로 "가능"을 가른다', async () => {
		localStorage.setItem(
			'mowa.re.budget.can.v1',
			JSON.stringify({
				at: Date.now() - 2 * 86_400_000,
				ids: [],
				p: {
					own: 30000,
					mode: 'ltv',
					ltv: 0.5,
					loanFixed: 0,
					payCap: null,
					cost: 0.02,
					basis: 'med'
				}
			})
		);
		// 샘플 데이터의 중위가는 59,600만 원: 필요한 자기자금 0.52 × 59,600 = 30,992 > 30,000 → 아직 아님
		const r = render(Page, { data: data({ query: { tab: 'watch', c: null } }) });
		await vi.waitFor(() => expect(text()).toContain('가단지'));
		await new Promise((res) => setTimeout(res, 50));
		expect(document.querySelector('[data-testid="budget-can"]')).toBeNull();
		r.unmount();
		// 가격이 내린 새 자료(57,000만 원 → 29,640 ≤ 30,000)면 같은 저장값으로 가능
		const r2 = render(Page, {
			data: data({
				query: { tab: 'watch', c: null },
				...buildComplexMapModel(ROWS, [
					{
						complex_id: '00000000-0000-4000-8000-000000000001',
						as_of: '2026-11-20',
						med_price: 57000
					}
				])
			})
		});
		await vi.waitFor(() =>
			expect(document.querySelector('[data-testid="budget-can"]')).not.toBeNull()
		);
		const t = document
			.querySelector('[data-testid="budget-can"]')!
			.textContent!.replace(/\s+/g, ' ');
		expect(t).toMatch(/예상 · 2일 전 예산 입력 기준/);
		localStorage.removeItem('mowa.re.budget.can.v1');
		r2.unmount();
	});
});
