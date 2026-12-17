/**
 * 내비게이션 정의 (FE-01, H §2·§3, DS §5·§6, 시안 shared/shell.js NAV)
 * 1차 = 홈·브리핑·포트폴리오·매매일지 / '투자'(v1.6.2 B안) = 종목·부동산·투자 원칙 / 곧 열려요 = (비어 있으면 그룹을 숨김)
 * IP-1(PM이 전한 사용자 결정 2026-11-30, handoff §27-1 v1.7.11): 투자 원칙 열림(/principles), '투자' 묶음 3번째. id는 'rules' 그대로, 경로 principles → rules 매핑.
 * FE-11(PM이 전한 사용자 결정 2026-11-28): 종목 열림, 설정 열림.
 * FE-12 골격(PM이 전한 사용자 결정 2026-11-28 21:48): 부동산 열림(지금은 지도 탭만, 나머지 탭은 화면 안에서 '준비 중').
 */
export type SectionId =
	| 'dashboard'
	| 'briefings'
	| 'portfolio'
	| 'assets'
	| 'journal'
	| 'goal'
	| 'stocks'
	| 'realestate'
	| 'rules'
	| 'archive'
	| 'settings';

export type NavIcon =
	| 'house'
	| 'file-text'
	| 'chart-pie'
	| 'wallet'
	| 'notebook'
	| 'target'
	| 'chart-line'
	| 'building'
	| 'shield'
	| 'archive'
	| 'settings';

export interface NavEntry {
	id: SectionId;
	label: string;
	icon: NavIcon;
	/** 없으면 disabled('준비 중') */
	href?:
		| '/'
		| '/briefings'
		| '/portfolio'
		| '/assets'
		| '/journal'
		| '/goal'
		| '/archive'
		| '/settings'
		| '/stocks'
		| '/realestate'
		| '/principles';
	/** 확인 대기 pill을 붙이는 항목 */
	pendingBadge?: boolean;
}

export const PRIMARY_NAV: NavEntry[] = [
	{ id: 'dashboard', label: '홈', icon: 'house', href: '/' },
	{ id: 'briefings', label: '브리핑', icon: 'file-text', href: '/briefings' },
	{
		id: 'portfolio',
		label: '포트폴리오',
		icon: 'chart-pie',
		href: '/portfolio',
		pendingBadge: true
	},
	{ id: 'assets', label: '자산', icon: 'wallet', href: '/assets' },
	{ id: 'journal', label: '매매일지', icon: 'notebook', href: '/journal' }
];

/**
 * '투자' 묶음(v1.6.2 B안): PC 사이드바 접기 · 태블릿 레일 플라이아웃 · 모바일 더보기가 같은 목록을 쓴다.
 * 사이드바 기본 목록(PRIMARY_NAV)에는 넣지 않는다. 기업분석은 메뉴가 없다(종목 상세에서 들어감).
 * 목표 전략(/goal, 사용자 확정 2026-12-18 00:07): 투자 묶음 첫 항목, 모바일은 더보기 시트 '투자' 그룹.
 */
export const INVEST_NAV: NavEntry[] = [
	{ id: 'goal', label: '목표 전략', icon: 'target', href: '/goal' },
	{ id: 'stocks', label: '종목', icon: 'chart-line', href: '/stocks' },
	{ id: 'realestate', label: '부동산', icon: 'building', href: '/realestate' },
	{ id: 'rules', label: '투자 원칙', icon: 'shield', href: '/principles' }
];

/** '곧 열려요' */
export const SOON_NAV: NavEntry[] = [];

/** '관리' 그룹(디자인 v1.1: 사이드바 하단 '관리' / 더보기 시트 '관리' 그룹). */
export const ACCOUNT_NAV: NavEntry[] = [
	{ id: 'archive', label: '보관함', icon: 'archive', href: '/archive' },
	{ id: 'settings', label: '설정', icon: 'settings', href: '/settings' }
];

/**
 * B16(t576) 모바일 하단 탭: 탭 4 + 더보기를 지키려고 '자산'은 탭에서 빼고 더보기 시트 첫 그룹에 둔다(PC·태블릿 사이드바는 PRIMARY_NAV 그대로 포트폴리오 바로 옆).
 */
export const TAB_NAV: NavEntry[] = PRIMARY_NAV.filter((n) => n.id !== 'assets');
export const MORE_ASSETS_NAV: NavEntry[] = PRIMARY_NAV.filter((n) => n.id === 'assets');

export const ALL_NAV: NavEntry[] = [...PRIMARY_NAV, ...INVEST_NAV, ...SOON_NAV, ...ACCOUNT_NAV];

/**
 * 로그아웃 폼 액션 경로(전용 라우트 src/routes/logout, 기본 액션).
 * 셸·더보기 시트·홈이 모두 이 값을 쓴다. `/`의 위치와 무관하게 어느 화면에서도 같은 경로다.
 */
export const LOGOUT_PATH = '/logout' as const;
/** t513 개발 문서(외부, 새 탭) — 로그인 뒤 화면(사이드바 맨 아래·더보기 맨 아래·설정)에만 */
export const DEV_DOCS_URL = 'https://3974kjh.github.io/finance-dashboard/' as const;

/** 경로 → 현재 섹션. 상세 경로(/briefings/2026-11-20)도 상위 섹션으로 본다. */
export function sectionFromPath(pathname: string): SectionId | null {
	if (pathname === '/') return 'dashboard';
	const seg = pathname.split('/')[1];
	// 분석 리포트(/analyses/[slug])는 종목 아래로 본다(메뉴 없음, DS §6).
	if (seg === 'analyses') return 'stocks';
	// 투자 원칙(/principles)은 섹션 id 'rules'(§27-1: id를 바꾸지 않고 매핑만)
	if (seg === 'principles') return 'rules';
	return ALL_NAV.find((n) => n.id === seg)?.id ?? null;
}

/** 상세 화면이면 돌아갈 상위 경로(모바일 상단바 '뒤로'). 섹션 루트면 null */
export function backHrefFromPath(pathname: string): string | null {
	const parts = pathname.split('/').filter(Boolean);
	if (parts.length < 2) return null;
	return '/' + parts.slice(0, -1).join('/');
}
