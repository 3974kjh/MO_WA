/**
 * 매수 기준 검증·비교(서버 저장 경로와 패널이 쓴다). 화면 맨 위 한 줄 요약은 가볍게 두려고 criteriaCore 와 나눴다 — 요약만 쓰는 쪽은 이 파일을 안 끌고 온다.
 * 규칙은 house-signal criteria.py 와 같다(R2 PLAN §3).
 */
import {
	CRITERIA_LIMITS,
	CRITERIA_MAX_BYTES,
	CRITERIA_VERSION,
	SIDO_NAMES,
	SIDO_LIST,
	type Criteria,
	type CriteriaArea,
	type CriteriaCheck,
	type CriteriaIssue,
	type CriteriaRegion
} from './criteriaCore';

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const INT = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const NUM = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const KEYS = [
	'version',
	'max_price_man',
	'min_households',
	'min_trades_180d',
	'regions',
	'exclude_sigungu',
	'areas'
];

function nameList(v: unknown, field: string, issues: CriteriaIssue[]): string[] {
	const out: string[] = [];
	if (!Array.isArray(v)) {
		issues.push({ field, message: '목록이어야 해요' });
		return out;
	}
	if (v.length > CRITERIA_LIMITS.sigunguMax)
		issues.push({ field, message: '최대 ' + CRITERIA_LIMITS.sigunguMax + '개예요' });
	const seen = new Set<string>();
	v.forEach((x, i) => {
		const f = field + '.' + i;
		if (typeof x !== 'string' || !x.trim())
			return void issues.push({ field: f, message: '이름이 비었어요' });
		const s = x.trim();
		if (s.length > CRITERIA_LIMITS.sigunguLen)
			return void issues.push({
				field: f,
				message: '이름은 ' + CRITERIA_LIMITS.sigunguLen + '자 이하예요'
			});
		if (hasControl(s)) return void issues.push({ field: f, message: '쓸 수 없는 문자가 있어요' });
		if (seen.has(s))
			return void issues.push({ field: f, message: '같은 이름이 두 번 있어요: ' + s });
		seen.add(s);
		out.push(s);
	});
	return out;
}

/** 줄바꿈·제어 문자(0x00~0x1f) 또는 짝 없는 서로게이트(\ud800~\udfff) 포함 여부 — 저장·감사 기록에서 깨지는 글자를 검사에서 미리 거절 */
function hasControl(s: string): boolean {
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c < 32) return true;
		if (c >= 0xd800 && c <= 0xdbff) {
			const n = s.charCodeAt(i + 1);
			if (n >= 0xdc00 && n <= 0xdfff) i++;
			else return true;
		} else if (c >= 0xdc00 && c <= 0xdfff) return true;
	}
	return false;
}

/**
 * 검증. 알 수 없는 키·범위 밖 값은 모두 거절한다. updated_by 는 서버가 정하는 값이라 들어 있어도 무시(덮어씀).
 * 통과하면 정리된 값(이름 앞뒤 공백 제거)을 돌려준다.
 */
