import { describe, expect, it } from 'vitest';
import {
	BUDGET_STORAGE_KEY,
	DEFAULT_FORM,
	HORIZON_MONTHS,
	annuityPayment,
	evaluateCandidates,
	fmtMan,
	fmtMonths,
	judge,
	limitOf,
	loadForm,
	maxPrice,
	principalForPayment,
	requiredOwn,
	resolveParams,
	sanitizeForm,
	saveForm,
	type BudgetForm,
	type Candidate,
	type HhBudget,
	type Params
} from './budget';

const form = (o: Partial<BudgetForm> = {}): BudgetForm => ({ ...DEFAULT_FORM, ...o });
const hh = (o: Partial<HhBudget> = {}): HhBudget => ({
	month: '2026-12',
	netKrw: 300_000_000,
	homeKrw: 0,
	stockKrw: null,
	stockDefaultOn: false,
	savingKrw: 2_000_000,
	surplusKrw: 0,
	surplusPct: 0,
	missing: 0,
	oldest: '2026-12',
	...o
});
/** resolveParams가 오류 없이 값을 주는 것만 쓴다 */
const P = (f: Partial<BudgetForm>, h: HhBudget | null = hh()): Params => {
	const r = resolveParams(form(f), h);
	expect(r.issues).toEqual([]);
	return r.params!;
};

describe('B6 규제 숫자는 코드에 없다(빈칸 기본값)', () => {
	it('LTV·금리·기간·월 상환 한도·취득세·중개비 기본값은 모두 빈칸', () => {
		for (const k of [
			'ltvPct',
			'loanMan',
			'ratePct',
			'years',
			'payMan',
			'acqPct',
			'brokerPct'
		] as const)
			expect(DEFAULT_FORM[k]).toBe('');
	});
	it('빈칸이면 대출 없음·부대비용 0%로 계산하고 그 사실을 알린다', () => {
		const r = resolveParams(form(), hh());
		expect(r.params).toMatchObject({ ltv: 0, loanFixed: 0, cost: 0, payCap: Infinity });
		expect(r.notes.join(' ')).toContain('대출 없이');
		expect(r.notes.join(' ')).toContain('취득세율·중개비율');
		// 그 결과 한도 = 자기자금(3억)
		expect(limitOf(r.params!).price).toBeCloseTo(30000, 3);
	});
	it('매수 기준(서울·경기, 7억 이하, 500세대 이상)만 처음 값', () => {
		expect(DEFAULT_FORM).toMatchObject({
			regions: '서울, 경기',
			maxPriceMan: '70000',
			minHouseholds: '500'
		});
	});
});

describe('B6 월 상환·한도 계산', () => {
	it('원리금균등: 3억·연 4%·30년 ≈ 143.2만 원, 역산이 원금으로 돌아온다', () => {
		const pay = annuityPayment(30000, 4, 30);
		expect(pay).toBeCloseTo(143.2, 1);
		expect(principalForPayment(pay, 4, 30)).toBeCloseTo(30000, 6);
	});
	it('금리 0이면 단순 나눗셈', () => {
		expect(annuityPayment(12000, 0, 10)).toBeCloseTo(100);
		expect(principalForPayment(100, 0, 10)).toBeCloseTo(12000);
	});
	it('LTV 모드: 자기자금 3억, LTV 50%, 부대비용 2% → 한도 = own/(1+cost−ltv)', () => {
		const p = P({ ltvPct: '50', acqPct: '1.5', brokerPct: '0.5' });
		expect(maxPrice(p)).toBeCloseTo(30000 / (1 + 0.02 - 0.5), 3);
		expect(requiredOwn(maxPrice(p), p)).toBeCloseTo(30000, 3);
	});
	it('금액 모드: 대출 2억 고정 → 한도 = (own+loan)/(1+cost)', () => {
		const p = P({ loanMode: 'amount', loanMan: '20000', acqPct: '2' });
		expect(maxPrice(p)).toBeCloseTo(50000 / 1.02, 3);
	});
	it('월 상환 한도가 대출을 깎는다: 월 100만 원, 4%, 30년 → 대출 상한 ≈ 2.09억', () => {
		const p = P({ ltvPct: '70', ratePct: '4', years: '30', payMan: '100' });
		const cap = principalForPayment(100, 4, 30);
		expect(cap).toBeCloseTo(20946, 0);
		const l = limitOf(p);
		expect(l.loan).toBeCloseTo(cap, 3);
		expect(l.payment).toBeCloseTo(100, 3);
		expect(l.price).toBeCloseTo(30000 + cap, 1);
	});
	it('월 상환 한도만 넣고 금리·기간이 없으면 계산을 막고 이유를 보여 준다', () => {
		const r = resolveParams(form({ payMan: '100' }), hh());
		expect(r.params).toBeNull();
		expect(r.issues.join(' ')).toContain('금리와 대출 기간');
	});
	it('대출이 가격 전부를 덮고 부대비용 0이면 제한 없음(Infinity)', () => {
		const p = P({ ltvPct: '100' });
		expect(maxPrice(p)).toBe(Infinity);
		expect(limitOf(p).price).toBe(Infinity);
	});
});

