/**
 * t484 탭 먼저 바꾸기: 주소(쿼리) 기반 탭을 누르면 활성 표시·패널이 바로 바뀌고, 서버 load가 끝날 때까지 패널에
 * 원형 진행 표시(TabLoading)를 둔다. 서버 load·인증·권한은 그대로(이 모듈은 화면 쪽 상태만).
 * - pending: 지금 가려는 탭 키(가장 마지막으로 누른 것). 빠르게 연타하면 앞 요청은 토큰이 달라 결과를 덮어쓰지 않는다
 *   (SvelteKit도 앞 내비게이션을 취소한다).
 * - cache: 이미 받은 탭 자료(키 = 쿼리 문자열). 다시 돌아오면 진행 표시 없이 그 자료를 먼저 보여 주고, 도착하면 새 자료로 바꾼다.
 * - failed: goto가 실패(네트워크 등)한 탭 키 → 패널 안 오류 + 다시 시도.
 * t514: 이미 받은 탭이 신선하면(freshMs 안, 그 뒤 같은 탭 자료가 새로 고쳐지지 않았으면) 서버에 다시 묻지 않는다.
 *   주소만 얕게 바꾸고(pushState/replaceState, page.state.mwTab[id] = 키) 캐시 자료를 그린다 → 요청 0번, 다시 그리기 0번.
 *   예전에는 캐시를 먼저 그린 뒤 goto가 다시 받아 한 번 더 그렸다(이중 표시). 신선하지 않으면 예전처럼 캐시 먼저 + goto.
 *   뒤로·앞으로는 SvelteKit이 page.state를 되살려 같은 규칙으로 그린다. 같은 탭 자료가 새로 고쳐지면(invalidate·폼 처리)
 *   다른 탭 캐시는 모두 신선하지 않음으로 본다(바뀐 자료를 옛 캐시로 보이지 않게).
 */
import { goto, pushState, replaceState } from '$app/navigation';
import { page } from '$app/state';
import { untrack } from 'svelte';