export function validateCriteria(raw: unknown): CriteriaCheck {
	const issues: CriteriaIssue[] = [];
	if (!isObj(raw))
		return { ok: false, issues: [{ field: '', message: '기준 값이 객체가 아니에요' }] };
	for (const k of Object.keys(raw))
		if (!KEYS.includes(k) && k !== 'updated_by')
			issues.push({ field: k, message: '알 수 없는 항목이에요' });
	if (raw.version !== undefined && raw.version !== CRITERIA_VERSION)
		issues.push({ field: 'version', message: 'version 은 1 이에요' });
	const L = CRITERIA_LIMITS;
	const price = raw.max_price_man;
	if (!INT(price) || price < L.priceMin || price > L.priceMax)
		issues.push({
			field: 'max_price_man',
			message: '최대 가격은 ' + L.priceMin + '~' + L.priceMax + '만원(정수)이에요'
		});
	const hh = raw.min_households;
	if (!INT(hh) || hh < L.hhMin || hh > L.hhMax)
		issues.push({ field: 'min_households', message: '최소 세대수는 1~20000(정수)이에요' });
	const tr = raw.min_trades_180d;
	if (!INT(tr) || tr < L.tradesMin || tr > L.tradesMax)
		issues.push({ field: 'min_trades_180d', message: '최소 거래 건수는 0~50(정수)이에요' });

	const regions: CriteriaRegion[] = [];
	if (!Array.isArray(raw.regions) || raw.regions.length === 0)
		issues.push({ field: 'regions', message: '지역을 1곳 이상 골라 주세요' });
	else if (raw.regions.length > SIDO_LIST.length)
		issues.push({ field: 'regions', message: '지역이 너무 많아요' });
	else {
		const seen = new Set<string>();
		raw.regions.forEach((r, i) => {
			const f = 'regions.' + i;
			if (!isObj(r)) return void issues.push({ field: f, message: '지역 값이 객체가 아니에요' });
			for (const k of Object.keys(r))
				if (k !== 'sido' && k !== 'sigungu')
					issues.push({ field: f + '.' + k, message: '알 수 없는 항목이에요' });
			const sido = typeof r.sido === 'string' ? r.sido.trim() : '';
			if (!SIDO_NAMES.has(sido))
				issues.push({
					field: f + '.sido',
					message: '시도는 정식 이름이어야 해요(예: 서울특별시, 경기도, 인천광역시)'
				});
			else if (seen.has(sido))
				issues.push({ field: f + '.sido', message: '같은 시도가 두 번 있어요' });
			seen.add(sido);
			const sg = nameList(r.sigungu ?? [], f + '.sigungu', issues);
			regions.push({ sido, sigungu: sg });
		});
	}
	const exclude =
		raw.exclude_sigungu === undefined
			? []
			: nameList(raw.exclude_sigungu, 'exclude_sigungu', issues);

	const areas: CriteriaArea[] = [];
	if (!Array.isArray(raw.areas) || raw.areas.length === 0)
		issues.push({ field: 'areas', message: '평형 목록이 비었어요' });
	else if (raw.areas.length > L.areasMax)
		issues.push({ field: 'areas', message: '평형은 최대 ' + L.areasMax + '개예요' });
	else {
		const seen = new Set<string>();
		raw.areas.forEach((a, i) => {
			const f = 'areas.' + i;
			if (!isObj(a)) return void issues.push({ field: f, message: '평형 값이 객체가 아니에요' });
			for (const k of Object.keys(a))
				if (!['key', 'label', 'min_m2', 'max_m2', 'enabled'].includes(k))
					issues.push({ field: f + '.' + k, message: '알 수 없는 항목이에요' });
			const key = typeof a.key === 'string' ? a.key.trim() : '';
			if (!/^[a-z0-9]{1,8}$/.test(key))
				issues.push({ field: f + '.key', message: 'key 는 영문 소문자·숫자 1~8자예요' });
			else if (seen.has(key))
				issues.push({ field: f + '.key', message: '같은 key 가 두 번 있어요' });
			seen.add(key);
			const label = typeof a.label === 'string' ? a.label.trim() : '';
			if (!label || label.length > L.areaLabelLen || hasControl(label))
				issues.push({ field: f + '.label', message: '이름은 1~' + L.areaLabelLen + '자예요' });
			const lo = a.min_m2;
			const hi = a.max_m2;
			if (!NUM(lo) || !NUM(hi) || !(0 < lo && lo < hi && hi < L.areaM2Max))
				issues.push({ field: f + '.min_m2', message: '면적은 0 < 최소 < 최대 < 400㎡예요' });
			if (typeof a.enabled !== 'boolean')
				issues.push({ field: f + '.enabled', message: 'enabled 는 true/false 예요' });
			areas.push({
				key,
				label,
				min_m2: NUM(lo) ? lo : 0,
				max_m2: NUM(hi) ? hi : 0,
				enabled: a.enabled === true
			});
		});
		if (!areas.some((a) => a.enabled))
			issues.push({ field: 'areas', message: '켜진 평형이 1개 이상이어야 해요' });
	}
	if (issues.length) return { ok: false, issues: issues.slice(0, 20) };
	const value: Criteria = {
		version: 1,
		max_price_man: price as number,
		min_households: hh as number,
		min_trades_180d: tr as number,
		regions,
		exclude_sigungu: exclude,
		areas
	};
	const bytes = criteriaBytes(value);
	if (bytes > CRITERIA_MAX_BYTES)
		return {
			ok: false,
			issues: [
				{ field: '', message: '기준이 너무 커요(' + bytes + ' / ' + CRITERIA_MAX_BYTES + '바이트)' }
			]
		};
	return { ok: true, value };
}

export function criteriaBytes(c: unknown): number {
	return new TextEncoder().encode(
		JSON.stringify({ ...(c as object), updated_by: 'bot:xxxxxxxxxxxxxxxxxxxx' })
	).length;
}

/** 저장된 값(DB)을 화면·도구가 쓸 모양으로. 못 읽는 값이면 null(= 기본값 취급) */
export function readStored(raw: unknown): { criteria: Criteria; updatedBy: string | null } | null {
	const c = validateCriteria(raw);
	if (!c.ok) return null;
	const by = isObj(raw) && typeof raw.updated_by === 'string' ? raw.updated_by.slice(0, 40) : null;
	return { criteria: c.value, updatedBy: by };
}

/** 두 기준이 같은 뜻인지(저장 주체 제외). 같은 값 다시 저장은 쓰지 않는다 */
export function sameCriteria(a: Criteria, b: Criteria): boolean {
	return canonical(a) === canonical(b);
}
function canonical(c: Criteria): string {
	return JSON.stringify({
		v: c.version,
		p: c.max_price_man,
		h: c.min_households,
		t: c.min_trades_180d,
		r: c.regions
			.map((r) => [r.sido, [...r.sigungu].sort()])
			.sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
		x: [...c.exclude_sigungu].sort(),
		a: c.areas
			.map((a) => [a.key, a.label, a.min_m2, a.max_m2, a.enabled])
			.sort((x, y) => String(x[0]).localeCompare(String(y[0])))
	});
}
