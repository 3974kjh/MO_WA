/**
 * IP-1 /principles load. repo·본문 읽기는 목(mock)이다(운영 DB·네트워크 없음, 쓰기 경로 없음).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ok = <T>(data: T) => ({ data, error: null });

const repoMock = vi.hoisted(() => ({
	forUser: vi.fn(() => ({ actor: { kind: 'user', ownerId: 'u1', botClientId: null } })),
	listPrincipleVersions: vi.fn()
}));
vi.mock('$lib/server/repo', () => repoMock);
const bodyMock = vi.hoisted(() => ({
	readBriefingBody: vi.fn(async (_repo: unknown, meta: { id: string }) => ({
		a: `<p>${meta.id}</p>`,
		b: null,
		hasSplit: false,
		toc: []
	}))
}));
vi.mock('$lib/server/web/briefingBody', () => bodyMock);

import { load } from './+page.server';

type AnyLoad = (e: unknown) => Promise<Record<string, unknown>>;
const run = (search = '', user: { id: string } | null = { id: 'u1' }) =>
	(load as unknown as AnyLoad)({
		locals: { user, supabase: {} },
		url: new URL(`http://x/principles${search}`)
	});
const status = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		return (e as { status?: number }).status;
	}
	return 200;
};
const row = (report_date: string, id: string, updated_at: string) => ({
	id,
	title: '나의 매매 원칙',
	report_date,
	version: 1,
	summary: null,
	updated_at
});
const ROWS = [
	row('2026-10-12', 'r1012', '2026-11-27T12:15:28Z'),
	row('2026-10-28', 'r1028', '2026-11-27T12:15:15Z')
];

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	repoMock.listPrincipleVersions.mockResolvedValue(ok(ROWS));
});
afterEach(() => vi.restoreAllMocks());

describe('IP-1 /principles load', () => {
	it('로그인 필요: 사용자 없으면 401, DB를 읽지 않음', async () => {
		expect(await status(run('', null))).toBe(401);
		expect(repoMock.listPrincipleVersions).not.toHaveBeenCalled();
	});
	it('현행 = 10-28판(날짜 기준), 이력은 최신→과거, 본문은 저장 캐시 경로로 현행 1건만', async () => {
		const d = await run();
		expect(d).toMatchObject({ title: '투자 원칙', error: null, isCurrent: true });
		expect((d.current as { id: string }).id).toBe('r1028');
		expect((d.selected as { id: string }).id).toBe('r1028');
		expect((d.history as Array<{ report_date: string }>).map((h) => h.report_date)).toEqual([
			'2026-10-28',
			'2026-10-12'
		]);
		expect(bodyMock.readBriefingBody).toHaveBeenCalledTimes(1);
		expect(bodyMock.readBriefingBody.mock.calls[0][1]).toMatchObject({ id: 'r1028', version: 1 });
		expect(d.body).toMatchObject({ a: '<p>r1028</p>' });
	});
	it('?v=2026-10-12 → 이전 버전 본문, 현행 정보는 유지', async () => {
		const d = await run('?v=2026-10-12');
		expect(d.isCurrent).toBe(false);
		expect((d.selected as { id: string }).id).toBe('r1012');
		expect((d.current as { id: string }).id).toBe('r1028');
		expect(bodyMock.readBriefingBody.mock.calls[0][1]).toMatchObject({ id: 'r1012' });
	});
	it('형식 밖 ?v=는 DB를 읽지 않고 404, 없는 날짜는 404', async () => {
		expect(await status(run('?v=2026-13-01'))).toBe(404);
		expect(await status(run('?v=../x'))).toBe(404);
		expect(repoMock.listPrincipleVersions).not.toHaveBeenCalled();
		expect(await status(run('?v=2026-11-01'))).toBe(404);
	});
	it('행 없음 → 빈 상태(오류 아님), ?v=가 있으면 404', async () => {
		repoMock.listPrincipleVersions.mockResolvedValue(ok([]));
		const d = await run();
		expect(d).toMatchObject({
			error: null,
			current: null,
			selected: null,
			history: [],
			body: null
		});
		expect(bodyMock.readBriefingBody).not.toHaveBeenCalled();
		expect(await status(run('?v=2026-10-28'))).toBe(404);
	});
	it('목록 오류 → 일반 문구만(원문 노출 없음), 본문 읽기 없음', async () => {
		repoMock.listPrincipleVersions.mockResolvedValue({
			data: [],
			error: { message: 'relation secret_x does not exist', code: '42P01' }
		});
		const d = await run();
		expect(d.error).toBeTypeOf('string');
		expect(String(d.error)).not.toContain('secret_x');
		expect(d.body).toBeNull();
		expect(bodyMock.readBriefingBody).not.toHaveBeenCalled();
	});
	it('본문 캐시를 못 읽으면 body=null(준비 중), 메타는 그대로', async () => {
		bodyMock.readBriefingBody.mockResolvedValueOnce(null as never);
		const d = await run();
		expect(d.body).toBeNull();
		expect((d.selected as { id: string }).id).toBe('r1028');
	});
});
