import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import RealizedPnl from './RealizedPnl.svelte';
import type { RealizedPayload } from '$lib/portfolio/performance';

const payload = (over: Partial<RealizedPayload> = {}): RealizedPayload => ({
	counted: 4,
	missingAvg: 1,
	wins: 3,
	winRate: 0.75,
	totalKrw: 250_000,
	usd: { pnl: 130, n: 2 },
	noFx: 1,
	estFx: 0,
	invalid: 0,
	months: [
		{ month: '2026-11', krw: -50_000, n: 1 },
		{ month: '2026-12', krw: 300_000, n: 3 }
	],
	stocks: [
		{
			instrument_id: 'i1',
			ticker: '005930',
			name: '삼성전자',
			n: 2,
			wins: 1,
			krw: 110_000,
			usd: 0,
			usdN: 0,
			noFx: 0
		},
		{
			instrument_id: 'i2',
			ticker: 'GOOGL',
			name: '알파벳',
			n: 2,
			wins: 2,
			krw: 140_000,
			usd: 130,
			usdN: 2,
			noFx: 1
		}
	],
	...over
});
const reply = (realized: RealizedPayload) =>
	(async () =>
		new Response(
			JSON.stringify({ ok: true, part: 'realized', realized })
		)) as unknown as typeof fetch;

