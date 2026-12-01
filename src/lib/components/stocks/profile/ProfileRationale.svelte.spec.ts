/**
 * R-3(§28-R1): 근거 보기 줄 전체 버튼 + chevron, aria-expanded/aria-controls, 높이 44 이상. 평문만.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ProfileRationale from './ProfileRationale.svelte';

describe('ProfileRationale R-3', () => {
	it('닫힘 기본 → 클릭하면 열림(aria-expanded), chevron 회전, 44px 이상', async () => {
		const r = render(ProfileRationale, {
			rationale: [{ heading: '실적', paragraphs: ['<b>굵게</b> 아님', '둘째'] }]
		});
		const btn = document.querySelector<HTMLButtonElement>('[data-testid="rationale-toggle"]')!;
		expect(btn.tagName).toBe('BUTTON');
		expect(btn.getAttribute('aria-expanded')).toBe('false');
		expect(btn.textContent).toContain('근거 보기 · 2개 항목');
		expect(btn.querySelector('svg')).not.toBeNull();
		expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		const body = document.getElementById(btn.getAttribute('aria-controls')!)!;
		expect(body.hidden).toBe(true);
		btn.click();
		await new Promise((res) => setTimeout(res, 0));
		expect(btn.getAttribute('aria-expanded')).toBe('true');
		expect(body.hidden).toBe(false);
		expect(btn.querySelector('.chev')?.classList.contains('open')).toBe(true);
		expect(body.querySelector('b')).toBeNull();
		expect(body.textContent).toContain('<b>굵게</b>');
		r.unmount();
	});
});
