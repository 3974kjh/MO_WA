import { afterEach, describe, expect, it } from 'vitest';
import './motion.css';

// t488 회귀: 패널 등장 애니메이션이 끝난 뒤 transform이 남으면 그 패널이 안쪽 position:fixed(모바일 지도)의
// 기준 상자가 돼 지도 높이가 0이 됐다. 끝난 뒤에는 fixed가 다시 화면 기준이어야 한다.
describe('mw-panel-in', () => {
	let host: HTMLElement | null = null;
	afterEach(() => host?.remove());

	it('애니메이션이 끝나면 안쪽 position:fixed 요소는 화면 기준으로 놓인다', async () => {
		host = document.createElement('div');
		host.style.cssText = 'position:relative;margin-top:120px;height:40px';
		host.innerHTML =
			'<div class="mw-panel-in"><div data-fx style="position:fixed;top:10px;bottom:10px;left:0;right:0"></div></div>';
		document.body.append(host);
		const panel = host.querySelector<HTMLElement>('.mw-panel-in')!;
		await Promise.all(panel.getAnimations().map((a) => a.finished));
		const fx = host.querySelector<HTMLElement>('[data-fx]')!.getBoundingClientRect();
		expect(Math.round(fx.top)).toBe(10);
		expect(Math.round(fx.height)).toBe(window.innerHeight - 20);
	});
});