describe('B6 경계: 0원 · 음수 순자산 · 저축 0', () => {
	it('자기자금 0원·대출 없음 → 한도 0원', () => {
		const p = P({}, hh({ netKrw: 0 }));
		expect(p.own).toBe(0);
		expect(limitOf(p).price).toBe(0);
	});
	it('순자산이 음수면 0원으로 보고 알린다', () => {
		const r = resolveParams(form(), hh({ netKrw: -50_000_000 }));
		expect(r.params!.own).toBe(0);
		expect(r.notes.join(' ')).toContain('0보다 작아');
	});
	it('저축 0이면 모아서 사는 경우가 없다: 부족하면 어려움(저축 0), 충분하면 지금 가능', () => {
		const p = P({}, hh({ savingKrw: 0 }));
		expect(judge(40000, p)).toEqual({ kind: 'hard', why: 'no_saving' });
		expect(judge(30000, p)).toEqual({ kind: 'now' });
	});
	it('가격 없음 / 0 / 음수는 noprice', () => {
		const p = P({});
		for (const v of [null, 0, -1]) expect(judge(v, p)).toEqual({ kind: 'noprice' });
	});
	it('n개월 뒤 가능: 부족분 / 월 저축을 올림, 10년 넘으면 어려움(far)', () => {
		const p = P({}, hh({ savingKrw: 5_000_000 })); // 월 500만 원
		expect(judge(31000, p)).toEqual({ kind: 'later', months: 2 });
		expect(judge(30000 + 500 * HORIZON_MONTHS, p)).toEqual({
			kind: 'later',
			months: HORIZON_MONTHS
		});
		expect(judge(30000 + 500 * HORIZON_MONTHS + 1, p)).toEqual({ kind: 'hard', why: 'far' });
	});
	it('직접 넣은 자기자금·저축이 가계 값보다 우선', () => {
		const r = resolveParams(form({ ownMan: '1,000', savingMan: '50' }), hh());
		expect(r.params).toMatchObject({ own: 1000, saving: 50 });
		expect(r.ownSource).toBe('manual');
		expect(r.savingSource).toBe('manual');
	});
	it('가계 자료가 없으면 자기자금 0원 + 안내', () => {
		const r = resolveParams(form(), null);
		expect(r.params!.own).toBe(0);
		expect(r.notes.join(' ')).toContain('직접 넣어');
	});
	it('주식·보유 부동산은 토글에 따라 자기자금에 들어간다', () => {
		const h = hh({ netKrw: 500_000_000, homeKrw: 200_000_000, stockKrw: 100_000_000 });
		expect(P({}, h).own).toBe(30000); // 5억 − 부동산 2억
		expect(P({ withHome: true }, h).own).toBe(50000);
		expect(P({ withStock: true }, h).own).toBe(40000);
		expect(P({ withStock: true, withHome: true }, h).own).toBe(60000);
		// 토글을 안 건드리면(null) 가계 설정을 따른다
		expect(P({}, { ...h, stockDefaultOn: true }).own).toBe(40000);
	});
	it('저축 = 다음 달 예정 저축 + 남는 돈 × 모으는 비율', () => {
		const r = resolveParams(
			form(),
			hh({ savingKrw: 1_000_000, surplusKrw: 2_000_000, surplusPct: 50 })
		);
		expect(r.params!.saving).toBe(200);
	});
	it('입력 오류는 계산 대신 이유를 준다', () => {
		for (const f of [
			{ ltvPct: 'abc' },
			{ ltvPct: '120' },
			{ ratePct: '-1' },
			{ years: '2.5' },
			{ ownMan: '1e3' }
		]) {
			const r = resolveParams(form(f), hh());
			expect(r.params, JSON.stringify(f)).toBeNull();
			expect(r.issues.length).toBeGreaterThan(0);
		}
	});
});

const C = (o: Partial<Candidate>): Candidate => ({
	id: 'x',
	name: '단지',
	region: '경기도 파주시',
	households: 1000,
	medMan: 30000,
	askMan: null,
	priceAsOf: '2026-12-01',
	...o
});

