/**
 * 단지별 시세 기록 조회(GET /realestate/complex/{id}/history) + 60초 탭 안 보관.
 * 관심 단지 시트의 큰 차트(ComplexHistory)와 지도 카드의 작은 선(ComplexSpark)이 함께 쓴다 —
 * 같은 단지를 두 곳에서 열어도 요청은 한 번이다(순차는 보관, 동시에 열면 진행 중 요청을 같이 쓴다).
 * 로그인 사용자별 화면이라 보관은 이 탭의 메모리 안에서만 산다.
 */
import type { HistoryModel } from './history';

const CACHE_MS = 60_000;
/** 보관 항목 수 상한(B10 Nit-1). 응답 1건이 최대 ~70KB라 100건이면 상한 ~7MB. 넘으면 가장 오래 안 쓴 것부터 버린다. */
export const CACHE_MAX_ENTRIES = 100;

/** Map의 삽입 순서 = 최근 사용 순서(적중·저장 때 맨 뒤로 옮긴다). 키가 문자열이라 `__proto__` 같은 id도 안전하다. */
const cache = new Map<string, { at: number; model: HistoryModel }>();
/** 진행 중 요청(B10 L-1): 같은 id를 동시에 부르면 같은 Promise를 돌려준다. 끝나면(성공·실패 모두) 지운다. */
const inflight = new Map<string, Promise<HistoryModel>>();

/** 보관을 모두 비운다(로그아웃·사용자 바뀜·쓰기 뒤: 화면 데이터 보관 B16-3이 부른다). */
export function clearHistoryCache(): void {
	cache.clear();
}

/** 60초 안에 받아 둔 기록(없으면 null). 만료된 항목은 지운다. */
export function cachedHistory(id: string, now = Date.now()): HistoryModel | null {
	const hit = cache.get(id);
	if (!hit) return null;
	if (now - hit.at >= CACHE_MS) {
		cache.delete(id);
		return null;
	}
	cache.delete(id);
	cache.set(id, hit);
	return hit.model;
}

function remember(id: string, model: HistoryModel) {
	cache.delete(id);
	cache.set(id, { at: Date.now(), model });
	while (cache.size > CACHE_MAX_ENTRIES) {
		const oldest = cache.keys().next().value;
		if (oldest === undefined) break;
		cache.delete(oldest);
	}
}

async function load(id: string): Promise<HistoryModel> {
	const res = await fetch(`/realestate/complex/${encodeURIComponent(id)}/history`, {
		headers: { accept: 'application/json' }
	});
	if (!res.ok) throw new Error(String(res.status));
	const body = (await res.json()) as HistoryModel;
	if (!body || !Array.isArray(body.points)) throw new Error('shape');
	remember(id, body);
	return body;
}

/** 공유 요청에 부르는 쪽의 중단 신호만 입힌다: 한 호출이 중단돼도 같이 기다리는 다른 호출의 요청은 계속된다. */
function withSignal<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted)
		return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
		signal.addEventListener('abort', onAbort, { once: true });
		p.then(
			(v) => {
				signal.removeEventListener('abort', onAbort);
				resolve(v);
			},
			(e: unknown) => {
				signal.removeEventListener('abort', onAbort);
				reject(e);
			}
		);
	});
}

/**
 * 기록을 불러온다. 실패(HTTP 오류·모양 불일치)는 던진다. 중단(signal)도 던진다.
 * 같은 id가 이미 진행 중이면 그 요청을 같이 쓴다(요청 1번). 모두 중단돼도 요청은 끝까지 가서 보관에 남는다(작은 GET 한 번).
 */
export function fetchHistory(id: string, signal?: AbortSignal): Promise<HistoryModel> {
	if (signal?.aborted)
		return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
	let p = inflight.get(id);
	if (!p) {
		const started: Promise<HistoryModel> = load(id).finally(() => {
			if (inflight.get(id) === started) inflight.delete(id);
		});
		inflight.set(id, started);
		p = started;
	}
	return signal ? withSignal(p, signal) : p;
}
