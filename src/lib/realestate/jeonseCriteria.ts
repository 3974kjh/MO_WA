/**
 * re-deal-type: 전세 기준(re_jeonse_criteria). 매수 기준(re_criteria)과 완전히 분리된 app_settings 키.
 * 기본값: 서울, 전세보증금 4억 이하, 세대수·평형 제한 없음(null). 순수 코드(클라이언트에서도 요약 문구에 씀).
 */
import { SIDO_NAMES, formatEok, sidoShort, type CriteriaRegion } from './criteriaCore';

export const JEONSE_CRITERIA_KEY = 're_jeonse_criteria';

export interface JeonseCriteria {
	version: 1;
	/** 전세보증금 최대(만원 정수) */
	max_deposit_man: number;
	regions: CriteriaRegion[];
	/** null = 제한 없음 */
	min_households: number | null;
	areas: { key: string; label: string; min_m2: number; max_m2: number; enabled: boolean }[];
}

export const DEFAULT_JEONSE_CRITERIA: JeonseCriteria = {
	version: 1,
	max_deposit_man: 40000,
	regions: [{ sido: '서울특별시', sigungu: [] }],
	min_households: null,
	areas: []
};

const isObj = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === 'object' && !Array.isArray(v);

/** 저장된 값 검증. 모양이 맞지 않으면 null(기본값 취급). updated_by 는 무시 */
export function readJeonseCriteria(raw: unknown): JeonseCriteria | null {
	if (!isObj(raw) || raw.version !== 1) return null;
	const dep = raw.max_deposit_man;
	if (typeof dep !== 'number' || !Number.isInteger(dep) || dep < 1000 || dep > 1_000_000)
		return null;
	if (!Array.isArray(raw.regions) || raw.regions.length === 0 || raw.regions.length > 17)
		return null;
	const regions: CriteriaRegion[] = [];
	for (const r of raw.regions) {
		if (!isObj(r) || typeof r.sido !== 'string' || !SIDO_NAMES.has(r.sido)) return null;
		const sg = r.sigungu ?? [];
		if (!Array.isArray(sg) || sg.some((x) => typeof x !== 'string' || x.length > 20)) return null;
		regions.push({ sido: r.sido, sigungu: sg as string[] });
	}
	const hh = raw.min_households ?? null;
	if (hh !== null && (typeof hh !== 'number' || !Number.isInteger(hh) || hh < 1 || hh > 20000))
		return null;
	const areas = raw.areas ?? [];
	if (!Array.isArray(areas)) return null;
	return {
		version: 1,
		max_deposit_man: dep,
		regions,
		min_households: hh as number | null,
		areas: areas as JeonseCriteria['areas']
	};
}

/** 예) 서울 · 4억 이하 · 세대수 제한 없음 */
export function summarizeJeonseCriteria(c: JeonseCriteria): string {
	const where = c.regions
		.map((r) => sidoShort(r.sido) + (r.sigungu.length ? '(' + r.sigungu.length + ')' : ''))
		.join('·');
	const parts = [where, `${formatEok(c.max_deposit_man)} 이하`];
	if (c.min_households != null) parts.push(`${c.min_households}세대+`);
	return parts.join(' · ');
}
