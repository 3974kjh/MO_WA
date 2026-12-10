/**
 * 단지별 시세 기록 조회(GET /realestate/complex/{id}/history) + 60초 탭 안 보관.
 * 관심 단지 시트의 큰 차트(ComplexHistory)와 지도 카드의 작은 선(ComplexSpark)이 함께 쓴다 —
 * 같은 단지를 두 곳에서 열어도 요청은 한 번이다. 로그인 사용자별 화면이라 보관은 이 탭의 메모리 안에서만 산다.
 */
import type { HistoryModel } from './history';

const CACHE_MS = 60_000;
const cache: Record<string, { at: number; model: HistoryModel }> = Object.create(null);

/** 60초 안에 받아 둔 기록(없으면 null) */
export function cachedHistory(id: string, now = Date.now()): HistoryModel | null {
	const hit = cache[id];
	return hit && now - hit.at < CACHE_MS ? hit.model : null;
}

/** 기록을 불러온다. 실패(HTTP 오류·모양 불일치)는 던진다. 중단(signal)도 던진다 */
export async function fetchHistory(id: string, signal?: AbortSignal): Promise<HistoryModel> {
	const res = await fetch(`/realestate/complex/${encodeURIComponent(id)}/history`, {
		headers: { accept: 'application/json' },
		signal
	});
	if (!res.ok) throw new Error(String(res.status));
	const body = (await res.json()) as HistoryModel;
	if (!body || !Array.isArray(body.points)) throw new Error('shape');
	cache[id] = { at: Date.now(), model: body };
	return body;
}
