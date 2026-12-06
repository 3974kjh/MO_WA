import { afterEach, describe, expect, it } from 'vitest';
import { slideIndicator } from './slideIndicatorImpl';

// t489 회귀: 막대가 줄 밖(bottom -1px)으로 넘쳐 overflow-x:auto 탭 줄에 세로 스크롤이 생겼다.
describe('slideIndicator bar', () => {
	let host: HTMLElement | null = null;
	afterEach(() => host?.remove());

	it('가로 스크롤 탭 줄에서 막대가 세로로 넘치지 않는다', async () => {
		host = document.createElement('nav');
		host.style.cssText =
			'display:flex;overflow-x:auto;width:200px;border-bottom:1px solid #888;font:14px sans-serif';
		host.innerHTML = ['가', '나', '다', '라', '마', '바']
			.map(
				(t, i) =>
					`<a href="#${i}" style="display:inline-flex;padding:12px 16px;border-bottom:3px solid transparent;white-space:nowrap"${i === 1 ? ' aria-current="page"' : ''}>${t} 탭</a>`
			)
			.join('');
		document.body.append(host);
		const act = slideIndicator(host, 'bar');
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		expect(host.dataset.ind).toBe('bar');
		const bar = host.querySelector<HTMLElement>('.mw-ind-bar')!;
		expect(getComputedStyle(bar).opacity).not.toBe('0');
		expect(host.scrollHeight).toBeLessThanOrEqual(host.clientHeight);
		act.destroy();
	});
});
