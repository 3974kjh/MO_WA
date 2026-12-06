/**
 * t484 탭 먼저 바꾸기: 주소(쿼리) 기반 탭을 누르면 활성 표시·패널이 바로 바뀌고, 서버 load가 끝날 때까지 패널에
 * 원형 진행 표시(TabLoading)를 둔다. 서버 load·인증·권한은 그대로(이 모듈은 화면 쪽 상태만).
 * - pending: 지금 가려는 탭 키(가장 마지막으로 누른 것). 빠르게 연타하면 앞 요청은 토큰이 달라 결과를 덮어쓰지 않는다
 *   (SvelteKit도 앞 내비게이션을 취소한다).
 * - cache: 이미 받은 탭 자료(키 = 쿼리 문자열). 다시 돌아오면 진행 표시 없이 그 자료를 먼저 보여 주고, 도착하면 새 자료로 바꾼다.
 * - failed: goto가 실패(네트워크 등)한 탭 키 → 패널 안 오류 + 다시 시도.
 */
import { goto } from '$app/navigation';

export interface TabNav<T> {
	/** 지금 가려는 탭 키(없으면 null) */
	readonly pending: string | null;
	/** 실패한 탭 키(없으면 null) */
	readonly failed: string | null;
	/** 화면이 활성으로 보일 탭 키(실패 > 진행 중 > 현재) */
	readonly activeKey: string;
	/** 진행 중인 탭의 캐시 자료(없으면 null → 진행 표시) */
	readonly cachedView: T | null;
	/** 패널에 진행 표시를 둘지(진행 중 + 캐시 없음) */
	readonly loading: boolean;
	go(href: string, key: string): Promise<void>;
	retry(): Promise<void>;
}

export { isPlainClick } from './plainClick';

export function createTabNav<T>(opts: {
	/** 지금 화면 자료의 탭 키 */
	key: () => string;
	/** 지금 화면 자료(캐시에 넣는다) */
	data: () => T;
	/** goto 옵션(기본: 스크롤·포커스 유지) */
	replaceState?: boolean;
	/** 캐시 최대 개수(오래된 것부터 버림) */
	max?: number;
	/** 이 시간(ms) 안에 끝나지 않으면 실패로 본다(기본 10초) */
	timeoutMs?: number;
}): TabNav<T> {
	let pending = $state<string | null>(null);
	let failed = $state<string | null>(null);
	let lastHref = '';
	let token = 0;
	// 화면에 반응할 필요 없는 장부(읽는 쪽은 pending 변화로 다시 계산된다)
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const cache = new Map<string, T>();
	const max = opts.max ?? 8;

	$effect.pre(() => {
		const k = opts.key();
		const d = opts.data();
		cache.delete(k);
		cache.set(k, d);
		while (cache.size > max) cache.delete(cache.keys().next().value as string);
	});

	async function go(href: string, key: string) {
		if (key === opts.key() && pending === null && failed === null) return;
		const my = ++token;
		lastHref = href;
		pending = key === opts.key() ? null : key;
		failed = null;
		// 응답이 끝내 오지 않으면(빈 응답 등) 진행 표시에 갇히지 않게 오류 + 다시 시도로 바꾼다.
		// (네트워크 끊김·서버 500은 SvelteKit이 스스로 전체 페이지 이동으로 복구한다)
		const fail = () => {
			if (my === token && pending === key) {
				failed = key;
				pending = null;
			}
			done();
		};
		const timer = setTimeout(fail, opts.timeoutMs ?? 10_000);
		// PPMB-50: 깨진 JSON 응답 — SvelteKit의 자료 읽기(load_data)가 JSON.parse 오류를 처리되지 않은 거부로 남기고
		// goto는 끝나지 않는다. 그 거부(SyntaxError)를 보면 10초를 기다리지 않고 바로 실패로 본다.
		const onRejection = (e: PromiseRejectionEvent) => {
			if (e.reason instanceof SyntaxError) fail();
		};
		const win = typeof window === 'undefined' ? null : window;
		win?.addEventListener('unhandledrejection', onRejection);
		function done() {
			clearTimeout(timer);
			win?.removeEventListener('unhandledrejection', onRejection);
		}
		try {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- 호출하는 쪽이 resolve()로 만든 주소
			await goto(href, {
				noScroll: true,
				keepFocus: true,
				replaceState: opts.replaceState ?? false
			});
			if (my === token) failed = opts.key() !== key ? key : null; // 주소는 갔는데 자료가 다른 탭(오류 페이지 등)이면 실패
		} catch {
			if (my === token) failed = key;
		} finally {
			done();
			if (my === token) pending = null;
		}
	}

	return {
		get pending() {
			return pending;
		},
		get failed() {
			return failed;
		},
		get activeKey() {
			return failed ?? pending ?? opts.key();
		},
		get cachedView() {
			return pending ? (cache.get(pending) ?? null) : null;
		},
		get loading() {
			return pending !== null && !cache.has(pending);
		},
		go,
		// 다시 시도: 멈춘 클라이언트 이동이 남아 있을 수 있어(같은 주소 요청을 다시 물고 기다림) 그 탭 주소로 새로 연다
		retry: () => {
			if (failed && typeof location !== 'undefined') location.assign(lastHref);
			return Promise.resolve();
		}
	};
}
