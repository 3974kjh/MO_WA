/**
 * 점수 근거 읽기 모델: DB 값은 믿지 않고 다시 거른다(모양이 틀리면 통째로 버림), 전일 대비는 스냅샷 점수 두 개로.
 */
import { describe, expect, it } from 'vitest';
import { buildRationaleView, parseRationale, parseScores, SCORE_KEYS } from './rationale';
import { rationaleJson, SCORES } from './rationale.fixture';

describe('parseRationale', () => {
	it('올바른 v1은 9항목을 정해진 순서로 돌려준다', () => {
		const r = parseRationale(rationaleJson());
		expect(r?.items.map((i) => i.key)).toEqual([...SCORE_KEYS]);
		expect(r?.report).toEqual({ date: '2026-12-18', slug: 'score-rationale', anchor: '한울마을' });
		expect(r?.items.find((i) => i.key === 'dev')?.links).toEqual([
			{ label: '개발 기사', url: 'https://news.example.com/a?b=1' }
		]);
	});

	it.each([
		['v 가 1이 아님', { v: 2 }],
		['항목이 9개가 아님', { items: rationaleJson().items.slice(1) }],
		['as_of 형식 오류', { as_of: '12/18' }],
		[
			'항목 점수 범위 밖',
			{ items: rationaleJson().items.map((i, n) => (n ? i : { ...i, score: 101 })) }
		],
		['항목 키 중복', { items: rationaleJson().items.map((i) => ({ ...i, key: 'job' })) }]
	])('%s → null(일부만 믿지 않음)', (_n, over) => {
		expect(parseRationale(rationaleJson(over))).toBeNull();
	});

	it('https 가 아닌 링크·javascript: 링크는 버리고 나머지는 유지', () => {
		const j = rationaleJson();
		j.items[0] = {
			...j.items[0]!,
			links: [
				{ label: 'a', url: 'http://x.com' },
				{ label: 'b', url: 'javascript:alert(1)' },
				{ label: 'c', url: 'https://ok.example.com/p' }
			]
		};
		expect(parseRationale(j)?.items[0]?.links).toEqual([
			{ label: 'c', url: 'https://ok.example.com/p' }
		]);
	});

	it('R1 리뷰 M-1: 한 항목 안 같은 URL 링크는 첫 번째만 남긴다(정규화 후 같은 것 포함)', () => {
		const j = rationaleJson();
		j.items[0] = {
			...j.items[0]!,
			links: [
				{ label: 'a', url: 'https://a.com/x' },
				{ label: 'b', url: 'https://a.com/x' },
				{ label: 'c', url: 'https://A.com' },
				{ label: 'd', url: 'https://a.com/' }
			]
		};
		expect(parseRationale(j)?.items[0]?.links).toEqual([
			{ label: 'a', url: 'https://a.com/x' },
			{ label: 'c', url: 'https://A.com' }
		]);
	});

	it('report slug 가 score-rationale 이 아니면 report 없음', () => {
		const r = parseRationale(rationaleJson({ report: { date: '2026-12-18', slug: 'daily' } }));
		expect(r?.report).toBeNull();
	});

	it('객체가 아닌 값·null → null', () => {
		for (const v of [null, undefined, 'x', 3, [], {}]) expect(parseRationale(v)).toBeNull();
	});
});

describe('parseScores', () => {
	it('9키 모두 0–100 숫자일 때만', () => {
		expect(parseScores(SCORES)).toEqual(SCORES);
		expect(parseScores({ ...SCORES, liq: undefined })).toBeNull();
		expect(parseScores({ ...SCORES, liq: 120 })).toBeNull();
		expect(parseScores({})).toBeNull();
	});
});

describe('buildRationaleView', () => {
	const base = { id: 'c1', pending: false, totalScore: '70.4', scores: SCORES, reportExists: true };

	it('총점 전일 대비 = 스냅샷 점수 두 개(소수 1자리), 비교일 표시', () => {
		const v = buildRationaleView({
			...base,
			rationale: rationaleJson(),
			snaps: [
				{ as_of: '2026-12-18', score: '70.4' },
				{ as_of: '2026-12-17', score: 69.1 }
			]
		});
		expect(v.total).toEqual({ score: 70.4, delta: 1.3, prevAsOf: '2026-12-17' });
		expect(v.hasRationale).toBe(true);
		expect(v.items).toHaveLength(9);
		expect(v.items[0]).toMatchObject({
			key: 'transit',
			label: '교통·역세권',
			weight: 20,
			kind: 'mixed',
			delta: 2
		});
	});

	it('스냅샷이 하나뿐이면 봇이 보낸 total.delta 로(없으면 null)', () => {
		const v = buildRationaleView({
			...base,
			rationale: rationaleJson(),
			snaps: [{ as_of: '2026-12-18', score: 70.4 }]
		});
		expect(v.total.delta).toBe(0.5);
		const w = buildRationaleView({ ...base, rationale: null, snaps: [] });
		expect(w.total.delta).toBeNull();
	});

	it('근거는 없고 scores 만 있으면 항목 점수만(가중치·종류 없음)', () => {
		const v = buildRationaleView({ ...base, rationale: null, snaps: [] });
		expect(v.hasRationale).toBe(false);
		expect(v.items).toHaveLength(9);
		expect(v.items.every((i) => i.weight === null && i.kind === null && i.links.length === 0)).toBe(
			true
		);
		expect(v.report).toBeNull();
	});

	it('아무것도 없으면 items 비어 있음 · 리포트가 없으면 report null', () => {
		expect(buildRationaleView({ ...base, scores: {}, rationale: null, snaps: [] }).items).toEqual(
			[]
		);
		const v = buildRationaleView({
			...base,
			rationale: rationaleJson(),
			snaps: [],
			reportExists: false
		});
		expect(v.report).toBeNull();
	});

	it('pending 은 그대로 전달', () => {
		expect(buildRationaleView({ ...base, pending: true, rationale: null, snaps: [] }).pending).toBe(
			true
		);
	});
});
