import { describe, expect, it } from 'vitest';
import { load } from './+page.server';

/** 목표 전략 G1: 로그인 필요, DB 접근 없음(supabase를 건드리면 실패), 제목만 싣는다 */
const run = (user: unknown) =>
	load({
		locals: {
			user,
			get supabase() {
				throw new Error('G1은 DB를 읽지 않는다');
			}
		}
	} as never);

describe('/goal load', () => {
	it('비로그인은 401', async () => {
		await expect(Promise.resolve().then(() => run(null))).rejects.toMatchObject({ status: 401 });
	});
	it('로그인: 제목만, DB 접근 없음', async () => {
		expect(await run({ id: 'u1' })).toEqual({ title: '목표 전략' });
	});
});
