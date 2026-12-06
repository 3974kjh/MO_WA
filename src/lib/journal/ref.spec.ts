import { describe, expect, it } from 'vitest';
import {
	KIND_GUIDE,
	KIND_PLACEHOLDER,
	kpiPrice,
	levelScale,
	nearLevels,
	currentRules,
	principleNotes,
	principleRules,
	readBodyBlocks,
	refChecklist,
	refLevels,
	type JournalRef
} from './ref';
import { JOURNAL_TYPES } from '$lib/routing/listQuery';

const base = (over: Partial<JournalRef> = {}): JournalRef => ({
	instrument: { id: 'i', ticker: '005930', name: '삼성전자', currency: 'KRW' },
	holding: null,
	quote: null,
	plan: null,
	buyPlan: null,
	body: null,
	targets: [],
	principles: null,
	journal: { items: [], total: 0 },
	reports: [],
	failed: [],
	...over
});

describe('readBodyBlocks', () => {
	const md = [
		'## 계획',
		':::kpi',
		'- 목표가: 78,000원 · 내부',
		'- 손절선: **49,000원** · −20%',
		'- 매수 구간: 55,000~57,000원',
		'- PER: 12.3배',
		'- 목표 수익률: +30%',
		':::',
		':::tranche 분할 매수',
		'- 1회차 | 10% | 계획서 확정',
		'- 2회차 | 20%',
		'- 잘못 | 120% | x',
		':::',
		':::tranche 두 번째',
		'- 1회차 | 50% | 무시',
		':::'
	].join('\n');
	it('reads tranche rows and price kpis only', () => {
		const r = readBodyBlocks(md, 'KRW');
		expect(r.trancheTitle).toBe('분할 매수');
		expect(r.tranche).toEqual([
			{ label: '1회차', weight_pct: 10, condition: '계획서 확정' },
			{ label: '2회차', weight_pct: 20, condition: null }
		]);
		expect(r.kpis.map((k) => [k.label, k.low, k.high])).toEqual([
			['목표가', 78000, null],
			['손절선', 49000, null],
			['매수 구간', 55000, 57000]
		]);
	});
	it('ignores text outside blocks and returns empty for none', () => {
		expect(readBodyBlocks('목표가: 78,000원\n- 1회차 | 10%', 'KRW')).toEqual({
			trancheTitle: null,
			tranche: [],
			kpis: []
		});
	});
});

describe('kpiPrice', () => {
	it('rejects currency mismatch and unknown currency', () => {
		expect(kpiPrice('목표가: $120', 'KRW')).toBeNull();
		expect(kpiPrice('목표가: 120,000원', 'USD')).toBeNull();
		expect(kpiPrice('목표가: 120', null)).toBeNull();
		expect(kpiPrice('목표가: $120.5', 'USD')?.low).toBe(120.5);
		expect(kpiPrice('목표가: 120', 'USD')?.low).toBe(120);
	});
	it('rejects non-price labels and sentences', () => {
		expect(kpiPrice('매출: 300억원', 'KRW')).toBeNull();
		expect(kpiPrice('목표가: 약 80,000원 전후', 'KRW')).toBeNull();
		expect(kpiPrice('목표가: 90,000~80,000원', 'KRW')).toBeNull();
	});
});

describe('principleNotes', () => {
	it('returns plain lines that mention the ticker or name', () => {
		const md = '## 9절\n- **삼성전자(005930)**: 예외\n- 다른 줄\n> 005930 [링크](https://x) 메모';
		expect(principleNotes(md, '005930', '삼성전자')).toEqual([
			'삼성전자(005930): 예외',
			'005930 링크 메모'
		]);
		expect(principleNotes(md, 'X', '')).toEqual([]);
	});
});

