import { describe, expect, it } from 'vitest';
import {
	CRITERIA_MAX_BYTES,
	DEFAULT_CRITERIA,
	cloneCriteria,
	criteriaBytes,
	eokToMan,
	formatEok,
	readStored,
	sameCriteria,
	summarizeCriteria,
	validateCriteria,
	type Criteria
} from './criteria';

const base = (): Criteria => cloneCriteria(DEFAULT_CRITERIA);
const bad = (c: unknown) => {
	const r = validateCriteria(c);
	if (r.ok) throw new Error('expected invalid');
	return r.issues;
};

describe('validateCriteria', () => {
	it('기본값(= criteria.json)은 그대로 통과한다', () => {
		const r = validateCriteria(base());
		expect(r.ok && r.value).toEqual(DEFAULT_CRITERIA);
	});

	it('가격 1,000~1,000,000만원 정수: 경계는 통과, 밖·소수·문자는 거절', () => {
		for (const v of [1000, 1_000_000])
			expect(validateCriteria({ ...base(), max_price_man: v }).ok).toBe(true);
		for (const v of [999, 1_000_001, 70000.5, '70000', null, NaN])
			expect(bad({ ...base(), max_price_man: v })[0]!.field).toBe('max_price_man');
	});

	it('세대 1~20,000 · 거래 0~50 (정수)', () => {
		expect(validateCriteria({ ...base(), min_households: 20000, min_trades_180d: 0 }).ok).toBe(
			true
		);
		expect(bad({ ...base(), min_households: 0 })[0]!.field).toBe('min_households');
		expect(bad({ ...base(), min_households: 20001 })[0]!.field).toBe('min_households');
		expect(bad({ ...base(), min_households: 1.5 })[0]!.field).toBe('min_households');
		expect(bad({ ...base(), min_trades_180d: -1 })[0]!.field).toBe('min_trades_180d');
		expect(bad({ ...base(), min_trades_180d: 51 })[0]!.field).toBe('min_trades_180d');
	});

	it('지역: 1곳 이상 · 시도는 정식 이름 · 중복 시도·시군구 거절', () => {
		expect(bad({ ...base(), regions: [] })[0]!.field).toBe('regions');
		expect(bad({ ...base(), regions: [{ sido: '서울', sigungu: [] }] })[0]!.field).toBe(
			'regions.0.sido'
		);
		expect(
			bad({
				...base(),
				regions: [
					{ sido: '경기도', sigungu: [] },
					{ sido: '경기도', sigungu: [] }
				]
			})[0]!.message
		).toMatch(/두 번/);
		expect(
			bad({ ...base(), regions: [{ sido: '경기도', sigungu: ['수원시', '수원시'] }] })[0]!.field
		).toBe('regions.0.sigungu.1');
		const ok = validateCriteria({
			...base(),
			regions: [{ sido: '경기도', sigungu: [' 수원시 ', '성남시'] }]
		});
		expect(ok.ok && ok.value.regions[0]!.sigungu).toEqual(['수원시', '성남시']);
	});

	it('짝 없는 서로게이트·제어 문자는 시군구·제외·평형 이름에서 거절(저장 단계가 아니라 검사에서) · 정상 쌍은 통과', () => {
		for (const bad1 of ['강남\ud800', '\udc00구', '강\ud800\ud800남', '노원\u0000'])
			expect(
				bad({ ...base(), regions: [{ sido: '서울특별시', sigungu: [bad1] }] })[0]!.message
			).toMatch(/쓸 수 없는/);
		expect(bad({ ...base(), exclude_sigungu: ['중\udfff'] })[0]!.field).toBe('exclude_sigungu.0');
		const lab = base();
		lab.areas[0]!.label = '84\ud83d';
		expect(validateCriteria(lab).ok).toBe(false);
		expect(
			validateCriteria({
				...base(),
				regions: [{ sido: '서울특별시', sigungu: ['강남\ud83d\ude00'] }]
			}).ok
		).toBe(true);
	});

	it('평형: 켜진 것 1개 이상 · 0<최소<최대<400 · key 중복·모르는 키 거절', () => {
		const off = base();
		off.areas.forEach((a) => (a.enabled = false));
		expect(bad(off)[0]!.message).toMatch(/켜진 평형/);
		const rev = base();
		rev.areas[0]!.min_m2 = 90;
		rev.areas[0]!.max_m2 = 79;
		expect(bad(rev)[0]!.field).toBe('areas.0.min_m2');
		const big = base();
		big.areas[0]!.max_m2 = 400;
		expect(bad(big)[0]!.field).toBe('areas.0.min_m2');
		const dup = base();
		dup.areas[1]!.key = '84';
		expect(bad(dup)[0]!.field).toBe('areas.1.key');
		const extra = base() as unknown as { areas: Array<Record<string, unknown>> };
		extra.areas[0]!.color = 'red';
		expect(bad(extra)[0]!.field).toBe('areas.0.color');
	});

	it('모르는 최상위 키는 거절, updated_by 는 서버가 정하므로 있어도 무시', () => {
		expect(bad({ ...base(), surprise: 1 })[0]!.field).toBe('surprise');
		const r = validateCriteria({ ...base(), updated_by: 'web' });
		expect(r.ok).toBe(true);
		expect(r.ok && 'updated_by' in r.value).toBe(false);
	});

	it('객체가 아니면 거절 · 8,000바이트 넘으면 거절(경계)', () => {
		for (const v of [null, 3, 'x', []]) expect(bad(v)[0]!.field).toBe('');
		const name = (i: number) => '가'.repeat(18) + String(i).padStart(2, '0');
		const names = (n: number, off = 0) => Array.from({ length: n }, (_, i) => name(i + off));
		const mk = (pad: number): Criteria => ({
			...base(),
			exclude_sigungu: names(30),
			regions: [
				{ sido: '경기도', sigungu: names(30) },
				{ sido: '서울특별시', sigungu: names(30) },
				{ sido: '인천광역시', sigungu: [] }
			].map((r, i) => (i === 2 ? { ...r, sigungu: names(pad) } : r))
		});
		// 이름 개수를 하나씩 늘려 한도 바로 앞(통과)과 바로 뒤(거절)를 찾는다
		let n = 0;
		while (criteriaBytes(mk(n + 1)) <= CRITERIA_MAX_BYTES && n < 60) n++;
		expect(n).toBeGreaterThan(0);
		expect(n).toBeLessThan(60);
		expect(criteriaBytes(mk(n))).toBeLessThanOrEqual(CRITERIA_MAX_BYTES);
		expect(validateCriteria(mk(n)).ok).toBe(true);
		const over = validateCriteria(mk(n + 1));
		expect(over.ok).toBe(false);
		expect(!over.ok && over.issues[0]!.message).toMatch(new RegExp('/ ' + CRITERIA_MAX_BYTES));
	});
});

