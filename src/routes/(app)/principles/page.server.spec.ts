/**
 * IP-1 /principles load. repo·본문 읽기는 목(mock)이다(운영 DB·네트워크 없음, 쓰기 경로 없음).
 * 판 목록은 가짜 픽스처(실제 원칙·계정 데이터 아님), 본문 캐시는 픽스처를 renderReport한 결과로 흉내 낸다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixturePrincipleRows } from '$lib/fixtures/principles';

const ok = <T>(data: T) => ({ data, error: null });

const repoMock = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ actor: { kind: 'user', ownerId: 'u1', botClientId: null } })),
	listPrincipleVersions: vi.fn(),
	getPrincipleBodies: vi.fn(),
	listConfirmedPrincipleChecks: vi.fn()
}));
vi.mock('$lib/server/repo', () => repoMock);
const bodyMock = vi.hoisted(() => ({
	readBriefingBody: vi.fn(async (_repo: unknown, meta: { id: string; body_md?: string | null }) => {
		const { renderReport } = await import('$lib/server/markdown/render');
		return renderReport(meta.body_md ?? '');
	})
}));
vi.mock('$lib/server/web/briefingBody', () => bodyMock);

import { load } from './+page.server';

type AnyLoad = (e: unknown) => Promise<Record<string, unknown>>;
const run = (search = '', user: { id: string } | null = { id: 'u1' }) =>
	(load as unknown as AnyLoad)({
		locals: { user, supabase: {} },
		url: new URL(`http://x/principles${search}`)
	});
const thrown = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		return e as { status?: number; location?: string };
	}
	return { status: 200 };
};
// DB 정렬과 반대로 넣어도 날짜로 다시 정렬하는지 본다
const ROWS = () => [...fixturePrincipleRows()].reverse();
type Item = {
	report_date: string;
	isCurrent: boolean;
	chars: number | null;
	summary: string | null;
};
type Doc = { sections: Array<{ id: string; changed: boolean }>; memo: { date: string } | null };

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	repoMock.listPrincipleVersions.mockResolvedValue(ok(ROWS()));
	repoMock.listConfirmedPrincipleChecks.mockResolvedValue({
		data: [],
		error: null,
		truncated: false
	});
	repoMock.getPrincipleBodies.mockImplementation(async (_r: unknown, ids: string[]) =>
		ok(
			ROWS()
				.filter((r) => ids.includes(r.id))
				.map((r) => ({ id: r.id, body_md: r.body_md }))
		)
	);
});
afterEach(() => vi.restoreAllMocks());

describe('IP-1 /principles load', () => {
	it('로그인 필요: 사용자 없으면 401, DB를 읽지 않음', async () => {
		expect((await thrown(run('', null))).status).toBe(401);
		expect(repoMock.listPrincipleVersions).not.toHaveBeenCalled();
	});
	it('현행 = 10-28판, 이력은 최신→과거, 절 sec-1~12 + 계획서, 부록은 10-12판에서(Q-P1 기본)', async () => {
		const d = await run();
		expect(d).toMatchObject({ title: '투자 원칙', state: 'ok', error: null, isCurrent: true });
		expect((d.current as Item).report_date).toBe('2026-10-28');
		expect((d.selected as Item).report_date).toBe('2026-10-28');
		expect((d.history as Item[]).map((h) => [h.report_date, h.isCurrent])).toEqual([
			['2026-10-28', true],
			['2026-10-12', false]
		]);
		const doc = d.doc as Doc;
		expect(doc.sections.map((s) => s.id)).toEqual(
			Array.from({ length: 12 }, (_, i) => `sec-${i + 1}`)
		);
		expect(doc.memo?.date).toBe('2026-10-28');
		expect(d.changedFromPrev).toEqual(['8']);
		expect(d.appendix).toMatchObject({
			fromDate: '2026-10-12',
			section: { id: 'appendix-profile' }
		});
		// 현행 본문 + 부록 출처 판, 저장 캐시 경로로만 2회
		expect(bodyMock.readBriefingBody).toHaveBeenCalledTimes(2);
		// 원문은 필요한 판만 한 번에(Info-1)
		expect(repoMock.getPrincipleBodies).toHaveBeenCalledTimes(1);
	});
	it('원문 읽기 실패해도 화면은 열림(글자 수·바뀐 절·부록만 빠짐)', async () => {
		repoMock.getPrincipleBodies.mockResolvedValue({ data: [], error: new Error('db') });
		const d = await run();
		expect(d.state).toBe('ok');
		expect((d.current as Item).chars).toBeNull();
		expect(d.changedFromPrev).toEqual([]);
		expect(d.appendix).toBeNull();
	});
	it('화면 데이터에 원문(body_md)·행 id가 실리지 않음', async () => {
		const s = JSON.stringify(await run());
		expect(s).not.toContain('fixture-principles-');
		expect(s).not.toContain('body_md');
		expect(s).not.toContain('## 1.');
	});
	it('?v=2026-10-12 → 지난 판(읽기 전용), 현행과 다른 절만 바뀜, 부록 카드 없음(본문에 있음)', async () => {
		const d = await run('?v=2026-10-12');
		expect(d.isCurrent).toBe(false);
		expect((d.selected as Item).report_date).toBe('2026-10-12');
		expect((d.current as Item).report_date).toBe('2026-10-28');
		const doc = d.doc as Doc;
		expect(doc.sections.filter((s) => s.changed).map((s) => s.id)).toEqual(['sec-8']);
		expect(doc.sections.at(-1)?.id).toBe('appendix-profile');
		expect(d.appendix).toBeNull();
		expect(bodyMock.readBriefingBody).toHaveBeenCalledTimes(1);
	});
	it('형식 밖 ?v=는 DB를 읽지 않고 현행으로 303, 없는 날짜도 303', async () => {
		for (const q of ['?v=2026-13-01', '?v=../x', '?v=']) {
			expect(await thrown(run(q))).toMatchObject({ status: 303, location: '/principles' });
		}
		expect(repoMock.listPrincipleVersions).not.toHaveBeenCalled();
		expect(await thrown(run('?v=2026-11-01'))).toMatchObject({
			status: 303,
			location: '/principles'
		});
	});
	it('행 없음 → 빈 상태(오류 아님), ?v=가 있으면 303', async () => {
		repoMock.listPrincipleVersions.mockResolvedValue(ok([]));
		const d = await run();
		expect(d).toMatchObject({ state: 'empty', error: null, current: null, history: [], doc: null });
		expect(bodyMock.readBriefingBody).not.toHaveBeenCalled();
		expect((await thrown(run('?v=2026-10-28'))).status).toBe(303);
	});
	it('목록 오류 → 오류 상태 + 일반 문구만(원문 노출 없음), 본문 읽기 없음', async () => {
		repoMock.listPrincipleVersions.mockResolvedValue({
			data: [],
			error: { message: 'relation secret_x does not exist', code: '42P01' }
		});
		const d = await run();
		expect(d.state).toBe('error');
		expect(d.error).toBeTypeOf('string');
		expect(String(d.error)).not.toContain('secret_x');
		expect(d.doc).toBeNull();
		expect(bodyMock.readBriefingBody).not.toHaveBeenCalled();
	});
	it('본문 캐시를 못 읽으면 doc=null, 메타·이력은 그대로', async () => {
		bodyMock.readBriefingBody.mockResolvedValueOnce(null as never);
		const d = await run();
		expect(d.doc).toBeNull();
		expect((d.selected as Item).report_date).toBe('2026-10-28');
		expect((d.history as Item[]).length).toBe(2);
	});
});

describe('B7 원칙 화면 최근 어김 집계', () => {
	it('현행 화면: 확정 복기에서 조항별 어김 수(90일, KST 날짜부터)', async () => {
		repoMock.listConfirmedPrincipleChecks.mockResolvedValue({
			data: [
				{ principle_checks: { 'TR-12-STOP-LINE': 'broken', 'TR-09-NO-MERGE': 'kept' } },
				{ principle_checks: { 'TR-12-STOP-LINE': 'broken', 'TR-08-PLAN-FIELDS': 'na' } },
				{ principle_checks: { 'TR-99-NOPE': 'broken' } }
			],
			error: null,
			truncated: false
		});
		const out = (await run()) as {
			principleStats: { reviewed: number; since: string; rows: { id: string; broken: number }[] };
		};
		expect(out.principleStats.reviewed).toBe(3);
		expect(out.principleStats.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		const by = Object.fromEntries(out.principleStats.rows.map((r) => [r.id, r.broken]));
		expect(by['TR-12-STOP-LINE']).toBe(2);
		expect(by['TR-09-NO-MERGE']).toBe(0);
		expect(out.principleStats.rows).toHaveLength(7);
		const since = (repoMock.listConfirmedPrincipleChecks.mock.calls[0] as unknown[])[1];
		expect(since).toBe(out.principleStats.since);
	});
	it('마이그레이션 전·읽기 실패·확정 복기 없음이면 null(화면은 그대로)', async () => {
		for (const r of [
			{ data: [], error: null, missing: true, truncated: false },
			{ data: [], error: new Error('x'), truncated: false },
			{ data: [], error: null, truncated: false }
		]) {
			repoMock.listConfirmedPrincipleChecks.mockResolvedValueOnce(r);
			const out = (await run()) as { principleStats: unknown; state: string };
			expect(out.principleStats).toBeNull();
			expect(out.state).not.toBe('error');
		}
		repoMock.listConfirmedPrincipleChecks.mockRejectedValueOnce(new Error('boom'));
		expect(((await run()) as { principleStats: unknown }).principleStats).toBeNull();
	});
	it('지난 판(?v=)에서는 읽지 않는다', async () => {
		const d = ROWS()[1].report_date as string;
		await thrown(run(`?v=${d}`));
		expect(repoMock.listConfirmedPrincipleChecks).not.toHaveBeenCalled();
	});
});
