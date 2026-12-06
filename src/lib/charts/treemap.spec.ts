import { describe, expect, it } from 'vitest';
import {
	cellBg,
	labelTier,
	squarify,
	treemapCells,
	treemapRowCount,
	treemapSummary,
	TM_H,
	TM_W
} from './treemap';

const weights = [
	{ label: '채권·IRP 등', value: 42.6 },
	{ label: 'NAVER', value: 18.07 },
	{ label: 'SGOV', value: 17.25 },
	{ label: 'KT', value: 14.14 },
	{ label: '알파벳 A', value: 7.54 },
	{ label: 'QBTS', value: 0.4 }
];

function overlap(a: { x: number; y: number; w: number; h: number }, b: typeof a) {
	const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
	const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
	return w > 1e-9 && h > 1e-9;
}

describe('squarify (배치)', () => {
	const cases: Record<string, number[]> = {
		'여러 항목': [42.6, 18.07, 17.25, 14.14, 7.54, 0.4],
		'하나가 대부분': [97, 1.5, 1, 0.5],
		'항목 하나': [5],
		'같은 값 12개': Array.from({ length: 12 }, () => 8),
		'아주 가는 값 섞임': [1000, 300, 20, 3, 0.2, 0.01]
	};
	for (const [name, values] of Object.entries(cases)) {
		it(`${name}: 넓이 합 = 전체, 겹침 없음, 경계 안, 넓이는 값에 비례`, () => {
			const r = squarify(values);
			expect(r).toHaveLength(values.length);
			const total = values.reduce((a, b) => a + b, 0);
			expect(r.reduce((a, c) => a + c.w * c.h, 0)).toBeCloseTo(TM_W * TM_H, 6);
			r.forEach((c, i) => {
				expect(c.x).toBeGreaterThanOrEqual(-1e-9);
				expect(c.y).toBeGreaterThanOrEqual(-1e-9);
				expect(c.x + c.w).toBeLessThanOrEqual(TM_W + 1e-9);
				expect(c.y + c.h).toBeLessThanOrEqual(TM_H + 1e-9);
				expect(c.w * c.h).toBeCloseTo((values[i] / total) * TM_W * TM_H, 6);
				for (let j = 0; j < i; j++) expect(overlap(c, r[j])).toBe(false);
			});
		});
	}
	it('가장 큰 항목이 첫 칸이고 가장 넓다', () => {
		const r = squarify([50, 30, 20]);
		expect(r[0].w * r[0].h).toBeGreaterThan(r[1].w * r[1].h);
	});
	it('빈 입력·0 합계는 빈 칸(넓이 0)', () => {
		expect(squarify([])).toEqual([]);
		expect(squarify([0, 0])).toEqual([
			{ x: 0, y: 0, w: 0, h: 0 },
			{ x: 0, y: 0, w: 0, h: 0 }
		]);
	});
});