describe('요약·비교·변환', () => {
	it('한 줄 요약', () => {
		expect(summarizeCriteria(base())).toBe(
			'7억 이하 · 500세대+ · 서울·경기·인천 · 84·74~76·59㎡대'
		);
		const c = base();
		c.regions = [{ sido: '경기도', sigungu: ['수원시', '성남시'] }];
		c.exclude_sigungu = ['연천군'];
		c.max_price_man = 65000;
		c.areas[1]!.enabled = false;
		expect(summarizeCriteria(c)).toBe('6.5억 이하 · 500세대+ · 경기(2) (제외\u00a01) · 84·59㎡대');
	});

	it('억 글자와 억→만원', () => {
		expect([70000, 65000, 123456, 1000, 100000, 1_000_000].map(formatEok)).toEqual([
			'7억',
			'6.5억',
			'12.35억',
			'0.1억',
			'10억',
			'100억'
		]);
		expect(eokToMan(6.5)).toBe(65000);
		expect(eokToMan(0.1 + 0.2)).toBe(3000);
		expect(eokToMan(NaN)).toBeNull();
	});

	it('같은 뜻이면 같다(순서·저장 주체 무관), 값이 다르면 다르다', () => {
		const a = base();
		const b = base();
		b.regions.reverse();
		expect(sameCriteria(a, b)).toBe(true);
		b.min_households = 501;
		expect(sameCriteria(a, b)).toBe(false);
	});

	it('저장된 값 읽기: 깨진 값은 null, 저장 주체는 40자까지', () => {
		expect(readStored({ ...base(), updated_by: 'web' })?.updatedBy).toBe('web');
		expect(readStored({ ...base(), max_price_man: 1 })).toBeNull();
		expect(readStored(null)).toBeNull();
	});
});
