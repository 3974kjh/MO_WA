/**
 * PPMB-49 참고 자료 받기(브라우저). 같은 창 안에서 같은 종목을 다시 고르면 다시 받지 않는다(창이 닫히면 버린다).
 * 늦게 온 응답이 나중에 고른 종목을 덮지 않게 호출부가 토큰을 비교한다.
 */
import { resolve } from '$app/paths';
import type { JournalRef } from './ref';

export type RefState =
	| { status: 'idle' }
	| { status: 'loading'; id: string }
	| { status: 'ok'; id: string; ref: JournalRef }
	| { status: 'error'; id: string };

export function createRefLoader(timeoutMs = 12_000) {
	const cache = new Map<string, JournalRef>();
	return {
		cached: (id: string) => cache.get(id) ?? null,
		async load(id: string): Promise<JournalRef> {
			const hit = cache.get(id);
			if (hit) return hit;
			const ctl = new AbortController();
			const t = setTimeout(() => ctl.abort(), timeoutMs);
			try {
				const res = await fetch(`${resolve('/journal/ref')}?i=${encodeURIComponent(id)}`, {
					headers: { accept: 'application/json' },
					signal: ctl.signal
				});
				if (!res.ok) throw new Error(`ref ${res.status}`);
				const ref = (await res.json()) as JournalRef;
				cache.set(id, ref);
				return ref;
			} finally {
				clearTimeout(t);
			}
		}
	};
}
