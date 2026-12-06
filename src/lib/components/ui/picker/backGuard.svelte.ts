/**
 * PPMB-48: 선택 창을 연 동안 뒤로 가기 한 번 = 취소. 열 때 얕은 history 항목(page.state.mwPicker)을 하나 쌓고,
 * - 뒤로 가기(항목이 사라짐) → oncancel
 * - 취소·적용 버튼 → 쌓은 항목을 history.back()으로 걷어 낸 뒤(popstate를 기다림) 다음 동작(적용 이동 등)
 * 다른 화면 상태(page.state의 다른 키)는 그대로 둔다.
 */
// 이름 import 대신 이름공간: pushState가 없는 환경(일부 테스트 모의)에서도 모듈 로드가 깨지지 않고 열기만 연동 없이 한다
import * as navigation from '$app/navigation';
import { page } from '$app/state';

let seq = 0;

export function createBackGuard(oncancel: () => void) {
	const id = `pk${++seq}`;
	let active = false;
	let seen = false;
	let leaving = false;
	return {
		open() {
			if (active) return;
			active = true;
			seen = false;
			leaving = false;
			try {
				navigation.pushState('', { ...page.state, mwPicker: id });
			} catch {
				// 라우터 준비 전 등: 뒤로 가기 연동 없이 연다
				active = false;
			}
		},
		/** $effect 안에서 부른다(page.state 추적) */
		watch() {
			const cur = page.state.mwPicker;
			if (!active || leaving) return;
			if (cur === id) seen = true;
			else if (seen) {
				active = false;
				oncancel();
			}
		},
		/** 버튼으로 닫을 때: 쌓은 항목을 걷어 낸다 */
		leave(): Promise<void> {
			if (!active) return Promise.resolve();
			active = false;
			if (page.state.mwPicker !== id) return Promise.resolve();
			leaving = true;
			return new Promise<void>((res) => {
				const done = () => {
					clearTimeout(t);
					window.removeEventListener('popstate', done);
					// SvelteKit이 popstate를 처리(page.state 갱신)한 뒤로 미룬다
					setTimeout(() => {
						leaving = false;
						res();
					}, 0);
				};
				const t = setTimeout(done, 600);
				window.addEventListener('popstate', done);
				history.back();
			});
		}
	};
}
