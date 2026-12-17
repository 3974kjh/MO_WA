import { describe, expect, it } from 'vitest';
import { EMPTY_FORM } from './form';
import { EMPTY_RULES } from './rules';
import {
	classifyPlanChange,
	decidePlanSave,
	isLocked,
	kstToday,
	listPlanChanges,
	nextQuarterStart,
	type LockPlan
} from './lock';

const base = (): LockPlan => ({
	title: '노후',
	form: {
		...EMPTY_FORM,
		targetDate: '2036-12-31',
		targetKind: 'amount',
		targetValue: '500000000',
		start: '10000000',
		monthly: '1000000',
		lossLimitPct: '20',
		holdingId: 'p1',
		inflationPct: '2.5'
	},
	rules: {
		...EMPTY_RULES,
		refPrice: '270',
		tiers: [
			{ drop: '10', extra: '50' },
			{ drop: '20', extra: '100' }
		],
		extraCap: '500000',
		maxWeight: '40',
		maxAi: '60',
		bufferTarget: '1000000',
		buffer: '2000000'
	},
	instruments: [
		{ holdingId: 'p1', name: 'Alphabet', ticker: 'GOOGL', currency: 'USD', aiExposed: true },
		{ holdingId: 'p2', name: '삼성전자', ticker: '005930', currency: 'KRW', aiExposed: false }
	]
});
const withChange = (f: (p: LockPlan) => void): LockPlan => {
	const p = structuredClone(base());
	f(p);
	return p;
};

describe('KST 분기 경계', () => {
	it('3/31 23:59 KST는 1분기 → 다음 시작 4/1, 4/1 00:00 KST는 2분기 → 7/1', () => {
		const a = kstToday(Date.parse('2027-03-31T14:59:00Z')); // 3/31 23:59 KST
		const b = kstToday(Date.parse('2027-03-31T15:00:00Z')); // 4/1 00:00 KST
		expect(a).toBe('2027-03-31');
		expect(b).toBe('2027-04-01');
		expect(nextQuarterStart(a)).toBe('2027-04-01');
		expect(nextQuarterStart(b)).toBe('2027-07-01');
		// 4/1까지 잠금: 3/31 23:59엔 잠김, 4/1 00:00엔 풀림
		expect(isLocked('2027-04-01', a)).toBe(true);
		expect(isLocked('2027-04-01', b)).toBe(false);
	});
	it('분기마다 다음 시작일, 연말은 다음 해 1/1', () => {
		expect(nextQuarterStart('2026-01-01')).toBe('2026-04-01');
		expect(nextQuarterStart('2026-06-30')).toBe('2026-07-01');
		expect(nextQuarterStart('2026-07-01')).toBe('2026-10-01');
		expect(nextQuarterStart('2026-09-30')).toBe('2026-10-01');
		expect(nextQuarterStart('2026-12-18')).toBe('2027-01-01');
		expect(nextQuarterStart('2026-12-31')).toBe('2027-01-01');
		expect(isLocked(null, '2026-12-18')).toBe(false);
	});
});

describe('classifyPlanChange', () => {
	it('첫 저장은 initial, 같은 내용·이름·가정·비용·표기만 바뀌면 metadata_only', () => {
		expect(classifyPlanChange(null, base())).toBe('initial');
		expect(classifyPlanChange(base(), base())).toBe('metadata_only');
		for (const f of [
			(p: LockPlan) => (p.title = '새 이름'),
			(p: LockPlan) => (p.form.inflationPct = '3'),
			(p: LockPlan) => (p.form.buyFeePct = '0.25'),
			(p: LockPlan) => (p.form.monthly = '1,000,000'),
			(p: LockPlan) => (p.rules.buffer = '3000000'),
			(p: LockPlan) => (p.instruments[0].name = '알파벳')
		])
			expect(classifyPlanChange(base(), withChange(f))).toBe('metadata_only');
	});
	it.each<[string, (p: LockPlan) => void]>([
		['월 적립 줄이기', (p) => (p.form.monthly = '500000')],
		['추가 매수 구간 모두 멈추기', (p) => (p.rules.tiers = [])],
		['구간 추가 % 낮추기', (p) => (p.rules.tiers[1].extra = '80')],
		['구간을 더 깊게(더 늦게 산다)', (p) => (p.rules.tiers[0].drop = '15')],
		['기준가 낮추기', (p) => (p.rules.refPrice = '250')],
		['추가 매수 월 상한 낮추기', (p) => (p.rules.extraCap = '300000')],
		['비중 상한 낮추기', (p) => (p.rules.maxWeight = '30')],
		['AI 상한 새로 두기', (p) => (p.rules.maxAi = '50')],
		['손실 한도 조이기', (p) => (p.form.lossLimitPct = '15')],
		['현금 버퍼 목표 올리기', (p) => (p.rules.bufferTarget = '2000000')],
		['계획에서 종목 빼기', (p) => (p.instruments = p.instruments.slice(0, 1))],
		['AI 관련 표시 추가', (p) => (p.instruments[1].aiExposed = true)],
		['보관', (p) => (p.status = 'archived')]
	])('위험 줄이기: %s → conservative', (_n, f) => {
		expect(classifyPlanChange(base(), withChange(f))).toBe('conservative');
	});
	it.each<[string, (p: LockPlan) => void]>([
		['월 적립 늘리기', (p) => (p.form.monthly = '1500000')],
		['구간 추가 % 올리기', (p) => (p.rules.tiers[0].extra = '80')],
		['구간을 얕게(더 일찍 산다)', (p) => (p.rules.tiers[0].drop = '5')],
		['기준가 올리기', (p) => (p.rules.refPrice = '300')],
		['새 구간', (p) => p.rules.tiers.push({ drop: '30', extra: '200' })],
		['월 상한 없애기', (p) => (p.rules.extraCap = '')],
		['비중 상한 올리기', (p) => (p.rules.maxWeight = '50')],
		['손실 한도 없애기', (p) => (p.form.lossLimitPct = '')],
		['현금 버퍼 목표 낮추기', (p) => (p.rules.bufferTarget = '')],
		['목표 바꾸기', (p) => (p.form.targetValue = '400000000')],
		['목표일 바꾸기', (p) => (p.form.targetDate = '2035-12-31')],
		['시작 금액 바꾸기', (p) => (p.form.start = '9000000')],
		['대상 종목 바꾸기', (p) => (p.form.holdingId = 'p2')],
		[
			'계획 종목 추가',
			(p) =>
				(p.instruments = [
					...p.instruments,
					{
						holdingId: 'p3',
						name: 'X',
						ticker: null,
						currency: 'KRW',
						aiExposed: false
					}
				])
		],
		['AI 관련 표시 해제', (p) => (p.instruments[0].aiExposed = false)]
	])('공격적·애매: %s → strategy_change', (_n, f) => {
		expect(classifyPlanChange(base(), withChange(f))).toBe('strategy_change');
	});
	it('섞이면(줄이기 + 늘리기) strategy_change, 목록엔 둘 다', () => {
		const next = withChange((p) => {
			p.form.monthly = '500000';
			p.rules.maxWeight = '60';
		});
		expect(classifyPlanChange(base(), next)).toBe('strategy_change');
		expect(listPlanChanges(base(), next)).toEqual([
			{ label: '월 적립', dir: 'safer' },
			{ label: '비중 상한', dir: 'riskier' }
		]);
	});
});

