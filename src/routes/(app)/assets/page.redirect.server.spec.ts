import { describe, expect, it } from 'vitest';
import { GET, POST } from '../portfolio/household/+server';

/** B16(t576) 옛 주소 /portfolio/household → /assets, 쿼리 보존, 308(POST도) */
const call = (fn: typeof GET, search: string) => {
	try {
		fn({ url: new URL(`http://x/portfolio/household${search}`) } as never);
	} catch (e) {
		return e as { status: number; location: string };
	}
	throw new Error('no redirect');
};

describe('옛 자산·현금흐름 주소 이동', () => {
	it('GET: 쿼리 없이도, 쿼리 있어도 308 /assets', () => {
		expect(call(GET, '')).toMatchObject({ status: 308, location: '/assets' });
		expect(call(GET, '?m=2026-11&x=1')).toMatchObject({
			status: 308,
			location: '/assets?m=2026-11&x=1'
		});
	});
	it('POST(저장 액션 ?/saveCells): 308 /assets?/saveCells', () => {
		expect(call(POST, '?/saveCells')).toMatchObject({
			status: 308,
			location: '/assets?/saveCells'
		});
	});
});
