import { describe, expect, it, vi } from 'vitest';
import { kwgtFormula, widgetUrlWith } from './copy';

const U = 'https://mo-wa.pages.dev/api/widget/summary?k=mowa_dummydummy_DUMMY';

describe('widget copy helpers', () => {
	it('금액 숨김을 고를 때만 &amt=0을 한 번 붙인다', () => {
		expect(widgetUrlWith(U, false)).toBe(U);
		expect(widgetUrlWith(U, true)).toBe(U + '&amt=0');
		expect(widgetUrlWith(U + '&amt=0', true)).toBe(U + '&amt=0');
	});
	it('수식은 주소를 큰따옴표로 감싼 KWGT 형태', () => {
		expect(kwgtFormula(U)).toBe(`$wg("${U}", json, ".total_text")$`);
	});
});

describe('widget url device store', () => {
	it('저장·조회하고, 목록에 없는 id는 지운다', async () => {
		const { saveWidgetUrl, syncWidgetUrls, removeWidgetUrl } = await import('./copy');
		const mem = new Map<string, string>();
		const ls = {
			get length() {
				return mem.size;
			},
			key: (i: number) => [...mem.keys()][i] ?? null,
			getItem: (k: string) => mem.get(k) ?? null,
			setItem: (k: string, v: string) => void mem.set(k, v),
			removeItem: (k: string) => void mem.delete(k)
		};
		vi.stubGlobal('localStorage', ls);
		mem.set('other', 'x');
		saveWidgetUrl('a', U + '&amt=0');
		saveWidgetUrl('b', U);
		expect(syncWidgetUrls(['a'])).toEqual({ a: U });
		expect(mem.has('mowa.widgetUrl.b')).toBe(false);
		expect(mem.get('other')).toBe('x');
		removeWidgetUrl('a');
		expect(syncWidgetUrls(['a'])).toEqual({});
		vi.unstubAllGlobals();
	});
});