export interface TabNav<T> {
	/** 지금 가려는 탭 키(없으면 null) */
	readonly pending: string | null;
	/** 실패한 탭 키(없으면 null) */
	readonly failed: string | null;
	/** 화면이 활성으로 보일 탭 키(실패 > 진행 중 > 현재) */
	readonly activeKey: string;
	/** 진행 중인 탭의 캐시 자료(없으면 null → 진행 표시) */
	readonly cachedView: T | null;
	/**
	 * 이 탭이 신선한 캐시라 누르면 서버에 묻지 않는지. 탭 링크의 마우스 올림 미리 받기(preload)를 끄는 데 쓴다
	 * (미리 받기도 요청이다 — 어차피 쓰지 않을 요청을 만들지 않는다)
	 */
	fresh(key: string): boolean;
	/** 패널이 그릴 탭 키(진행 중 > 얕은 이동 > 현재). 실패 키는 넣지 않는다 */
	readonly viewKey: string;
	/** 패널이 그릴 자료(진행 중·얕은 이동 탭의 캐시, 없으면 지금 자료) */
	readonly view: T;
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
	/** 얕은 이동 상태 이름(한 화면에 탭 줄이 여럿이면 서로 달라야 한다). 기본 'tab' */
	id?: string;
	/** t514: 받은 지 이 시간(ms) 안이면 다시 묻지 않는다(기본 5분, 0이면 늘 다시 받음) */
	freshMs?: number;
}): TabNav<T> {
	const id = opts.id ?? 'tab';
	const freshMs = opts.freshMs ?? 300_000;
	let pending = $state<string | null>(null);
	let failed = $state<string | null>(null);
	let lastHref = '';
	let token = 0;
	// 화면에 반응할 필요 없는 장부(읽는 쪽은 pending 변화로 다시 계산된다)
	// url: 그 자료를 받은 주소(얕은 이동 때 주소창을 이 값으로 — 그린 자료와 주소가 늘 같다)
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const cache = new Map<string, { data: T; at: number; url: string }>();
	const max = opts.max ?? 8;
	/** 캐시가 바뀔 때마다 올린다(fresh()를 읽는 화면이 다시 계산되게) */
	let ver = $state(0);
	let lastKey: string | null = null;
	let lastData: T | undefined;

	/** 이 history 항목이 얕게 보이는 탭 키(캐시에 있을 때만 — 없으면 지금 자료를 그린다) */
	const shallowKey = (): string | null => {
		const k = page.state?.mwTab?.[id];
		return k != null && k !== opts.key() && cache.has(k) ? k : null;
	};
	/** 얕은 항목 상태: 이 탭 줄 키만 둔다(다른 탭 줄의 얕은 키는 주소가 바뀌어 더는 맞지 않는다) */
	const withShallow = (key: string | null): App.PageState => {
		const { mwTab: _drop, ...rest } = page.state ?? {};
		void _drop;
		return key == null ? rest : { ...rest, mwTab: { [id]: key } };
	};
	const isFresh = (e: { at: number } | undefined) =>
		!!e && freshMs > 0 && Date.now() - e.at < freshMs;
	const pathOf = (u: URL) => u.pathname + u.search + u.hash;

	$effect.pre(() => {
		const k = opts.key();
		const d = opts.data();
		// 같은 탭 자료가 새로 왔다(invalidate·폼 처리) → 다른 탭 캐시는 신선하지 않음
		const refreshed = k === lastKey && d !== lastData;
		if (refreshed) for (const e of cache.values()) e.at = 0;
		// 얕게 보던 중 새로 고쳐짐(다시 시도·폼 처리): 다시 받은 것은 page.url(다른 탭) 자료라, 보이는 탭을 실제로 받아 맞춘다
		if (refreshed && untrack(shallowKey) !== null && typeof location !== 'undefined') {
			const here = location.pathname + location.search + location.hash;
			queueMicrotask(() => {
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- 지금 주소창(앱이 만든 주소)
				void goto(here, { replaceState: true, noScroll: true, keepFocus: true }).catch(() => {});
			});
		}
		lastKey = k;
		lastData = d;
		cache.delete(k);
		cache.set(k, { data: d, at: Date.now(), url: untrack(() => pathOf(page.url)) });
		while (cache.size > max) cache.delete(cache.keys().next().value as string);
		untrack(() => ver++);
	});

	async function go(href: string, key: string) {
		const sh = shallowKey();
		if (pending === null && failed === null && key === (sh ?? opts.key())) return;
		// 신선한 캐시 탭(얕게 보던 중 지금 자료의 탭으로 돌아옴 포함): 서버에 묻지 않고 주소만 그 자료의 주소로 바꾼다
		const hit = cache.get(key);
		if (pending === null && failed === null && hit && isFresh(hit)) {
			++token;
			const state = withShallow(key === opts.key() ? null : key);
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- 캐시에 둔 주소(그 자료를 받은 page.url)
			if (opts.replaceState) replaceState(hit.url, state);
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- 캐시에 둔 주소(그 자료를 받은 page.url)
			else pushState(hit.url, state);
			return;
		}
		// 지금 자료의 탭인데 신선하지 않음(얕게 보다 오래 지나 돌아옴): 같은 주소라 load가 다시 돌도록 invalidateAll
		const reload = key === opts.key();
		const my = ++token;
		lastHref = href;
		pending = key === opts.key() && !sh ? null : key;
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
				replaceState: opts.replaceState ?? false,
				invalidateAll: reload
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
			return failed ?? pending ?? shallowKey() ?? opts.key();
		},
		get cachedView() {
			const k = pending ?? shallowKey();
			return k ? (cache.get(k)?.data ?? null) : null;
		},
		fresh(key: string) {
			void ver;
			return isFresh(cache.get(key));
		},
		get viewKey() {
			return pending ?? shallowKey() ?? opts.key();
		},
		get view() {
			const k = pending ?? shallowKey();
			const e = k ? cache.get(k) : undefined;
			return e ? e.data : opts.data();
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
