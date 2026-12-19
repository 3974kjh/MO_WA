import { describe, expect, it } from 'vitest';
import { describeCheckResult, summarizeRevisionDiff } from './history';

describe('점검 기록 전체 보기 · result 구조화 표시', () => {
	it('알려진 키는 한국어 라벨, 값 코드는 한국어로 바꾼다', () => {
		const rows = describeCheckResult({
			summary: '논지 유지',
			core: 'yes',
			finance: 'no',
			outcome: 'pause_extra',
			verdict: 'review'
		});
		expect(rows).toEqual([
			{ label: '요약', value: '논지 유지', depth: 0, multiline: false },
			{ label: '핵심 사업·성장 논지', value: '예', depth: 0, multiline: false },
			{ label: '재무 건전성', value: '아니요', depth: 0, multiline: false },
			{ label: '점검 결과', value: '추가 적립 일시 중지 권고', depth: 0, multiline: false },
			{ label: '판단', value: '검토 필요', depth: 0, multiline: false }
		]);
	});

	it('중첩 객체·배열·모르는 키·여러 줄 원문도 빠짐없이 편다', () => {
		const rows = describeCheckResult({
			metrics: { mdd_pct: -15, holdings: ['A', 'B'] },
			findings: [{ item: '태그', ok: false }],
			custom_key: '첫 줄\n둘째 줄',
			empty_list: []
		});
		expect(rows.map((r) => [r.label, r.value, r.depth])).toEqual([
			['지표', '', 0],
			['mdd_pct', '-15', 1],
			['holdings', 'A, B', 1],
			['점검 항목', '1개', 0],
			['1)', '', 1],
			['항목', '태그', 2],
			['이상 없음', '아니요', 2],
			['custom_key', '첫 줄\n둘째 줄', 0],
			['empty_list', '없음', 0]
		]);
		expect(rows.find((r) => r.label === 'custom_key')?.multiline).toBe(true);
	});

	it('result가 비었거나 객체가 아니면 빈 목록', () => {
		expect(describeCheckResult({})).toEqual([]);
		expect(describeCheckResult(null)).toEqual([]);
	});
});

describe('저장·변경 이력 % 단위: 값이 없으면 단위 없이 없음', () => {
	it('없음% 대신 없음으로 표시한다', () => {
		const prev = {
			title: '목표',
			assumptions: { form: { expectedRatePct: '', volatilityPct: '', lossLimitPct: '20' } }
		};
		const cur = {
			title: '목표',
			assumptions: { form: { expectedRatePct: '4', volatilityPct: '8', lossLimitPct: '' } }
		};
		const s = summarizeRevisionDiff(2, cur, prev);
		expect(s).toBe('기대 연수익률 없음 → 4% · 연 변동성 없음 → 8% · 최대 손실 한도 20% → 없음');
		expect(s).not.toContain('없음%');
	});
});
