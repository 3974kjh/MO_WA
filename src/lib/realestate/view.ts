/**
 * FE-12 `/realestate` 주소 규칙(순수). `?tab=brief|trend|subs|watch|map`(확정 5탭, 시안 realestate.html과 같은 순서) ·
 * `?c=<단지 id>`. 탭이 없거나 모르는 값이면 첫 탭(오늘 브리핑)이다. B6: 여섯 번째 탭 `budget`(예산). 지도 코드는 map 탭일 때만 불러온다.
 */
export type RealestateTab = 'brief' | 'trend' | 'subs' | 'watch' | 'map' | 'budget';

export const RE_TABS: ReadonlyArray<{ id: RealestateTab; label: string }> = [
	{ id: 'brief', label: '오늘 브리핑' },
	{ id: 'trend', label: '시세 동향' },
	{ id: 'subs', label: '청약' },
	{ id: 'watch', label: '관심 단지' },
	{ id: 'map', label: '지도' },
	{ id: 'budget', label: '예산' }
];

/** 단지 자료(지도·관심 단지)를 읽는 탭 */
export const COMPLEX_TABS: ReadonlySet<RealestateTab> = new Set(['watch', 'map']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** re-deal-type: 관심 단지·지도 탭의 거래유형. 기본 매매 */
export type RealestateDeal = 'sale' | 'jeonse';

export function parseRealestateDeal(sp: URLSearchParams): RealestateDeal {
	return sp.get('deal') === 'jeonse' ? 'jeonse' : 'sale';
}

export interface RealestateQuery {
	tab: RealestateTab;
	/** 처음 고를 단지(형식 밖이면 null) */
	c: string | null;
	/** re-deal-type: ?deal=jeonse 면 전세, 그 밖·없음은 매매 */
	deal: RealestateDeal;
}

export function parseRealestateQuery(sp: URLSearchParams): RealestateQuery {
	const raw = sp.get('tab');
	const t = RE_TABS.find((x) => x.id === raw);
	const c = sp.get('c');
	return {
		tab: t?.id ?? 'brief',
		c: c && UUID_RE.test(c) ? c.toLowerCase() : null,
		deal: parseRealestateDeal(sp)
	};
}

/**
 * v1.7.9 지도↔카드 연동(handoff §25). `?sel=<id>` = 지속 선택(지도 핀·관심 단지 카드가 같이 따른다),
 * `&go=1` = 다른 탭의 버튼으로 막 넘어옴(도착 동작 1회: 카드는 스크롤·하이라이트, 지도는 이동·링).
 * 화면(클라이언트)에서만 읽는다 — 서버 load 규칙은 그대로.
 */
export interface RealestateSel {
	sel: string | null;
	go: boolean;
}

export function parseRealestateSel(sp: URLSearchParams): RealestateSel {
	const s = sp.get('sel');
	const sel = s && UUID_RE.test(s) ? s.toLowerCase() : null;
	return { sel, go: !!sel && sp.get('go') === '1' };
}

/** 탭 주소. sel·go는 있을 때만 붙인다(base는 resolve('/(app)/realestate')) */
export function realestateHref(
	base: string,
	tab: RealestateTab,
	o: { sel?: string | null; go?: boolean; c?: string | null; deal?: RealestateDeal | null } = {}
): string {
	const q = new URLSearchParams({ tab });
	if (o.deal === 'jeonse') q.set('deal', 'jeonse');
	if (o.c) q.set('c', o.c);
	if (o.sel) {
		q.set('sel', o.sel);
		if (o.go) q.set('go', '1');
	}
	return `${base}?${q.toString()}`;
}