describe('treemapCells (칸 정리)', () => {
	it('큰 순서, 2% 미만 하나는 묶지 않고 그대로', () => {
		const c = treemapCells(weights);
		expect(c.map((x) => x.label)).toEqual([
			'채권·IRP 등',
			'NAVER',
			'SGOV',
			'KT',
			'알파벳 A',
			'QBTS'
		]);
		expect(c.reduce((a, b) => a + b.pct, 0)).toBeCloseTo(100, 6);
		expect(c.map((x) => x.rank)).toEqual([0, 1, 2, 3, 4, 5]);
	});
	it('2% 미만이 둘 이상이면 기타 한 칸(맨 뒤)에 묶고 members를 남긴다', () => {
		const c = treemapCells([...weights, { label: 'Z', value: 0.3 }]);
		expect(c.at(-1)?.label).toBe('기타');
		expect(c.at(-1)?.members).toEqual(['QBTS', 'Z']);
		expect(c.reduce((a, b) => a + b.pct, 0)).toBeCloseTo(100, 6);
	});
	it('항목이 아주 많아도 12칸 이하, 합계 100%', () => {
		const many = Array.from({ length: 40 }, (_, i) => ({ label: `S${i}`, value: 30 - i * 0.5 }));
		const c = treemapCells(many);
		expect(c.length).toBeLessThanOrEqual(12);
		expect(c.at(-1)?.label).toBe('기타');
		expect(c.reduce((a, b) => a + b.pct, 0)).toBeCloseTo(100, 6);
		expect(c.reduce((a, b) => a + b.w * b.h, 0)).toBeCloseTo(TM_W * TM_H, 6);
	});
	it('한 항목이 대부분이면 그 칸이 거의 전부', () => {
		const c = treemapCells([
			{ label: 'A', value: 970 },
			{ label: 'B', value: 20 },
			{ label: 'C', value: 10 }
		]);
		expect(c[0].w * c[0].h).toBeGreaterThan(TM_W * TM_H * 0.9);
	});
	it("원래 이름이 '기타'인 항목은 묶음 '기타'와 라벨이 겹치지 않는다", () => {
		const c = treemapCells([
			{ label: '기타', value: 50 },
			{ label: 'A', value: 48 },
			{ label: 'x', value: 1 },
			{ label: 'y', value: 0.9 },
			{ label: 'z', value: 0.1 }
		]);
		const labels = c.map((s) => s.label);
		expect(new Set(labels).size).toBe(labels.length);
		expect(c.at(-1)?.members).toEqual(['x', 'y', 'z']);
	});
	it('0·음수·NaN은 빼고, 다 빠지거나 비면 빈 배열', () => {
		expect(treemapCells([{ label: 'a', value: 0 }])).toEqual([]);
		expect(treemapCells([])).toEqual([]);
		expect(
			treemapCells([
				{ label: 'a', value: NaN },
				{ label: 'b', value: -3 },
				{ label: 'c', value: 5 }
			]).map((x) => x.label)
		).toEqual(['c']);
	});
	it('수익률(delta)은 그대로 따라온다', () => {
		const c = treemapCells([
			{ label: 'A', value: 5, delta: 12.3 },
			{ label: 'B', value: 4, delta: -4 }
		]);
		expect(c.map((x) => x.delta)).toEqual([12.3, -4]);
	});
});

describe('색·글자 단계·요약', () => {
	it('가장 큰 칸만 강조색, 나머지는 회색(테마 토큰 혼합, 상승·하락 색 없음)', () => {
		expect(cellBg(0)).toBe('var(--color-accent)');
		for (let r = 1; r < 14; r++) {
			expect(cellBg(r)).toMatch(
				/^color-mix\(in srgb, var\(--color-text\) \d+%, var\(--color-surface-2\)\)$/
			);
			expect(cellBg(r)).not.toMatch(/up|down|chart/);
		}
		const p = (r: number) => Number(/ (\d+)%/.exec(cellBg(r))![1]);
		expect(p(1)).toBeGreaterThan(p(2));
		expect(p(13)).toBeGreaterThanOrEqual(9);
	});
	it('글자 단계: 큰 칸은 이름+%, 중간은 %만, 작으면 없음', () => {
		expect(labelTier(120, 80)).toBe(2);
		expect(labelTier(40, 30)).toBe(1);
		expect(labelTier(20, 80)).toBe(0);
		expect(labelTier(200, 14)).toBe(0);
	});
	it('요약 문장', () => {
		expect(treemapSummary('자산 비중', treemapCells(weights))).toBe(
			'자산 비중. 채권·IRP 등 42.6%, NAVER 18.1%, SGOV 17.3% 외 3개'
		);
		expect(treemapSummary('자산 비중', [])).toBe('자산 비중. 데이터 없음');
	});
	it('2~11위 회색이 모두 다른 명도(7위부터 같던 문제)', () => {
		const ps = Array.from({ length: 11 }, (_, i) => Number(/ (\d+)%/.exec(cellBg(i + 1))![1]));
		expect(new Set(ps).size).toBe(11);
		for (let i = 1; i < ps.length; i++) expect(ps[i]).toBeLessThan(ps[i - 1]);
	});
	it('자리 높이용 칸 수는 실제 칸 수와 같다', () => {
		const cases = [
			weights,
			[],
			[{ label: 'A', value: 0 }],
			[
				{ label: 'A', value: 99 },
				{ label: 'B', value: 1 }
			],
			[
				{ label: 'A', value: 97 },
				{ label: 'B', value: 1 },
				{ label: 'C', value: 1 },
				{ label: 'D', value: 1 }
			],
			Array.from({ length: 20 }, (_, i) => ({ label: `S${i}`, value: 20 - i })),
			Array.from({ length: 13 }, (_, i) => ({ label: `E${i}`, value: 1 }))
		];
		for (const c of cases) expect(treemapRowCount(c)).toBe(treemapCells(c).length);
	});
});
