/** 성과 API 호출(브라우저). 실패·모양이 이상하면 null — 화면은 '불러오지 못했어요' + 다시 시도로 처리한다. */
import { PERFORMANCE_URL, type PerformanceReply } from './performance';

export async function fetchPerformance<P extends 'realized' | 'bench'>(
	part: P,
	fetchFn: typeof fetch = fetch,
	signal?: AbortSignal
): Promise<Extract<PerformanceReply, { ok: true; part: P }> | null> {
	try {
		const res = await fetchFn(`${PERFORMANCE_URL}?part=${part}`, {
			headers: { accept: 'application/json' },
			signal
		});
		if (!res.ok) return null;
		const body = (await res.json()) as PerformanceReply;
		if (!body || body.ok !== true || body.part !== part) return null;
		return body as Extract<PerformanceReply, { ok: true; part: P }>;
	} catch {
		return null;
	}
}