describe('B6 후보 단지 판정·정렬', () => {
	const p = P({ ltvPct: '50' }); // own 3억 → 한도 6억
	it('기준 가격은 실거래 중앙값이고 호가로 바꾼다', () => {
		const c = C({ medMan: 50000, askMan: 90000 });
		const a = evaluateCandidates([c], p, DEFAULT_FORM)[0];
		expect(a.price).toBe(50000);
		expect(a.status).toEqual({ kind: 'now' });
		const q = P({ ltvPct: '50', basis: 'ask' });
		const b = evaluateCandidates([c], q, DEFAULT_FORM)[0];
		expect(b.price).toBe(90000);
		expect(b.status.kind).not.toBe('now');
	});
	it('내 기준: 서울·경기, 7억 이하, 500세대 이상', () => {
		const ok = C({ id: 'ok' });
		const out = [
			C({ id: 'busan', region: '부산광역시 해운대구' }),
			C({ id: 'exp', medMan: 80000 }),
			C({ id: 'small', households: 300 }),
			C({ id: 'nohh', households: null }),
			C({ id: 'noprice', medMan: null })
		];
		const v = evaluateCandidates([ok, ...out], p, DEFAULT_FORM);
		expect(v.filter((x) => x.match).map((x) => x.c.id)).toEqual(['ok']);
		const miss = Object.fromEntries(v.map((x) => [x.c.id, x.miss]));
		expect(miss.busan).toEqual(['region']);
		expect(miss.exp).toEqual(['price']);
		expect(miss.small).toEqual(['households']);
		expect(miss.nohh).toEqual(['households']);
		expect(miss.noprice).toEqual(['price']);
	});
	it('B16(t575) 경계값: 정확히 7억·500세대는 맞음, 7억+1만 원·499세대·누락·서울·경기 밖은 기준 밖', () => {
		const v = evaluateCandidates(
			[
				C({ id: 'p7', medMan: 70000 }),
				C({ id: 'p7+1', medMan: 70001 }),
				C({ id: 'h500', households: 500 }),
				C({ id: 'h499', households: 499 }),
				C({ id: 'noprice', medMan: null }),
				C({ id: 'nohh', households: null }),
				C({ id: 'seoul', region: '서울특별시 노원구' }),
				C({ id: 'gg', region: '경기도 파주시' }),
				C({ id: 'incheon', region: '인천광역시 연수구' }),
				C({ id: 'gw', region: '강원특별자치도 춘천시' })
			],
			p,
			DEFAULT_FORM
		);
		const m = Object.fromEntries(v.map((x) => [x.c.id, x.match]));
		expect(m).toEqual({
			p7: true,
			'p7+1': false,
			h500: true,
			h499: false,
			noprice: false,
			nohh: false,
			seoul: true,
			gg: true,
			incheon: false,
			gw: false
		});
	});
	it('기준 칸을 비우면 그 기준은 안 건다', () => {
		const f = { regions: '', maxPriceMan: '', minHouseholds: '' };
		const v = evaluateCandidates([C({ region: '부산', households: 10, medMan: 999999 })], p, f);
		expect(v[0].match).toBe(true);
	});
	it('정렬: 내 기준 → 지금 가능 → 빠른 n개월 → 어려움 → 가격 없음 → 낮은 가격', () => {
		const pp = P({}, hh({ savingKrw: 5_000_000 }));
		const list = [
			C({ id: 'noprice', medMan: null, name: 'e' }),
			C({ id: 'later2', medMan: 31000, name: 'c' }),
			C({ id: 'now-b', medMan: 29000, name: 'b' }),
			C({ id: 'now-a', medMan: 20000, name: 'a' }),
			C({ id: 'later9', medMan: 34000, name: 'd' }),
			C({ id: 'out', region: '부산', medMan: 10000, name: 'z' })
		];
		const f = { ...DEFAULT_FORM, maxPriceMan: '' }; // 가격 없는 단지도 기준에 맞게
		const ids = evaluateCandidates(list, pp, f).map((v) => v.c.id);
		expect(ids).toEqual(['now-a', 'now-b', 'later2', 'later9', 'noprice', 'out']);
	});
	it('후보에 대출·월 상환액을 붙인다(금리·기간이 있을 때)', () => {
		const pp = P({ ltvPct: '50', ratePct: '4', years: '30' });
		const v = evaluateCandidates([C({ medMan: 40000 })], pp, DEFAULT_FORM)[0];
		expect(v.loan).toBe(20000);
		expect(v.payment).toBeCloseTo(annuityPayment(20000, 4, 30), 6);
		const none = evaluateCandidates([C({ medMan: 40000 })], P({ ltvPct: '50' }), DEFAULT_FORM)[0];
		expect(none.payment).toBeNull();
	});
});

