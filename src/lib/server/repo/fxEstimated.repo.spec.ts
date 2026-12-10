/** B12 market_indicators.estimated 읽기·쓰기의 실제 PostgREST 요청 모양(네트워크 없음). */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	FX_FLAG_DATES_PER_QUERY,
	isEstimatedColumnMissing,
	readFxEstimatedFlags,
	writeFxEstimatedFlags
} from './fxEstimated.repo';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
type Req = { method: string; table: string; params: URLSearchParams; body: unknown };
type Ans = unknown[] | { status: number; body?: unknown };

function stub(answer: (req: Req) => Ans) {
	const requests: Req[] = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const req: Req = {
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams,
			body: typeof init?.body === 'string' ? JSON.parse(init.body) : null
		};
		requests.push(req);
		const ans = answer(req);
		const headers = { 'content-type': 'application/json' };
		if (!Array.isArray(ans))
			return new Response(JSON.stringify(ans.body ?? { message: 'boom' }), {
				status: ans.status,
				headers
			});
		return new Response(JSON.stringify(ans), { status: 200, headers });
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}
const MISSING = (code: string) => ({
	status: 400,
	body: {
		code,
		message:
			"column market_indicators.estimated does not exist (Could not find the 'estimated' column)"
	}
});

describe('isEstimatedColumnMissing', () => {
	it('42703·PGRST204 + 메시지에 estimated일 때만 칸 없음', () => {
		expect(
			isEstimatedColumnMissing({
				code: '42703',
				message: 'column market_indicators.estimated does not exist'
			})
		).toBe(true);
		expect(
			isEstimatedColumnMissing({
				code: 'PGRST204',
				message: "Could not find the 'estimated' column"
			})
		).toBe(true);
		expect(
			isEstimatedColumnMissing({
				code: '42703',
				message: 'column market_indicators.feed_id does not exist'
			})
		).toBe(false);
		expect(isEstimatedColumnMissing({ code: '57014', message: 'estimated timeout' })).toBe(false);
		expect(isEstimatedColumnMissing(null)).toBe(false);
	});
});

