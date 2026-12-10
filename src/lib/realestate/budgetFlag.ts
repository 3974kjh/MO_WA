/**
 * B6 관심 단지 카드의 작은 '가능' 표시. 예산 탭이 마지막으로 계산해 이 기기(localStorage)에 남긴 '지금 가능' 단지 id를
 * 읽기만 한다. 동기 클로저에 들어가므로 계산 코드(budget.ts)는 가져오지 않는다 — 아주 작게 유지.
 */
export const CAN_STORAGE_KEY = 'mowa.re.budget.can.v1';
/** 이 기간(일)이 지난 계산은 카드에 쓰지 않는다(가격·가계가 바뀌었을 수 있음) */
export const CAN_MAX_AGE_DAYS = 7;

export function readCanIds(
	storage: Pick<Storage, 'getItem'> | null,
	now = Date.now()
): Set<string> {
	try {
		const j = JSON.parse(storage?.getItem(CAN_STORAGE_KEY) ?? 'null') as {
			at?: unknown;
			ids?: unknown;
		} | null;
		if (!j || typeof j.at !== 'number' || !Array.isArray(j.ids)) return new Set();
		if (now - j.at > CAN_MAX_AGE_DAYS * 86_400_000 || j.at > now + 3_600_000) return new Set();
		return new Set(j.ids.filter((x): x is string => typeof x === 'string'));
	} catch {
		return new Set();
	}
}
