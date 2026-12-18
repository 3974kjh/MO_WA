import { describe, expect, it } from 'vitest';
import {
	extractCheckSummary,
	formatCardShortDate,
	formatCheckKind,
	formatKstDateTime,
	summarizeRevisionDiff
} from './history';

describe('§35 history (쌓인 기록 포맷 · 변경 이력 요약)', () => {
	it('KST 시각 및 카드 짧은 날짜 포맷', () => {
		expect(formatKstDateTime('2026-12-18T12:04:00Z')).toBe('2026-12-18 21:04');
		expect(formatCardShortDate('2026-12-18', '2026-12-19')).toBe('12/18');
		expect(formatCardShortDate('2025-11-05', '2026-12-19')).toBe('25/11/05');
	});

	it('점검 종류 및 요약 문구 추출', () => {
		expect(formatCheckKind('daily')).toBe('일일 점검');
		expect(formatCheckKind('thesis')).toBe('분기 논지 점검');
		expect(formatCheckKind('drop_compare')).toBe('급락 비교');
		expect(extractCheckSummary({ summary: '목표 달성 가능성 65%' }, '메모')).toBe(
			'목표 달성 가능성 65%'
		);
		expect(extractCheckSummary({}, '첫 줄 메모\n둘째 줄')).toBe('첫 줄 메모');
	});

	it('버전별 변경 요약(v1 = 처음 저장, v2+ = 바뀐 항목만 원 단위 전체)', () => {
		expect(summarizeRevisionDiff(1, { title: '목표' }, null)).toBe('처음 저장');
		const prev = {
			title: '내 집 마련',
			target_kind: 'amount',
			target_value: 100000000,
			target_date: '2031-12-19',
			start_amount: 10000000,
			monthly_amount: 1000000,
			assumptions: { form: { expectedRatePct: '8', volatilityPct: '16', lossLimitPct: '25' } },
			rules: { refPrice: '', tiers: [] }
		};
		const cur = {
			...prev,
			monthly_amount: 1500000,
			target_date: '2033-12-19'
		};
		expect(summarizeRevisionDiff(2, cur, prev)).toBe(
			'목표일 2031-12-19 → 2033-12-19 · 월 적립 1,000,000원 → 1,500,000원'
		);
		expect(summarizeRevisionDiff(2, cur, null)).toBe('');
	});
});
