/**
 * R-1(§28-R1): 상대수익률 문장과 표 12M 행이 같은 값을 말한다. 12개월 못 채우면 '최근 N거래일', 12M 행은 —.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { sampleKrProfile } from '$lib/fixtures/stockProfile';
import RelReturnChart from './RelReturnChart.svelte';

const cells = (k: string) => {
	const row = [...document.querySelectorAll('[data-testid="relret-table"] tbody tr')].find(
		(tr) => tr.querySelector('th')?.textContent?.trim() === k
	);
	return [...(row?.querySelectorAll('td') ?? [])].map((td) =>
		(td.textContent ?? '').replace(/\s+/g, '')
	);
};
const lead = () =>
	(document.querySelector('[data-testid="relret-lead"]')?.textContent ?? '').replace(/\s+/g, ' ');

describe('RelReturnChart R-1', () => {
	it('12개월: 문장 값 = 12M 행(종목·지수 차이)', () => {
		const p = sampleKrProfile('2026-11-30', 260);
		const r = render(RelReturnChart, { rows: p.ohlcv.rows, bench: p.bench[0], name: 'NAVER' });
		const l = lead();
		expect(l).toContain('12개월 수익률');
		const [a, , d] = cells('12M');
		expect(a).not.toBe('—');
		expect(l.replace(/\s+/g, '')).toContain(a.replace(/[▲▼]/g, ''));
		expect(l.replace(/\s+/g, '')).toContain(d.replace(/[▲▼]/g, ''));
		r.unmount();
	});
	it('12개월 미만: 최근 N거래일 + 12M 행 —', () => {
		const p = sampleKrProfile('2026-11-30', 250);
		const r = render(RelReturnChart, { rows: p.ohlcv.rows, bench: p.bench[0], name: 'NAVER' });
		expect(lead()).toContain('최근 249거래일 수익률');
		expect(cells('12M')).toEqual(['—', '—', '—']);
		expect(cells('6M')[0]).not.toBe('—');
		r.unmount();
	});
});