describe('RealizedPnl', () => {
	it('매도 일지가 없으면 빈 상태 문구', async () => {
		const { container } = render(RealizedPnl, {
			fetchFn: reply(
				payload({
					counted: 0,
					missingAvg: 0,
					wins: 0,
					winRate: null,
					totalKrw: 0,
					months: [],
					stocks: [],
					usd: { pnl: 0, n: 0 },
					noFx: 0
				})
			)
		});
		await expect
			.poll(() => container.querySelector('[data-testid="realized-empty"]')?.textContent)
			.toContain('매도 일지가 쌓이면 보여요');
	});

	it('평균 단가 없는 매도만 있으면 빈 상태 + 건수 안내', async () => {
		const { container } = render(RealizedPnl, {
			fetchFn: reply(
				payload({
					counted: 0,
					missingAvg: 3,
					wins: 0,
					winRate: null,
					totalKrw: 0,
					months: [],
					stocks: [],
					usd: { pnl: 0, n: 0 },
					noFx: 0
				})
			)
		});
		await expect
			.poll(() => container.querySelector('[data-testid="realized-empty"]')?.textContent)
			.toContain('평균 단가가 없는 매도 3건');
	});

	it('합계·승률·종목표: 이익 빨강, 손실 파랑, 환산 불가는 따로 안내', async () => {
		const { container } = render(RealizedPnl, { fetchFn: reply(payload()) });
		await expect.poll(() => container.querySelector('.head .big')).not.toBeNull();
		const bigs = [...container.querySelectorAll('.head .big')];
		expect(bigs[0].classList.contains('mw-up')).toBe(true);
		expect(bigs[0].textContent).toContain('+25');
		expect(bigs[1].textContent).toBe('75%');
		expect(container.querySelector('.head')?.textContent).toContain('3승 1패');
		expect(container.querySelector('.head')?.textContent).toContain('1건은 원화 환산 불가');
		const rows = [...container.querySelectorAll('.stocks tbody tr')];
		expect(rows).toHaveLength(2);
		expect(rows[1].textContent).toContain('환산 불가 1건');
		expect(rows[1].textContent).toContain('달러 +$130');
		const note = container.querySelector('p.note')?.textContent ?? '';
		expect(note).toContain('세금·수수료는 빼지 않았어요');
		expect(note).toContain('평균 단가가 없는 매도 1건은 계산에서 뺐어요');
	});

	it('손실 합계는 파랑', async () => {
		const { container } = render(RealizedPnl, {
			fetchFn: reply(payload({ totalKrw: -80_000, usd: { pnl: 0, n: 0 }, noFx: 0 }))
		});
		await expect.poll(() => container.querySelector('.head .big')).not.toBeNull();
		expect(container.querySelector('.head .big')?.classList.contains('mw-down')).toBe(true);
	});

	it('읽기 실패면 안내 + 다시 시도로 복구', async () => {
		let n = 0;
		const fetchFn = (async () =>
			++n === 1
				? new Response('{}', { status: 503 })
				: new Response(
						JSON.stringify({ ok: true, part: 'realized', realized: payload() })
					)) as unknown as typeof fetch;
		const { container } = render(RealizedPnl, { fetchFn });
		await expect
			.poll(() => container.querySelector('[role="alert"]')?.textContent)
			.toContain('불러오지 못했어요');
		(container.querySelector('[role="alert"] button') as HTMLButtonElement).click();
		await expect.poll(() => container.querySelector('.head .big')).not.toBeNull();
		expect(n).toBe(2);
	});

	it('응답 모양이 이상하면 실패로 본다', async () => {
		const fetchFn = vi.fn(async () => new Response(JSON.stringify({ ok: true, part: 'bench' })));
		const { container } = render(RealizedPnl, { fetchFn: fetchFn as unknown as typeof fetch });
		await expect.poll(() => container.querySelector('[role="alert"]')).not.toBeNull();
	});

	it('B5 리뷰 Nit: $0.50 미만 달러 손익도 색 · 승률 줄 가운뎃점 공백 · 잘못된 매도 제외 n건', async () => {
		const { container } = render(RealizedPnl, {
			fetchFn: reply(
				payload({
					wins: 1,
					counted: 2,
					winRate: 0.5,
					usd: { pnl: 0.3, n: 1 },
					invalid: 2,
					estFx: 1,
					stocks: [
						{
							instrument_id: 'i2',
							ticker: 'SGOV',
							name: 'SGOV',
							n: 1,
							wins: 1,
							krw: 0,
							usd: -0.2,
							usdN: 1,
							noFx: 1
						}
					]
				})
			)
		});
		await expect.poll(() => container.querySelector('.head .big')).not.toBeNull();
		const bigs = [...container.querySelectorAll('.head .big')];
		expect(bigs[2].classList.contains('mw-up')).toBe(true);
		expect(container.querySelector('.stocks .usd')?.classList.contains('mw-down')).toBe(true);
		expect(container.querySelector('[data-testid="win-line"]')?.textContent).toBe(
			'1승 1패 · 이익 매도 / 전체 2건'
		);
		const note = container.querySelector('p.note:last-of-type')?.textContent ?? '';
		expect(note).toContain('가격·수량·통화가 맞지 않는 매도 2건은 제외했어요');
		expect(note).toContain('그중 1건은 그날 환율이 추정값이었어요');
	});

	it('잘못된 매도만 있으면 빈 상태에서 제외 건수를 알린다', async () => {
		const { container } = render(RealizedPnl, {
			fetchFn: reply(
				payload({
					counted: 0,
					missingAvg: 0,
					wins: 0,
					winRate: null,
					totalKrw: 0,
					months: [],
					stocks: [],
					usd: { pnl: 0, n: 0 },
					noFx: 0,
					invalid: 1
				})
			)
		});
		await expect
			.poll(() => container.querySelector('[data-testid="realized-empty"]')?.textContent)
			.toContain('맞지 않는 매도 1건은 제외했어요');
	});

	it('B5 재리뷰 Nit: 매도 일지가 한도를 넘어 잘렸으면 각주로 알린다 · .sub에 위 간격', async () => {
		const { container } = render(RealizedPnl, {
			fetchFn: reply(payload({ truncatedAt: 5000 }))
		});
		await expect.poll(() => container.querySelector('.head .big')).not.toBeNull();
		expect(container.querySelector('p.note')?.textContent).toContain(
			'매도 일지가 5,000건을 넘어 최근 5,000건만 계산했어요'
		);
		const sub = container.querySelector('.head .sub') as HTMLElement;
		expect(getComputedStyle(sub).marginTop).toBe('2px');
	});
});
