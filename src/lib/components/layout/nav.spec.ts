import { describe, expect, it } from 'vitest';
import {
	ACCOUNT_NAV,
	backHrefFromPath,
	INVEST_NAV,
	LOGOUT_PATH,
	MORE_ASSETS_NAV,
	PRIMARY_NAV,
	TAB_NAV,
	sectionFromPath,
	SOON_NAV
} from './nav';

describe('FE-01 내비 정의', () => {
	it('1차(사이드바): 포트폴리오 바로 옆에 자산(B16), 하단 탭은 자산 없는 4개, 포트폴리오에만 대기 pill', () => {
		expect(PRIMARY_NAV.map((n) => n.label)).toEqual([
			'홈',
			'브리핑',
			'포트폴리오',
			'자산',
			'매매일지'
		]);
		expect(TAB_NAV.map((n) => n.label)).toEqual(['홈', '브리핑', '포트폴리오', '매매일지']);
		expect(MORE_ASSETS_NAV.map((n) => [n.label, n.href, n.icon])).toEqual([
			['자산', '/assets', 'wallet']
		]);
		expect(sectionFromPath('/assets')).toBe('assets');
		expect(sectionFromPath('/assets/x')).toBe('assets');
		expect(sectionFromPath('/portfolio/household')).toBe('portfolio');
		expect(PRIMARY_NAV.filter((n) => n.pendingBadge).map((n) => n.id)).toEqual(['portfolio']);
	});
	it("FE-11·FE-12·IP-1 '투자' 묶음: 종목·부동산·투자 원칙 열림, 기업분석 메뉴 없음", () => {
		expect(INVEST_NAV.map((n) => [n.label, n.href])).toEqual([
			['목표 전략', '/goal'],
			['종목', '/stocks'],
			['부동산', '/realestate'],
			['투자 원칙', '/principles']
		]);
		expect(sectionFromPath('/realestate')).toBe('realestate');
		expect(sectionFromPath('/principles')).toBe('rules');
		expect(sectionFromPath('/principles/x')).toBe('rules');
		expect(INVEST_NAV.find((n) => n.href === '/principles')?.id).toBe('rules');
		expect(SOON_NAV).toEqual([]);
		expect(sectionFromPath('/stocks')).toBe('stocks');
		expect(sectionFromPath('/stocks/005930')).toBe('stocks');
		expect(sectionFromPath('/analyses/plan-108490')).toBe('stocks');
	});
	it('목표 전략(/goal): 투자 묶음 첫 항목, 상세 경로도 같은 섹션, 1차·하단 탭에는 없음', () => {
		expect(INVEST_NAV[0]).toEqual({
			id: 'goal',
			label: '목표 전략',
			icon: 'target',
			href: '/goal'
		});
		expect(sectionFromPath('/goal')).toBe('goal');
		expect(sectionFromPath('/goal/x')).toBe('goal');
		expect(sectionFromPath('/goals')).toBeNull();
		expect(PRIMARY_NAV.some((n) => n.id === 'goal')).toBe(false);
		expect(TAB_NAV.some((n) => n.id === 'goal')).toBe(false);
	});
	it('경로 → 현재 섹션', () => {
		expect(sectionFromPath('/')).toBe('dashboard');
		expect(sectionFromPath('/briefings')).toBe('briefings');
		expect(sectionFromPath('/briefings/2026-11-20')).toBe('briefings');
		expect(sectionFromPath('/journal/abc')).toBe('journal');
		expect(sectionFromPath('/login')).toBeNull();
	});
	it('로그아웃은 `/` 위치와 무관한 전용 경로', () => {
		expect(LOGOUT_PATH).toBe('/logout');
	});
	it('상세 화면만 뒤로 경로를 가진다', () => {
		expect(backHrefFromPath('/briefings')).toBeNull();
		expect(backHrefFromPath('/briefings/2026-11-20')).toBe('/briefings');
		expect(backHrefFromPath('/')).toBeNull();
	});
});

describe('FE-08·FE-11 관리 그룹', () => {
	it('보관함 /archive, 설정 /settings 모두 열림', () => {
		expect(ACCOUNT_NAV.find((n) => n.id === 'archive')?.href).toBe('/archive');
		expect(ACCOUNT_NAV.find((n) => n.id === 'settings')?.href).toBe('/settings');
		expect(sectionFromPath('/archive')).toBe('archive');
		expect(sectionFromPath('/settings')).toBe('settings');
	});
});