describe('B6 이 기기 저장(localStorage만)', () => {
	const mem = () => {
		const m = new Map<string, string>();
		return {
			m,
			getItem: (k: string) => m.get(k) ?? null,
			setItem: (k: string, v: string) => void m.set(k, v)
		};
	};
	it('저장하고 다시 읽으면 같다', () => {
		const s = mem();
		const f = form({ ltvPct: '40', loanMode: 'amount', basis: 'ask', withStock: true });
		expect(saveForm(s, f)).toBe(true);
		expect(loadForm(s)).toEqual(f);
		expect([...s.m.keys()]).toEqual([BUDGET_STORAGE_KEY]);
	});
	it('깨진·낯선 값은 기본값으로, 너무 긴 글은 버린다', () => {
		const s = mem();
		s.m.set(BUDGET_STORAGE_KEY, '{not json');
		expect(loadForm(s)).toEqual(DEFAULT_FORM);
		expect(
			sanitizeForm({ ltvPct: 'x'.repeat(100), basis: 'zzz', evil: 1, withStock: 'yes' })
		).toEqual(DEFAULT_FORM);
		expect(sanitizeForm(null)).toEqual(DEFAULT_FORM);
	});
	it('저장소가 없거나 던지면 false(계산은 계속)', () => {
		expect(saveForm(null, form())).toBe(false);
		expect(
			saveForm(
				{
					setItem: () => {
						throw new Error('quota');
					}
				},
				form()
			)
		).toBe(false);
		expect(
			loadForm({
				getItem: () => {
					throw new Error('blocked');
				}
			})
		).toEqual(DEFAULT_FORM);
	});
});

describe('B6 표시 글', () => {
	it('fmtMan', () => {
		expect(fmtMan(0)).toBe('0원');
		expect(fmtMan(8500)).toBe('8,500만 원');
		expect(fmtMan(32000)).toBe('3억 2,000만 원');
		expect(fmtMan(30000)).toBe('3억 원');
		expect(fmtMan(123456)).toBe('12억 3,456만 원');
		expect(fmtMan(-1500)).toBe('−1,500만 원');
		expect(fmtMan(Infinity)).toBe('제한 없음');
	});
	it('fmtMonths', () => {
		expect([fmtMonths(8), fmtMonths(12), fmtMonths(14)]).toEqual(['8개월', '1년', '1년 2개월']);
	});
});

describe('B6 이월 Nit(B7)', () => {
	it('10조 원을 넘는 한도도 숫자로 계산한다(제한 없음 아님)', () => {
		// 자기자금 1조(1억 만 원), LTV 99%, 부대비용 0 → 한도 = 1e8 / 0.01 = 100조
		const p = P({ ownMan: '100000000', ltvPct: '99' });
		const l = limitOf(p);
		expect(Number.isFinite(l.price)).toBe(true);
		expect(l.price).toBeCloseTo(1e10, -2);
		expect(fmtMan(l.price)).toBe('100조 원');
		// 금액 대출 + 큰 자기자금도
		expect(
			maxPrice(P({ ownMan: '100000000', loanMode: 'amount', loanMan: '100000000' }))
		).toBeCloseTo(2e8, 3);
	});
	it('조 단위 표시', () => {
		expect(fmtMan(1e8)).toBe('1조 원');
		expect(fmtMan(123_456_789)).toBe('1조 2,345억 6,789만 원');
		expect(fmtMan(100_000_500)).toBe('1조 500만 원');
	});
	it('음수는 "숫자로" 대신 "0보다 작을 수 없어요"', () => {
		const r = resolveParams(form({ ltvPct: '-10' }), hh());
		expect(r.issues.join(' ')).toContain('0보다 작을 수 없어요');
		expect(r.issues.join(' ')).not.toContain('숫자로');
		const m = resolveParams(form({ ownMan: '-5,000' }), hh());
		expect(m.issues.join(' ')).toContain('자기자금은(는) 0보다 작을 수 없어요');
	});
	it("비율 칸의 '1,0'은 10%가 되지 않는다(소수점 안내), 금액 칸 쉼표는 천 단위", () => {
		for (const k of ['ltvPct', 'ratePct', 'acqPct', 'brokerPct'] as const) {
			const r = resolveParams(form({ [k]: '1,0' }), hh());
			expect(r.params, k).toBeNull();
			expect(r.issues.join(' ')).toContain("소수점을 '.'으로");
		}
		expect(resolveParams(form({ ratePct: '1.0', years: '30' }), hh()).params?.ratePct).toBe(1);
		expect(resolveParams(form({ ownMan: '15,000' }), hh()).params?.own).toBe(15000);
	});
});
