/**
 * 매수 기준(re_criteria, R2). 화면·서버·MCP가 함께 쓰는 순수 코드(zod 없음 — 클라이언트 번들에 들어가므로).
 * 범위는 house-signal criteria.py 와 같다. 범위 밖 값은 저장하지 않는다(조용히 고치지 않음).
 * 저장 위치: app_settings(key = re_criteria).value  = Criteria + updated_by.
 */

export const CRITERIA_KEY = 're_criteria';
/** 서버 한도(바이트, UTF-8 JSON). DB 안전망은 16,384 */
export const CRITERIA_MAX_BYTES = 8000;
export const CRITERIA_VERSION = 1;
export const CRITERIA_LIMITS = {
	priceMin: 1000,
	priceMax: 1_000_000,
	hhMin: 1,
	hhMax: 20_000,
	tradesMin: 0,
	tradesMax: 50,
	sigunguMax: 60,
	sigunguLen: 20,
	areasMax: 6,
	areaLabelLen: 20,
	areaM2Max: 400
} as const;

/** 시도 정식 이름(17곳) — 칩 순서이기도 하다. short 는 칩·한 줄 요약용 */
export const SIDO_LIST = [
	{ name: '서울특별시', short: '서울' },
	{ name: '경기도', short: '경기' },
	{ name: '인천광역시', short: '인천' },
	{ name: '부산광역시', short: '부산' },
	{ name: '대구광역시', short: '대구' },
	{ name: '대전광역시', short: '대전' },
	{ name: '광주광역시', short: '광주' },
	{ name: '울산광역시', short: '울산' },
	{ name: '세종특별자치시', short: '세종' },
	{ name: '강원특별자치도', short: '강원' },
	{ name: '충청북도', short: '충북' },
	{ name: '충청남도', short: '충남' },
	{ name: '전북특별자치도', short: '전북' },
	{ name: '전라남도', short: '전남' },
	{ name: '경상북도', short: '경북' },
	{ name: '경상남도', short: '경남' },
	{ name: '제주특별자치도', short: '제주' }
] as const;
export const SIDO_NAMES: ReadonlySet<string> = new Set(SIDO_LIST.map((s) => s.name));
export const sidoShort = (name: string): string =>
	SIDO_LIST.find((s) => s.name === name)?.short ?? name;

export interface CriteriaRegion {
	sido: string;
	/** 빈 목록 = 그 시도 전체 */
	sigungu: string[];
}
export interface CriteriaArea {
	key: string;
	label: string;
	min_m2: number;
	max_m2: number;
	enabled: boolean;
}
export interface Criteria {
	version: 1;
	max_price_man: number;
	min_households: number;
	min_trades_180d: number;
	regions: CriteriaRegion[];
	exclude_sigungu: string[];
	areas: CriteriaArea[];
}
/** DB 에 들어가는 값 = Criteria + 저장 주체 */
export type StoredCriteria = Criteria & { updated_by: string };

/** 기본값 = house-signal dashboard/criteria.json (7억 이하·500세대+·서울/경기/인천 전체·84/74/59㎡대·180일 2건+) */
export const DEFAULT_CRITERIA: Criteria = {
	version: 1,
	max_price_man: 70000,
	min_households: 500,
	min_trades_180d: 2,
	regions: [
		{ sido: '서울특별시', sigungu: [] },
		{ sido: '경기도', sigungu: [] },
		{ sido: '인천광역시', sigungu: [] }
	],
	exclude_sigungu: [],
	areas: [
		{ key: '84', label: '84㎡대', min_m2: 79, max_m2: 90, enabled: true },
		{ key: '74', label: '74~76㎡대', min_m2: 70, max_m2: 78.99, enabled: true },
		{ key: '59', label: '59㎡대', min_m2: 55, max_m2: 66.99, enabled: true }
	]
};
export const cloneCriteria = (c: Criteria): Criteria => JSON.parse(JSON.stringify(c)) as Criteria;

export interface CriteriaIssue {
	/** 점 경로(예: regions.1.sido) */
	field: string;
	message: string;
}
export type CriteriaCheck = { ok: true; value: Criteria } | { ok: false; issues: CriteriaIssue[] };

/** 만원 → 억 글자(70000 → 7억, 65000 → 6.5억, 123456 → 12.35억) */
export function formatEok(man: number): string {
	const s = (man / 10000).toFixed(2).replace(/\.?0+$/, '');
	return s + '억';
}
/** 억 입력(소수 1자리까지) → 만원 정수. 숫자가 아니면 null */
export function eokToMan(eok: number): number | null {
	if (!Number.isFinite(eok)) return null;
	return Math.round(eok * 10000);
}

/** 탭 맨 위 한 줄 요약. 예) 7억 이하 · 500세대+ · 서울·경기·인천 · 84·74·59㎡대 */
export function summarizeCriteria(c: Criteria): string {
	const where = c.regions
		.map((r) => sidoShort(r.sido) + (r.sigungu.length ? '(' + r.sigungu.length + ')' : ''))
		.join('·');
	const sizes = c.areas
		.filter((a) => a.enabled)
		.map((a) => a.label.replace(/㎡대$/, ''))
		.join('·');
	return [
		formatEok(c.max_price_man) + ' 이하',
		c.min_households.toLocaleString('ko-KR') + '세대+',
		where + (c.exclude_sigungu.length ? ' (제외\u00a0' + c.exclude_sigungu.length + ')' : ''),
		sizes + '㎡대'
	].join(' · ');
}
