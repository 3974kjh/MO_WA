import { describe, expect, it } from 'vitest';
import {
	COMPLEX_TABS,
	parseRealestateQuery,
	parseRealestateSel,
	realestateHref,
	RE_TABS
} from './view';

const q = (s: string) => parseRealestateQuery(new URLSearchParams(s));

describe('FE-12 /realestate 주소', () => {
	it('확정 6탭 순서(시안 5탭 + B6 예산)', () => {
		expect(RE_TABS.map((t) => t.id)).toEqual(['brief', 'trend', 'subs', 'watch', 'map', 'budget']);
		expect(RE_TABS.map((t) => t.label)).toEqual([
			'오늘 브리핑',
			'시세 동향',
			'청약',
			'관심 단지',
			'지도',
			'예산'
		]);
	});
	it('여섯 탭이 모두 열린다 · 없거나 모르는 값은 첫 탭(오늘 브리핑)', () => {
		expect(q('').tab).toBe('brief');
		expect(q('tab=zzz').tab).toBe('brief');
		for (const t of RE_TABS) expect(q(`tab=${t.id}`).tab).toBe(t.id);
	});
	it('단지 자료는 관심 단지·지도 탭만 읽는다', () => {
		expect([...COMPLEX_TABS].sort()).toEqual(['map', 'watch']);
	});
	it('예산 탭은 단지 자료 읽기 목록(COMPLEX_TABS)에 없다 — 자체 읽기를 따로 한다', () => {
		expect(COMPLEX_TABS.has('budget')).toBe(false);
	});
	it('c는 uuid 형식만', () => {
		expect(q('c=0A1B2C3D-0000-4000-8000-000000000001').c).toBe(
			'0a1b2c3d-0000-4000-8000-000000000001'
		);
		expect(q('c=../x').c).toBeNull();
		expect(q('').c).toBeNull();
	});
});

describe('v1.7.9 sel·go(지도↔카드 연동)', () => {
	const U = '00000000-0000-4000-8000-0000000000AB';
	it('sel은 uuid만(소문자), go=1은 sel이 있을 때만', () => {
		expect(parseRealestateSel(new URLSearchParams(`sel=${U}&go=1`))).toEqual({
			sel: U.toLowerCase(),
			go: true
		});
		expect(parseRealestateSel(new URLSearchParams(`sel=${U}`))).toEqual({
			sel: U.toLowerCase(),
			go: false
		});
		expect(parseRealestateSel(new URLSearchParams('sel=<b>&go=1'))).toEqual({
			sel: null,
			go: false
		});
		expect(parseRealestateSel(new URLSearchParams('go=1'))).toEqual({ sel: null, go: false });
	});
	it('주소: tab → c → sel → go 순, 없는 값은 붙이지 않는다', () => {
		expect(realestateHref('/realestate', 'map')).toBe('/realestate?tab=map');
		expect(realestateHref('/realestate', 'map', { sel: 'x', go: true })).toBe(
			'/realestate?tab=map&sel=x&go=1'
		);
		expect(realestateHref('/realestate', 'watch', { sel: null, go: true })).toBe(
			'/realestate?tab=watch'
		);
	});
});
