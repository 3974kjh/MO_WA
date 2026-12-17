/**
 * 단지 점수 근거 조회(GET /realestate/complex/{id}/rationale) + 60초 탭 안 보관(historyClient 와 같은 방식, 더 작게).
 * 같은 단지를 시트에서 다시 열어도 요청은 한 번이고, 동시에 부르면 진행 중 요청을 같이 쓴다. 로그인 사용자별 화면이라 이 탭 메모리 안에서만 산다.
 */
import type { RationaleView } from './rationale';

const CACHE_MS = 60_000;
export const RATIONALE_CACHE_MAX = 50;
const cache = new Map<string, { at: number; view: RationaleView }>();
const inflight = new Map<string, Promise<RationaleView>>();

export function clearRationaleCache(): void {
	cache.clear();
}

export function cachedRationale(id: string, now = Date.now()): RationaleView | null {
	const hit = cache.get(id);
	if (!hit) return null;
	if (now - hit.at >= CACHE_MS) {
		cache.delete(id);
		return null;
	}
	return hit.view;
}

async function load(id: string): Promise<RationaleView> {
	const res = await fetch('/realestate/complex/' + encodeURIComponent(id) + '/rationale', {
		headers: { accept: 'application/json' }
	});
	if (!res.ok) throw new Error(String(res.status));
	const body = (await res.json()) as RationaleView;
	if (!body || !Array.isArray(body.items) || typeof body.hasRationale !== 'boolean')
		throw new Error('shape');
	cache.delete(id);
	cache.set(id, { at: Date.now(), view: body });
	while (cache.size > RATIONALE_CACHE_MAX) {
		const oldest = cache.keys().next().value;
		if (oldest === undefined) break;
		cache.delete(oldest);
	}
	return body;
}

export function fetchRationale(id: string): Promise<RationaleView> {
	let p = inflight.get(id);
	if (!p) {
		const started: Promise<RationaleView> = load(id).finally(() => {
			if (inflight.get(id) === started) inflight.delete(id);
		});
		inflight.set(id, started);
		p = started;
	}
	return p;
}