describe('refLevels / refChecklist', () => {
	const ref = base({
		holding: {
			status: 'holding',
			qty: 30,
			avg_price: 61200,
			breakeven: 61450,
			trigger_price: 55000,
			trigger_direction: 'below',
			currency: 'KRW',
			base_at: null
		},
		quote: { close: 58400, as_of: '2026-12-04', change_pct: -1.2, currency: 'KRW' },
		buyPlan: {
			report: {
				id: 'r',
				kind: 'equity_analysis',
				slug: 's',
				title: 't',
				report_date: '2026-11-20'
			},
			term: 'long',
			target_return_pct: 30,
			stop_pct: -20,
			stop_price: null,
			tranches: []
		},
		targets: [
			{
				as_of: '2026-11-20',
				target_price: 78000,
				currency: 'KRW',
				source: 'internal',
				source_name: '내부',
				opinion: 'buy'
			},
			{
				as_of: '2026-11-20',
				target_price: 99,
				currency: 'USD',
				source: 'broker',
				source_name: 'X',
				opinion: 'buy'
			}
		],
		body: {
			report: {
				id: 'r',
				kind: 'equity_analysis',
				slug: 's',
				title: 't',
				report_date: '2026-11-20'
			},
			trancheTitle: null,
			tranche: [],
			kpis: [{ label: '목표가', low: 78000, high: null, text: '78,000원' }]
		},
		plan: {
			as_of: '2026-12-04',
			status: '',
			steps: [
				{ label: '1회차', ratio_pct: 10, filled: true, condition: null },
				{ label: '2회차', ratio_pct: 20, filled: false, condition: '직전 매수가 미만' }
			],
			triggers: [{ price: 56000, direction: 'below', label: '2회차 검토' }]
		}
	});
	it('computes from stored values only, same currency, deduped and sorted', () => {
		const l = refLevels(ref);
		expect(l.map((x) => [x.key, x.price])).toEqual([
			['cut30', 42840],
			['stopc', 48960],
			['trig', 55000],
			['pt0', 56000],
			['now', 58400],
			['avg', 61200],
			['be', 61450],
			['tv1', 78000],
			['tgt', 79560]
		]);
		expect(l.find((x) => x.key === 'stopc')?.label).toBe('손절선 −20%');
		expect(l.filter((x) => x.kind === 'calc').map((x) => x.key)).toEqual(['cut30', 'stopc', 'tgt']);
	});
	it('checklist distances use the latest close', () => {
		const c = refChecklist(ref);
		const by = Object.fromEntries(c.map((x) => [x.key, x]));
		expect(by.ret.pct).toBeCloseTo((58400 / 61200 - 1) * 100, 6);
		expect(by['d-cut30'].pct).toBeCloseTo((42840 / 58400 - 1) * 100, 6);
		expect(by['d-next'].text).toContain('2회차 검토');
		expect(by.step.text).toContain('2회차 (20%) · 조건 직전 매수가 미만');
	});
	it('no holding / no quote → nothing invented', () => {
		const r = base();
		expect(refLevels(r)).toEqual([]);
		expect(refChecklist(r)).toEqual([]);
		expect(levelScale([])).toBeNull();
	});
	it('planned position without avg has no avg-derived lines', () => {
		const r = base({
			holding: {
				status: 'planned',
				qty: null,
				avg_price: 100,
				breakeven: null,
				trigger_price: 90,
				trigger_direction: 'below',
				currency: 'KRW',
				base_at: null
			}
		});
		expect(refLevels(r).map((x) => x.key)).toEqual(['trig']);
	});
	it('nearLevels keeps closest around now', () => {
		const l = refLevels(ref);
		expect(nearLevels(l, 1).map((x) => x.key)).toEqual(['pt0', 'now', 'avg']);
	});
});

describe('kind copy', () => {
	it('has guide, placeholder and rules for every kind', () => {
		for (const k of JOURNAL_TYPES) {
			expect(KIND_GUIDE[k]).toBeTruthy();
			expect(KIND_PLACEHOLDER[k].title).toMatch(/^예: /);
			expect(principleRules(k).length).toBeGreaterThan(0);
		}
	});
});

describe('PPMB-50 현행 원칙 절 이름', () => {
	it('절 이름을 붙이고, 읽었는데 없는 번호는 missing, 못 읽었으면 그대로', () => {
		const rules = principleRules('buy');
		const named = currentRules(rules, { '2': '매매일지', '3': '매수 시점' });
		expect(named.map((r) => [r.sec, r.title, r.missing])).toEqual([
			[3, '매수 시점', false],
			[9, '', true],
			[2, '매매일지', false]
		]);
		expect(currentRules(rules, {}).every((r) => r.title === '' && !r.missing)).toBe(true);
		expect(currentRules(rules, undefined).length).toBe(rules.length);
	});
});
