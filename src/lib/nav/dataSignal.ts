/**
 * 목적지 데이터 응답 관측 (클라이언트 전용).
 * SvelteKit은 서버 load가 있는 목적지를 `<경로>/__data.json`으로 받는다. 그 요청이 끝나면 브라우저가
 * resource timing 항목을 만든다. 이동을 시작한 뒤 이 항목이 나타나면 "응답을 받았다"는 실제 신호다.
 * PerformanceObserver가 없거나 관측에 실패하면 아무 일도 하지 않는다(퍼센트는 요청 단계 상한에서 기다림).
 */
export const DATA_SUFFIX = '/__data.json';

export function dataPathFor(pathname: string): string {
	return pathname.replace(/\/$/, '') + DATA_SUFFIX;
}

export function observeDataResponse(pathname: string, onResponse: () => void): () => void {
	if (typeof PerformanceObserver === 'undefined') return () => {};
	const want = dataPathFor(pathname);
	let observer: PerformanceObserver;
	try {
		observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				let path: string;
				try {
					path = new URL(entry.name, location.href).pathname;
				} catch {
					continue;
				}
				if (path === want) {
					onResponse();
					return;
				}
			}
		});
		observer.observe({ type: 'resource' });
	} catch {
		return () => {};
	}
	return () => observer.disconnect();
}

/**
 * 화면 코드 관측: 이동을 시작한 뒤 화면 노드 모듈(`/_app/immutable/nodes/<번호>.<해시>.js` — 목적지 페이지·레이아웃)의 응답이 끝나면
 * "화면 코드 도착"이다. 공용 청크·css·한가할 때 받는 지연 로드는 목적지와 무관할 수 있어 세지 않는다.
 * 이미 받아 둔 화면은 신호가 없다(그땐 데이터 응답 단계가 2·3단계를 함께 채운다).
 */
export const CODE_PATH = /^\/_app\/immutable\/nodes\/[^/]+\.js$/;

export function observeCodeLoad(onLoad: () => void): () => void {
	if (typeof PerformanceObserver === 'undefined') return () => {};
	let observer: PerformanceObserver;
	try {
		observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				try {
					if (CODE_PATH.test(new URL(entry.name, location.href).pathname)) {
						onLoad();
						return;
					}
				} catch {
					continue;
				}
			}
		});
		observer.observe({ type: 'resource' });
	} catch {
		return () => {};
	}
	return () => observer.disconnect();
}
