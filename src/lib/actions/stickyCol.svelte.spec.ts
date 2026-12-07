/** t512 stickyCol: 안쪽 가로 스크롤 상자가 밀리면 그 상자에 data-scrolled(캡처 단계로 받음) */
import { describe, expect, it } from 'vitest';
import { stickyCol } from './stickyCol';

describe('stickyCol', () => {
	it('안쪽 상자가 옆으로 밀릴 때만 그 상자에 data-scrolled, 되돌리면 지운다', async () => {
		const host = document.createElement('div');
		host.innerHTML =
			'<div class="box" style="width:100px;overflow-x:auto"><div style="width:400px;height:10px"></div></div>';
		document.body.append(host);
		const box = host.querySelector<HTMLElement>('.box')!;
		const a = stickyCol(host);
		box.scrollLeft = 50;
		box.dispatchEvent(new Event('scroll'));
		expect(box.hasAttribute('data-scrolled')).toBe(true);
		expect(host.hasAttribute('data-scrolled')).toBe(false);
		box.scrollLeft = 0;
		box.dispatchEvent(new Event('scroll'));
		expect(box.hasAttribute('data-scrolled')).toBe(false);
		a.destroy();
		box.scrollLeft = 50;
		box.dispatchEvent(new Event('scroll'));
		expect(box.hasAttribute('data-scrolled')).toBe(false);
		host.remove();
	});
});
