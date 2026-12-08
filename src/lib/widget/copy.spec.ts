import { describe, expect, it } from 'vitest';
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
