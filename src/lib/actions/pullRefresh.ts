/**
 * 설치형 웹앱(standalone) 당겨서 새로고침 — 셸에 들어가는 아주 작은 입구.
 * 브라우저 탭에는 새로고침 버튼이 있으니 켜지 않는다. 본체(pullRefreshImpl)는 첫 그림 뒤 유휴 시간에 따로 받는다.
 */
import { idleImport } from '$lib/lazy';

/** 홈 화면에 설치된 앱으로 열렸는지(Android/Chromium: display-mode, iOS: navigator.standalone) */
export function isStandaloneApp(): boolean {
	try {
		return (
			matchMedia('(display-mode: standalone)').matches ||
			(navigator as Navigator & { standalone?: boolean }).standalone === true
		);
	} catch {
		return false;
	}
}

/** 셸이 마운트될 때 부른다. 돌려주는 함수는 정리용(본체가 아직 안 왔으면 오자마자 붙이지 않는다). */
export function setupPullRefresh(): () => void {
	if (!isStandaloneApp()) return () => {};
	let off: (() => void) | null = null;
	let cancelled = false;
	idleImport(() =>
		import('./pullRefreshImpl').then((m) => {
			if (!cancelled) off = m.attachPullRefresh();
		})
	);
	return () => {
		cancelled = true;
		off?.();
	};
}
