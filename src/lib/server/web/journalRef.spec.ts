import { describe, expect, it } from 'vitest';
import { isRefInstrumentId, principleSections, readBuyPlan, readProfilePlan } from './journalRef';

const row = (over: Record<string, unknown> = {}) =>
	({
		id: 'r',
		kind: 'equity_analysis',
		slug: 's',
		title: 't',
		report_date: '2026-11-20',
		subtype: 'buy_plan',
		horizon: null,
		target_return_pct: null,
		stop_line: null,
		tranches: null,
		body_md: null,
		...over
	}) as Parameters<typeof readBuyPlan>[0];

describe('journal ref readers', () => {
	it('id format', () => {
		expect(isRefInstrumentId('b0000000-0000-4000-8000-000000000003')).toBe(true);
		expect(isRefInstrumentId('005930')).toBe(false);
		expect(isRefInstrumentId(null)).toBe(false);
	});
	it('profile plan keeps only well-formed steps and triggers', () => {
		const p = readProfilePlan('2026-12-04', {
			status: 'x',
			steps: [{ label: '1회차', ratio_pct: 10, filled: true, condition: ' ' }, { label: 2 }],
			triggers: [
				{ price: 5, direction: 'below', label: 'a' },
				{ price: -1, direction: 'below' },
				{ price: 3, direction: 'side' }
			]
		});
		expect(p?.steps).toEqual([{ label: '1회차', ratio_pct: 10, filled: true, condition: null }]);
		expect(p?.triggers).toEqual([{ price: 5, direction: 'below', label: 'a' }]);
		expect(readProfilePlan('d', null)).toBeNull();
		expect(readProfilePlan('d', { steps: [], triggers: [] })).toBeNull();
	});
	it('buy plan meta: keeps valid fields only, never fills defaults', () => {
		expect(readBuyPlan(row())).toBeNull();
		const bp = readBuyPlan(
			row({
				horizon: { term: 'long' },
				target_return_pct: 30,
				stop_line: { pct: 5, price: 49000 },
				tranches: [{ weight_pct: 10, scheduled_date: '2026-13-40x' }, { weight_pct: 0 }]
			})
		);
		expect(bp).toMatchObject({
			term: 'long',
			target_return_pct: 30,
			stop_pct: null,
			stop_price: 49000
		});
		expect(bp?.tranches).toEqual([{ weight_pct: 10, scheduled_date: null, condition: null }]);
	});
});

describe('PPMB-50 리포트 추천 순서', () => {
	it('종목 분석(매수 계획서 포함) 먼저, 그다음 최신순, 중복 id 한 번, limit', async () => {
		const { rankRefReports } = await import('$lib/server/repo/journalRef.repo');
		const r = (id: string, kind: string, report_date: string) => ({
			id,
			kind,
			slug: id,
			title: id,
			report_date,
			subtype: null
		});
		const out = rankRefReports(
			[
				r('eq-old', 'equity_analysis', '2026-10-01'),
				r('plan', 'equity_analysis', '2026-11-20'),
				r('daily-new', 'daily_brief', '2026-12-05'),
				r('weekly', 'weekly_report', '2026-11-30'),
				r('plan', 'equity_analysis', '2026-11-20')
			],
			4
		);
		expect(out.map((x) => x.id)).toEqual(['plan', 'eq-old', 'daily-new', 'weekly']);
	});
});

describe('PPMB-50 현행 원칙 절 이름', () => {
	it('최상위 ## n. 제목만, 코드 블록·### 는 건너뛰고 같은 번호는 앞의 것', () => {
		const md = [
			'# A. 요약',
			'## 2. 매매일지 (필수)',
			'### 9. 하위 제목',
			'```',
			'## 3. 코드 안',
			'```',
			'## ✅ 9. 분할 매수',
			'## 9. 두 번째',
			'## 부록'
		].join('\n');
		expect(principleSections(md)).toEqual({ '2': '매매일지', '9': '✅ 분할 매수' });
	});
});