describe('decidePlanSave', () => {
	const today = '2026-12-18';
	it('잠금 아님 + 전략 변경: 사유 필수, 다음 분기 시작(KST)까지 잠근다', () => {
		const next = withChange((p) => (p.form.monthly = '1500000'));
		expect(
			decidePlanSave({ prev: base(), prevLockedUntil: null, next, today, reason: '  ' })
		).toMatchObject({ ok: false, status: 400, code: 'REASON_REQUIRED' });
		expect(
			decidePlanSave({ prev: base(), prevLockedUntil: null, next, today, reason: ' 보너스 ' })
		).toEqual({ ok: true, kind: 'strategy_change', lockedUntil: '2027-01-01', reason: '보너스' });
		// 지난 잠금(오늘이 풀리는 날)도 잠금 아님
		expect(
			decidePlanSave({ prev: base(), prevLockedUntil: today, next, today, reason: 'x' })
		).toMatchObject({ ok: true, lockedUntil: '2027-01-01' });
	});
	it('잠금 중 + 전략 변경은 423(날짜 안내), 사유가 있어도 막는다', () => {
		const next = withChange((p) => (p.form.monthly = '1500000'));
		const d = decidePlanSave({
			prev: base(),
			prevLockedUntil: '2027-01-01',
			next,
			today,
			reason: '사고 싶어서'
		});
		expect(d).toMatchObject({ ok: false, status: 423, code: 'LOCKED', lockedUntil: '2027-01-01' });
		if (!d.ok) expect(d.message).toContain('2027-01-01(KST)');
	});
	it('잠금 중 + 위험 줄이기는 사유와 함께 허용, 잠금은 그대로', () => {
		const next = withChange((p) => (p.form.monthly = '500000'));
		expect(
			decidePlanSave({ prev: base(), prevLockedUntil: '2027-01-01', next, today, reason: null })
		).toMatchObject({ ok: false, status: 400 });
		expect(
			decidePlanSave({
				prev: base(),
				prevLockedUntil: '2027-01-01',
				next,
				today,
				reason: '지출 늘어남'
			})
		).toEqual({ ok: true, kind: 'conservative', lockedUntil: '2027-01-01', reason: '지출 늘어남' });
	});
	it('이름·가정만 바꾸면 잠금 중에도 사유 없이 허용, 첫 저장은 잠그지 않는다', () => {
		const next = withChange((p) => (p.title = '새 이름'));
		expect(
			decidePlanSave({ prev: base(), prevLockedUntil: '2027-01-01', next, today, reason: null })
		).toEqual({ ok: true, kind: 'metadata_only', lockedUntil: '2027-01-01', reason: null });
		expect(
			decidePlanSave({ prev: null, prevLockedUntil: null, next: base(), today, reason: null })
		).toEqual({
			ok: true,
			kind: 'initial',
			lockedUntil: null,
			reason: null
		});
	});
	it('사유 501자·제어문자·제로폭 공백만 있는 값은 거절(G10 I-1), 줄바꿈·탭 포함 정상 사유는 허용', () => {
		const next = withChange((p) => (p.form.monthly = '500000'));
		for (const reason of [
			'가'.repeat(501),
			'a\u0000b',
			'a\u0007b',
			'a\u001fb',
			'a\u007fb',
			'\u200b',
			' \u200b\ufeff\u2060 '
		])
			expect(decidePlanSave({ prev: base(), prevLockedUntil: null, next, today, reason }).ok).toBe(
				false
			);
		for (const reason of ['가'.repeat(500), '첫 줄\n둘째 줄\t메모'])
			expect(decidePlanSave({ prev: base(), prevLockedUntil: null, next, today, reason }).ok).toBe(
				true
			);
	});
});
