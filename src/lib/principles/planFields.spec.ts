import { describe, expect, it } from 'vitest';
import { readBuyPlanMeta } from '$lib/schemas/buyPlanMeta';
import {
	PRINCIPLE_PLAN_BASIS,
	PRINCIPLE_PLAN_FIELDS,
	PRINCIPLE_PLAN_FLOWS,
	planViewFromMeta
} from './planFields';

describe('IP-1 계획서 필수 항목 블록 데이터', () => {
	it('rule 모드 상수: 10-28판 기준, ▲▼은 T·손절선만, 회차 합 100', () => {
		expect(PRINCIPLE_PLAN_BASIS).toBe('2026-10-28');
		expect(PRINCIPLE_PLAN_FIELDS.kpis.filter((k) => k.sign).map((k) => k.label)).toEqual([
			'목표 수익률 T',
			'가격 손절선'
		]);
		expect(PRINCIPLE_PLAN_FIELDS.tranche?.weights.reduce((a, b) => a + b, 0)).toBe(100);
		expect(PRINCIPLE_PLAN_FIELDS.rows.at(-1)).toMatchObject({
			label: '시장관 일치 점검',
			since: '10-28 추가'
		});
	});
	it('plan 모드: Q-33 meta → 같은 모양, 없는 값은 —(채우지 않음)', () => {
		const { fields } = readBuyPlanMeta({
			horizon: { term: 'long', period: '2년' },
			max_weight_pct: 15,
			target_return_pct: 30,
			stop_line: { pct: -20 },
			tranches: [
				{ weight_pct: 30, condition: '직전 매수가 아래' },
				{ weight_pct: 70, scheduled_date: '2026-12-01', condition: '쌍끌이' }
			],
			market_view: { alignment: 'aligned' }
		});
		const v = planViewFromMeta(fields);
		expect(v.kpis.map((k) => [k.value, k.sign])).toEqual([
			['장기', undefined],
			['15%', undefined],
			['+30%', 'up'],
			['−20%', 'down']
		]);
		expect(v.tranche?.weights).toEqual([30, 70]);
		const row = (l: string) => v.rows.find((r) => r.label === l)?.value;
		expect(row('회차 간 최소 간격')).toBe('—');
		expect(row('논지')).toBe('—');
		expect(row('시장관 일치 점검')).toBe('같은 방향');
		expect(row('회차 집행 조건')).toContain('2회차 2026-12-01: 쌍끌이');
	});
	it('빈 meta(기존 초안) → 전부 —, 회차 막대 없음', () => {
		const v = planViewFromMeta(readBuyPlanMeta({}).fields);
		expect(v.tranche).toBeNull();
		expect(v.kpis.every((k) => k.value === '—' && !k.sign)).toBe(true);
	});
});

describe('PRINCIPLE_PLAN_FLOWS(t479 규칙 흐름도)', () => {
	const rows = PRINCIPLE_PLAN_FIELDS.rows.map((r) => r.value.replace(/\*\*/g, '')).join(' ');
	const flows = JSON.stringify(PRINCIPLE_PLAN_FLOWS);
	it.each([
		'직전 매수가보다 낮음',
		'외국인·기관 동시 순매수',
		'앞당기기·합치기 금지',
		'T 도달',
		'50% 매도',
		'P1×(1+T)',
		'P1×(1−max(T/3, 7%))'
	])('규칙 낱말 「%s」가 표(rows)와 흐름도 양쪽에 있다', (w) => {
		expect(rows).toContain(w);
		expect(flows).toContain(w);
	});
	it('흐름도마다 강조는 1개, 분기 갈래는 3개 이하(diagram-design)', () => {
		for (const f of PRINCIPLE_PLAN_FLOWS) {
			const ac = f.items.flatMap((i) =>
				i.kind === 'step' ? [i.accent] : i.branches.map((b) => b.accent)
			);
			expect(ac.filter(Boolean)).toHaveLength(1);
			for (const i of f.items)
				if (i.kind === 'decision') expect(i.branches.length).toBeLessThanOrEqual(3);
		}
	});
});
