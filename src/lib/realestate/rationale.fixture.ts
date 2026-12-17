/** 점수 근거 시험용 자료(테스트 전용). 계약 = plans/re-rationale/PLAN.md §4 */
import { SCORE_KEYS, type ScoreKey } from './rationale';

export const WEIGHTS: Record<ScoreKey, number> = {
	transit: 20,
	job: 10,
	infra: 10,
	school: 10,
	dev: 10,
	complex: 15,
	price: 10,
	opinion: 10,
	liq: 5
};
export const SCORES: Record<ScoreKey, number> = {
	transit: 75,
	job: 55,
	infra: 61,
	school: 65,
	dev: 58,
	complex: 91,
	price: 56,
	opinion: 75,
	liq: 94
};
export const JUDGED: Partial<Record<ScoreKey, 'judged' | 'mixed'>> = {
	transit: 'mixed',
	job: 'judged',
	infra: 'mixed',
	school: 'mixed',
	dev: 'judged'
};

export function rationaleJson(over: Record<string, unknown> = {}, asOf = '2026-12-18') {
	const items = SCORE_KEYS.map((key) => ({
		key,
		score: SCORES[key],
		weight: WEIGHTS[key],
		kind: JUDGED[key] ?? 'data',
		value: key + ' 실제 값',
		method: key + ' 산식',
		text: key + ' 근거 문장',
		links: key === 'dev' ? [{ label: '개발 기사', url: 'https://news.example.com/a?b=1' }] : [],
		delta: key === 'transit' ? 2 : key === 'price' ? -1.5 : 0
	}));
	return {
		v: 1,
		as_of: asOf,
		weights: { ...WEIGHTS },
		total: { score: 70.4, delta: 0.5, rank: 5, stars: 4 },
		items,
		flow: ['자료 6항목 계산', '판단 3항목 반영', '가중합 → 총점'],
		report: { date: asOf, slug: 'score-rationale', anchor: '한울마을' },
		prev_as_of: '2026-12-17',
		notes: [],
		...over
	};
}
