/**
 * B6 관심 단지 카드의 작은 '가능' 표시. 예산 탭이 마지막으로 계산해 이 기기(localStorage)에 남긴 '지금 가능' 단지 id를
 * 읽기만 한다. 동기 클로저에 들어가므로 계산 코드(budget.ts)는 가져오지 않는다 — 아주 작게 유지.
 */
export const CAN_STORAGE_KEY = 'mowa.re.budget.can.v1';
/** 이 기간(일)이 지난 계산은 카드에 쓰지 않는다(가격·가계가 바뀌었을 수 있음) */
export const CAN_MAX_AGE_DAYS = 7;

export type CanState = { ids: Set<string>; at: number | null };

/** 저장된 '지금 가능' 목록과 계산 시각. 7일이 지났거나 깨졌으면 빈 목록·at null. */
export function readCanState(storage: Pick<Storage, 'getItem'> | null, now = Date.now()): CanState {
	const none: CanState = { ids: new Set(), at: null };
	try {
		const j = JSON.parse(storage?.getItem(CAN_STORAGE_KEY) ?? 'null') as {
			at?: unknown;
			ids?: unknown;
		} | null;
		if (!j || typeof j.at !== 'number' || !Array.isArray(j.ids)) return none;
		if (now - j.at > CAN_MAX_AGE_DAYS * 86_400_000 || j.at > now + 3_600_000) return none;
		return { ids: new Set(j.ids.filter((x): x is string => typeof x === 'string')), at: j.at };
	} catch {
		return none;
	}
}

export function readCanIds(
	storage: Pick<Storage, 'getItem'> | null,
	now = Date.now()
): Set<string> {
	return readCanState(storage, now).ids;
}

/**
 * B6 Nit: 표시가 예산 탭을 다시 열기 전까지 갱신되지 않으므로, 언제 계산한 값인지 함께 보여 준다.
 * 날짜는 이 기기 달력(사용자 시간대) 기준으로 센다.
 */
export function canAgeLabel(at: number | null, now = Date.now()): string {
	if (at === null) return '';
	const day = (t: number) => {
		const d = new Date(t);
		return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
	};
	const n = Math.max(0, day(now) - day(at));
	return n === 0 ? '오늘 예산 탭 계산' : `${n}일 전 예산 탭 계산`;
}
