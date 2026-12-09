/**
 * 이동 중 셸 표시(사이드바 활성 항목·상단바 제목·뒤로)를 목적지 기준으로 바꾸는 순수 함수.
 * isMenuNavigation은 셸 표시용(경로가 바뀌는 이동만). 로딩 표시 종류는 navKind(t527)가 정한다.
 */
import type { NavKind } from './navProgress';
import {
	ALL_NAV,
	backHrefFromPath,
	sectionFromPath,
	type SectionId
} from '$lib/components/layout/nav';

export interface NavLike {
	from?: { url: URL } | null;
	to?: { url: URL; route: { id: string | null } } | null;
	type?: string | null;
}

/** 경로가 바뀌는 앱 안 이동인가 (패널 대상) */
export function isMenuNavigation(nav: NavLike): boolean {
	if (!nav.to || !nav.from) return false;
	if (nav.type === 'leave' || nav.type === 'form') return false;
	return nav.to.url.pathname !== nav.from.url.pathname;
}

/**
 * t527 로딩 표시 종류. 출발·도착 경로의 최상위 메뉴(sectionFromPath)로 가른다.
 *  - null      : 표시 없음(주소가 같음·해시만 바뀜·떠남·폼 처리)
 *  - 'menu'    : 다른 메뉴로 이동 → 오버레이만
 *  - 'in-menu' : 같은 메뉴 안(탭·칩·쿼리·상세·하위 경로) → 카드만
 * 메뉴를 알 수 없는 경로(null)는 같은 메뉴로 보지 않는다(안전하게 오버레이 쪽).
 */
export function navKind(nav: NavLike): NavKind | null {
	if (!nav.to || !nav.from) return null;
	if (nav.type === 'leave' || nav.type === 'form') return null;
	const a = nav.from.url;
	const b = nav.to.url;
	if (a.pathname === b.pathname && a.search === b.search) return null;
	const section = sectionFromPath(b.pathname);
	return section !== null && section === sectionFromPath(a.pathname) ? 'in-menu' : 'menu';
}

export interface NavChrome {
	current: SectionId | null;
	title: string | undefined;
	backHref: string | null | undefined;
}

/** 목적지 경로의 셸 표시. 상세 제목(종목명 등)은 데이터가 와야 알므로 섹션 이름을 쓴다. */
export function chromeForPath(pathname: string): NavChrome {
	const current = sectionFromPath(pathname);
	const title = ALL_NAV.find((n) => n.id === current)?.label;
	// 분석 리포트의 '뒤로'는 화면이 정한다(들어온 종목). 아직 모르면 비운다.
	const backHref = pathname.startsWith('/analyses/') ? null : backHrefFromPath(pathname);
	return { current, title, backHref };
}