describe('readFxEstimatedFlags', () => {
	it('usdkrw·날짜 in 목록·owner 필터로 읽기만 하고, true/false만 맵에 넣는다(null·행 없음은 모름)', async () => {
		const { repo, requests } = stub(() => [
			{ as_of: '2026-12-09', estimated: true },
			{ as_of: '2026-12-08', estimated: false },
			{ as_of: '2026-12-07', estimated: null },
			{ as_of: '2026-12-01', estimated: true } // 묻지 않은 날짜는 버린다
		]);
		const r = await readFxEstimatedFlags(repo, [
			'2026-12-09',
			'2026-12-08',
			'2026-12-07',
			'2026-12-06'
		]);
		expect(r.error).toBeNull();
		expect(r.missing).toBe(false);
		expect([...r.data].sort()).toEqual([
			['2026-12-08', false],
			['2026-12-09', true]
		]);
		expect(requests).toHaveLength(1);
		const q = requests[0]!;
		expect(q.method).toBe('GET');
		expect(q.table).toBe('market_indicators');
		expect(q.params.get('select')).toBe('as_of,estimated');
		expect(q.params.get('key')).toBe('eq.usdkrw');
		expect(q.params.get('as_of')).toBe('in.(2026-12-06,2026-12-07,2026-12-08,2026-12-09)');
		expect(q.params.get('limit')).toBe('4');
		expect(new Set(q.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
	});
	it(`${FX_FLAG_DATES_PER_QUERY}개씩 나눠 묻고, 날짜가 없으면 읽지 않는다`, async () => {
		const dates = Array.from({ length: 250 }, (_, i) =>
			new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
		);
		const { repo, requests } = stub(() => []);
		await readFxEstimatedFlags(repo, dates);
		expect(requests).toHaveLength(3);
		const none = stub(() => []);
		expect((await readFxEstimatedFlags(none.repo, [])).data.size).toBe(0);
		expect(none.requests).toHaveLength(0);
	});
	it('칸 없음(42703·PGRST204)은 missing, 다른 오류는 error', async () => {
		for (const code of ['42703', 'PGRST204']) {
			const r = await readFxEstimatedFlags(stub(() => MISSING(code)).repo, ['2026-12-09']);
			expect(r).toMatchObject({ missing: true, error: null });
			expect(r.data.size).toBe(0);
		}
		const e = await readFxEstimatedFlags(stub(() => ({ status: 500 })).repo, ['2026-12-09']);
		expect(e.missing).toBe(false);
		expect(e.error).not.toBeNull();
	});
});

describe('writeFxEstimatedFlags', () => {
	it('날짜마다 usdkrw 행 하나에 estimated(와 봇 도장)만 PATCH한다. 같은 날짜는 true가 이긴다', async () => {
		const { repo, requests } = stub(() => [{ as_of: '2026-12-09' }]);
		const r = await writeFxEstimatedFlags(repo, [
			{ as_of: '2026-12-09', estimated: false },
			{ as_of: '2026-12-09', estimated: true },
			{ as_of: '2026-12-08', estimated: false }
		]);
		expect(r).toMatchObject({ missing: false, error: null, written: 2 });
		expect(requests).toHaveLength(2);
		for (const q of requests) {
			expect(q.method).toBe('PATCH');
			expect(q.table).toBe('market_indicators');
			expect(q.params.get('key')).toBe('eq.usdkrw');
			expect(new Set(q.params.getAll('owner_id'))).toEqual(new Set([`eq.${OWNER}`]));
			expect(Object.keys(q.body as object).sort()).toEqual(['estimated', 'source_bot_id']);
		}
		const by = new Map(
			requests.map((q) => [q.params.get('as_of'), (q.body as { estimated: boolean }).estimated])
		);
		expect(by.get('eq.2026-12-09')).toBe(true);
		expect(by.get('eq.2026-12-08')).toBe(false);
	});
	it('같은 날짜가 둘이면 순서와 상관없이 true가 이긴다(요청은 날짜당 1건)', async () => {
		for (const order of [
			[true, false],
			[false, true]
		]) {
			const { repo, requests } = stub(() => [{ as_of: '2026-12-09' }]);
			await writeFxEstimatedFlags(
				repo,
				order.map((estimated) => ({ as_of: '2026-12-09', estimated }))
			);
			expect(requests).toHaveLength(1);
			expect((requests[0]!.body as { estimated: boolean }).estimated).toBe(true);
		}
	});
	it('feed_id가 있는 쓰기에는 feed_id 조건이 붙고(값이 바뀐 행), 없으면 붙지 않는다(L-1)', async () => {
		const { repo, requests } = stub(() => [{ as_of: '2026-12-09' }]);
		await writeFxEstimatedFlags(repo, [
			{ as_of: '2026-12-09', estimated: false, feed_id: 'fm-20261209-2' },
			{ as_of: '2026-12-08', estimated: true }
		]);
		const by = new Map(requests.map((q) => [q.params.get('as_of'), q.params.getAll('feed_id')]));
		expect(by.get('eq.2026-12-09')).toEqual(['eq.fm-20261209-2']);
		expect(by.get('eq.2026-12-08')).toEqual([]);
	});
	it('같은 날짜 병합에서도 feed_id 조건은 남는다(true 쓰기에 feed_id가 없어도 있는 쪽을 쓴다)', async () => {
		const { repo, requests } = stub(() => [{ as_of: '2026-12-09' }]);
		await writeFxEstimatedFlags(repo, [
			{ as_of: '2026-12-09', estimated: true },
			{ as_of: '2026-12-09', estimated: false, feed_id: 'fm-20261209-2' }
		]);
		expect(requests).toHaveLength(1);
		expect(requests[0]!.params.getAll('feed_id')).toEqual(['eq.fm-20261209-2']);
		expect((requests[0]!.body as { estimated: boolean }).estimated).toBe(true);
	});
	it('쓸 것이 없으면 요청 없음 / 칸 없음은 조용히 건너뜀 / 다른 오류는 error', async () => {
		const none = stub(() => []);
		expect(await writeFxEstimatedFlags(none.repo, [])).toEqual({
			written: 0,
			missing: false,
			error: null
		});
		expect(none.requests).toHaveLength(0);
		const miss = await writeFxEstimatedFlags(stub(() => MISSING('PGRST204')).repo, [
			{ as_of: '2026-12-09', estimated: true }
		]);
		expect(miss).toEqual({ written: 0, missing: true, error: null });
		const bad = await writeFxEstimatedFlags(stub(() => ({ status: 500 })).repo, [
			{ as_of: '2026-12-09', estimated: true }
		]);
		expect(bad.error).not.toBeNull();
		expect(bad.missing).toBe(false);
	});
});
