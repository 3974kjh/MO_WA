import { describe, expect, it } from 'vitest';
import { chromeForPath, isMenuNavigation, navKind } from './navTarget';
import { ALL_NAV } from '$lib/components/layout/nav';

const nav = (from: string, to: string, type: string | null = 'link') => ({
	from: { url: new URL(from, 'https://x.test') },
	to: { url: new URL(to, 'https://x.test'), route: { id: '/(app)/stocks' } },
	type
});

describe('isMenuNavigation', () => {
	it('경로가 바뀌면 패널 대상', () => {
		expect(isMenuNavigation(nav('/', '/stocks'))).toBe(true);
		expect(isMenuNavigation(nav('/stocks', '/stocks/005930'))).toBe(true);
		expect(isMenuNavigation(nav('/stocks/005930', '/stocks/000660'))).toBe(true);
		expect(isMenuNavigation(nav('/stocks', '/', 'popstate'))).toBe(true);
	});
	it('쿼리·해시만 바뀌면 대상 아님(필터·쪽 바꾸기)', () => {
		expect(isMenuNavigation(nav('/stocks', '/stocks?f=hold'))).toBe(false);
		expect(isMenuNavigation(nav('/briefings?page=1', '/briefings?page=2'))).toBe(false);
	});
	it('to 또는 from이 없거나 leave·form이면 대상 아님', () => {
		expect(isMenuNavigation({ from: null, to: null })).toBe(false);
		expect(isMenuNavigation({ ...nav('/', '/stocks'), from: null })).toBe(false);
		expect(isMenuNavigation(nav('/', '/stocks', 'leave'))).toBe(false);
		expect(isMenuNavigation(nav('/', '/stocks', 'form'))).toBe(false);
	});
});

describe('navKind (t527 로딩 표시 종류: 최상위 메뉴로 가른다)', () => {
	it('다른 메뉴로 이동 = menu (오버레이만)', () => {
		expect(navKind(nav('/', '/stocks'))).toBe('menu');
		expect(navKind(nav('/briefings', '/portfolio'))).toBe('menu');
		expect(navKind(nav('/portfolio', '/journal?type=buy'))).toBe('menu');
		expect(navKind(nav('/stocks/005930', '/realestate'))).toBe('menu');
		expect(navKind(nav('/settings', '/', 'popstate'))).toBe('menu');
		expect(navKind(nav('/realestate?tab=map', '/principles'))).toBe('menu');
	});
	it('모든 메뉴 쌍은 서로 menu, 자기 자신(주소만 다름)은 in-menu', () => {
		const hrefs = ALL_NAV.map((n) => n.href).filter((h): h is NonNullable<typeof h> => !!h);
		for (const a of hrefs)
			for (const b of hrefs) {
				if (a === b) expect(navKind(nav(a, `${b}?x=1`))).toBe('in-menu');
				else expect(navKind(nav(a, b))).toBe('menu');
			}
	});
	it('같은 메뉴 안(탭·칩·쿼리·상세·하위 경로) = in-menu (카드만)', () => {
		expect(navKind(nav('/realestate?tab=map', '/realestate?tab=trend'))).toBe('in-menu');
		expect(navKind(nav('/realestate?tab=trend&src=a', '/realestate?tab=trend&src=b'))).toBe(
			'in-menu'
		);
		expect(navKind(nav('/briefings?page=1', '/briefings?page=2'))).toBe('in-menu');
		expect(navKind(nav('/briefings', '/briefings/2026-12-08'))).toBe('in-menu');
		expect(navKind(nav('/briefings/2026-12-08', '/briefings/2026-12-07/abc?mode=detail'))).toBe(
			'in-menu'
		);
		expect(navKind(nav('/stocks', '/stocks/005930'))).toBe('in-menu');
		expect(navKind(nav('/stocks/005930', '/stocks/000660'))).toBe('in-menu');
		expect(navKind(nav('/journal?q=a', '/journal?q=ab'))).toBe('in-menu');
		expect(navKind(nav('/journal', '/journal/abc'))).toBe('in-menu');
		expect(navKind(nav('/settings', '/settings/audit'))).toBe('in-menu');
		expect(navKind(nav('/assets', '/assets?m=2026-11'))).toBe('in-menu');
		// B16 t576: 자산·현금흐름은 포트폴리오와 다른 메뉴
		expect(navKind(nav('/portfolio', '/assets'))).toBe('menu');
		expect(navKind(nav('/realestate', '/realestate/briefs/2026-12-08/x'))).toBe('in-menu');
		expect(navKind(nav('/?a=1', '/?a=2'))).toBe('in-menu');
	});
	it('분석 리포트(/analyses)는 종목 메뉴, 투자 원칙(/principles)은 rules 메뉴로 본다 — 문자열 앞부분이 아니라 섹션으로 가른다', () => {
		expect(navKind(nav('/stocks/005930', '/analyses/abc'))).toBe('in-menu');
		expect(navKind(nav('/analyses/abc', '/stocks'))).toBe('in-menu');
		expect(navKind(nav('/analyses/abc', '/realestate'))).toBe('menu');
		expect(navKind(nav('/principles', '/principles?x=1'))).toBe('in-menu');
		expect(navKind(nav('/stocks', '/stocks-extra'))).toBe('menu'); // 접두 문자열이 같아도 같은 메뉴가 아니다
	});
	it('알 수 없는 경로는 같은 메뉴로 보지 않는다(menu)', () => {
		expect(navKind(nav('/nope', '/nope/2'))).toBe('menu');
		expect(navKind(nav('/', '/nope'))).toBe('menu');
	});
	it('표시 없음: 같은 주소·해시만 바뀜·떠남·폼·출발지/목적지 없음', () => {
		expect(navKind(nav('/stocks?a=1', '/stocks?a=1'))).toBeNull();
		expect(navKind(nav('/stocks', '/stocks#top'))).toBeNull();
		expect(navKind(nav('/', '/stocks', 'leave'))).toBeNull();
		expect(navKind(nav('/stocks', '/stocks?x=1', 'form'))).toBeNull();
		expect(navKind({ from: null, to: null })).toBeNull();
		expect(navKind({ ...nav('/', '/stocks'), from: null })).toBeNull();
	});
});

describe('chromeForPath (이동 중 셸 표시)', () => {
	it('메뉴 경로는 그 섹션이 활성이고 제목은 메뉴 이름', () => {
		expect(chromeForPath('/portfolio')).toMatchObject({
			current: 'portfolio',
			title: '포트폴리오'
		});
		expect(chromeForPath('/')).toMatchObject({ current: 'dashboard', title: '홈', backHref: null });
	});
	it('상세는 상위 섹션 활성, 뒤로는 상위 경로', () => {
		expect(chromeForPath('/stocks/005930')).toEqual({
			current: 'stocks',
			title: '종목',
			backHref: '/stocks'
		});
	});
	it('분석 리포트는 뒤로를 비운다(들어온 화면은 데이터가 와야 안다)', () => {
		expect(chromeForPath('/analyses/abc')).toMatchObject({ current: 'stocks', backHref: null });
	});
});
