/**
 * re-rationale 읽기·쓰기 저장소: 실제 supabase-js 가 만든 요청으로 조건을 확인한다(네트워크 없음).
 * - 근거 한 단지: owner 조건 · 보관 제외 · 점수 있는 스냅샷 2행 · 칸 없음(마이그레이션 전) 폴백
 * - 브리핑 목록(D2): 같은 날 score-rationale 은 줄 수에서 빼고 본 리포트의 부속으로
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { forUser } from './client';
import {
	getComplexRationale,
	groupBriefRows,
	listReBriefs,
	RE_BRIEF_LIST_MAX,
	RE_BRIEF_PAGES_MAX,
	RE_BRIEF_ROWS_MAX,
	type ReBriefListItem
} from './realestate.repo';
import { probeRationaleColumn } from './realestateSync.repo';
import { rationaleJson, SCORES } from '$lib/realestate/rationale.fixture';

const OWNER = '00000000-0000-4000-8000-0000000000aa';
const CID = '11111111-1111-4111-8111-111111111111';

type Resp = { status?: number; body: unknown };
function stub(respond: (table: string, params: URLSearchParams, n: number) => Resp) {
	const requests: Array<{ method: string; table: string; params: URLSearchParams }> = [];
	const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		requests.push({
			method: (init?.method ?? 'GET').toUpperCase(),
			table: url.pathname.replace(/^\/rest\/v1\//, ''),
			params: url.searchParams
		});
		const r = respond(requests.at(-1)!.table, url.searchParams, requests.length - 1);
		return new Response(JSON.stringify(r.body), {
			status: r.status ?? 200,
			headers: { 'content-type': 'application/json' }
		});
	};
	const sb = createClient('http://stub.local', 'stub-anon-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: fetchStub as typeof fetch }
	});
	return { repo: forUser(sb as never, OWNER), requests };
}
const MISSING = {
	status: 400,
	body: { code: '42703', message: 'column re_complexes.rationale does not exist' }
};

describe('getComplexRationale', () => {
	const happy = (table: string): Resp => {
		if (table === 're_complexes')
			return { body: [{ total_score: '70.40', scores: SCORES, rationale: rationaleJson() }] };
		if (table === 're_complex_snapshots')
			return {
				body: [
					{ as_of: '2026-12-18', score: '70.40' },
					{ as_of: '2026-12-17', score: '69.10' }
				]
			};
		return { body: [{ id: 'r1' }] };
	};

	it('단지 1행 + 점수 스냅샷 2행 + 리포트 확인, 모두 GET · owner 조건 · 보관 제외 · 필요한 열만', async () => {
		const { repo, requests } = stub(happy);
		const res = await getComplexRationale(repo, CID);
		expect(res.error).toBeNull();
		expect(res.data?.hasRationale).toBe(true);
		expect(res.data?.total).toEqual({ score: 70.4, delta: 1.3, prevAsOf: '2026-12-17' });
		expect(res.data?.report).toEqual({
			date: '2026-12-18',
			slug: 'score-rationale',
			anchor: '한울마을'
		});
		expect(requests.map((r) => r.method)).toEqual(['GET', 'GET', 'GET']);
		const [row, snap, rep] = [
			requests.find((r) => r.table === 're_complexes')!,
			requests.find((r) => r.table === 're_complex_snapshots')!,
			requests.find((r) => r.table === 'reports')!
		];
		for (const r of [row, snap, rep])
			expect(new Set(r.params.getAll('owner_id'))).toEqual(new Set(['eq.' + OWNER]));
		expect(row.params.get('id')).toBe('eq.' + CID);
		expect(row.params.get('archived_at')).toBe('is.null');
		expect(row.params.get('select')!.replace(/\s/g, '')).toBe('total_score,scores,rationale');
		expect(row.params.get('limit')).toBe('1');
		expect(snap.params.get('complex_id')).toBe('eq.' + CID);
		expect(snap.params.get('score')).toBe('not.is.null');
		expect(snap.params.get('order')).toBe('as_of.desc');
		expect(snap.params.get('limit')).toBe('2');
		expect(rep.params.get('kind')).toBe('eq.realestate_brief');
		expect(rep.params.get('slug')).toBe('eq.score-rationale');
		expect(rep.params.get('report_date')).toBe('eq.2026-12-18');
		expect(rep.params.get('select')).toBe('id');
	});

	it('내 단지가 아니거나 보관된 단지(행 없음)는 data null', async () => {
		const { repo } = stub((t) => ({ body: t === 're_complexes' ? [] : [] }));
		expect((await getComplexRationale(repo, CID)).data).toBeNull();
	});

	it('리포트가 없으면 report 를 돌려주지 않는다(링크를 숨김)', async () => {
		const { repo } = stub((t) => (t === 'reports' ? { body: [] } : happy(t)));
		expect((await getComplexRationale(repo, CID)).data?.report).toBeNull();
	});

	it('rationale 칸이 아직 없으면(42703) 칸 없이 다시 읽고 pending=true, scores 만으로 항목 점수', async () => {
		let first = true;
		const { repo, requests } = stub((t) => {
			if (t === 're_complexes') {
				if (first) {
					first = false;
					return MISSING;
				}
				return { body: [{ total_score: 70.4, scores: SCORES }] };
			}
			return { body: [] };
		});
		const res = await getComplexRationale(repo, CID);
		expect(res.error).toBeNull();
		expect(res.data).toMatchObject({ pending: true, hasRationale: false });
		expect(res.data?.items).toHaveLength(9);
		const rowReqs = requests.filter((r) => r.table === 're_complexes');
		expect(rowReqs[1]!.params.get('select')!.replace(/\s/g, '')).toBe('total_score,scores');
	});

	it('다른 읽기 오류는 그대로 오류로 돌려준다', async () => {
		const { repo } = stub((t) =>
			t === 're_complexes'
				? { status: 500, body: { code: 'XX000', message: 'boom' } }
				: { body: [] }
		);
		const res = await getComplexRationale(repo, CID);
		expect(res.data).toBeNull();
		expect(res.error).not.toBeNull();
	});
});

describe('probeRationaleColumn', () => {
	it('칸이 있으면 missing=false · 없으면(42703) missing=true · 그 밖 오류는 error', async () => {
		const ok = stub(() => ({ body: [] }));
		expect(await probeRationaleColumn(ok.repo)).toEqual({ missing: false, error: null });
		expect(ok.requests[0]!.params.get('select')).toBe('rationale');
		expect(new Set(ok.requests[0]!.params.getAll('owner_id'))).toEqual(new Set(['eq.' + OWNER]));
		const miss = stub(() => MISSING);
		expect((await probeRationaleColumn(miss.repo)).missing).toBe(true);
		const bad = stub(() => ({ status: 500, body: { code: 'XX000', message: 'boom' } }));
		const r = await probeRationaleColumn(bad.repo);
		expect(r.missing).toBe(false);
		expect(r.error).not.toBeNull();
	});
});

describe('groupBriefRows (D2: 40건 제한)', () => {
	const row = (d: string, slug: string): ReBriefListItem => ({
		id: d + slug,
		slug,
		title: slug + ' ' + d,
		headline: null,
		summary: null,
		report_date: d
	});
	const day = (n: number) =>
		'2026-' +
		String(1 + Math.floor(n / 28)).padStart(2, '0') +
		'-' +
		String(28 - (n % 28)).padStart(2, '0');

	it('같은 날 daily + score-rationale 는 한 줄(daily)에 companion 으로 붙는다', () => {
		const out = groupBriefRows([
			row('2026-12-18', 'daily'),
			row('2026-12-18', 'score-rationale'),
			row('2026-12-17', 'daily')
		]);
		expect(out.map((r) => r.slug)).toEqual(['daily', 'daily']);
		expect(out[0]!.companion).toEqual({
			slug: 'score-rationale',
			title: 'score-rationale 2026-12-18'
		});
		expect(out[1]!.companion).toBeUndefined();
	});

	it('본 리포트가 둘이어도(daily + 다른 slug) 둘 다 줄로 남고 companion 은 첫째에만', () => {
		const out = groupBriefRows([
			row('2026-11-26', 'daily'),
			row('2026-11-26', 'score-rationale'),
			row('2026-11-26', 'sudogwon-brief')
		]);
		expect(out.map((r) => r.slug)).toEqual(['daily', 'sudogwon-brief']);
		expect(out[0]!.companion?.slug).toBe('score-rationale');
	});

	it('그날 근거만 있고 본 리포트가 없으면 근거가 줄이 된다(숨기지 않음)', () => {
		const out = groupBriefRows([row('2026-12-18', 'score-rationale')]);
		expect(out.map((r) => r.slug)).toEqual(['score-rationale']);
		expect(out[0]!.companion).toBeUndefined();
	});

	it('daily 45일 + 근거 45건(90행)에서도 40일치가 보이고 최신은 daily', () => {
		const rows: ReBriefListItem[] = [];
		for (let i = 0; i < 45; i++) rows.push(row(day(i), 'daily'), row(day(i), 'score-rationale'));
		const out = groupBriefRows(rows.slice(0, 120));
		expect(out).toHaveLength(RE_BRIEF_LIST_MAX);
		expect(out.every((r) => r.slug === 'daily' && r.companion)).toBe(true);
		expect(out[0]!.report_date).toBe(day(0));
	});

	it('R1 Info: 40은 줄 수가 아니라 날짜 수 — 같은 날 본 리포트가 둘이어도 40일치가 남는다', () => {
		const rows: ReBriefListItem[] = [];
		for (let i = 0; i < 45; i++)
			rows.push(row(day(i), 'daily'), row(day(i), 'sudogwon'), row(day(i), 'score-rationale'));
		const out = groupBriefRows(rows);
		expect(new Set(out.map((r) => r.report_date)).size).toBe(RE_BRIEF_LIST_MAX);
		expect(out).toHaveLength(RE_BRIEF_LIST_MAX * 2);
		expect(out.at(-1)!.report_date).toBe(day(RE_BRIEF_LIST_MAX - 1));
		expect(out.filter((r) => r.companion)).toHaveLength(RE_BRIEF_LIST_MAX);
	});

	it('날짜가 40일보다 적으면 있는 만큼', () => {
		const out = groupBriefRows([row('2026-12-18', 'daily'), row('2026-12-17', 'daily')]);
		expect(out).toHaveLength(2);
	});
});

describe('listReBriefs: 40일이 찰 때까지 쪽을 이어 읽는다', () => {
	const mk = (n: number, perDay: string[]) => {
		const rows: Record<string, unknown>[] = [];
		for (let i = 0; i < n; i++) {
			const d = new Date(Date.UTC(2026, 11, 18) - i * 86_400_000).toISOString().slice(0, 10);
			for (const slug of perDay)
				rows.push({
					id: d + slug,
					slug,
					title: slug,
					headline: null,
					summary: null,
					report_date: d
				});
		}
		return rows;
	};
	const pager = (all: Record<string, unknown>[]) =>
		stub((_t, p) => {
			const off = Number(p.get('offset') ?? 0);
			const lim = Number(p.get('limit') ?? 0);
			return { body: all.slice(off, off + lim) } as never;
		});

	it('쪽당 120행, 일 2건(daily+근거)이면 첫 쪽(60일)으로 충분 — 요청 1번', async () => {
		const { repo, requests } = pager(mk(50, ['daily', 'score-rationale']));
		const res = await listReBriefs(repo);
		expect(res.error).toBeNull();
		expect(requests.filter((r) => r.table === 'reports')).toHaveLength(1);
		expect(new Set(res.data.map((r) => r.report_date)).size).toBe(RE_BRIEF_LIST_MAX);
	});

	it('일 4건이면 첫 쪽이 30일뿐 → 다음 쪽(offset 120)을 이어 읽어 40일을 채운다', async () => {
		const { repo, requests } = pager(mk(50, ['a', 'b', 'c', 'score-rationale']));
		const res = await listReBriefs(repo);
		const reqs = requests.filter((r) => r.table === 'reports');
		expect(reqs.map((r) => r.params.get('offset'))).toEqual(['0', '120']);
		expect(new Set(res.data.map((r) => r.report_date)).size).toBe(RE_BRIEF_LIST_MAX);
		// 40번째 날짜도 줄이 빠지지 않았다(a,b,c 3줄)
		const last = res.data.filter((r) => r.report_date === res.data.at(-1)!.report_date);
		expect(last).toHaveLength(3);
	});

	it('자료가 적으면 한 번으로 끝 · 쪽 수 상한을 넘기지 않는다', async () => {
		const small = pager(mk(5, ['daily']));
		await listReBriefs(small.repo);
		expect(small.requests.filter((r) => r.table === 'reports')).toHaveLength(1);
		const huge = pager(mk(400, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']));
		const res = await listReBriefs(huge.repo);
		expect(huge.requests.filter((r) => r.table === 'reports').length).toBeLessThanOrEqual(
			RE_BRIEF_PAGES_MAX
		);
		expect(res.data.length).toBeGreaterThan(0);
		void RE_BRIEF_ROWS_MAX;
	});

	it('읽기 실패는 그대로 error(목록 없음)', async () => {
		const { repo } = stub(() => ({ status: 500, body: { message: 'boom' } }) as never);
		const res = await listReBriefs(repo);
		expect(res.error).not.toBeNull();
		expect(res.data).toEqual([]);
	});
});
