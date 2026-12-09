/** B2 홈 현황판 블록: 기존 기록 4곳을 읽어 판정, 한 곳이라도 못 읽으면 오류 블록(원문 없음), 휴장 판정은 KRX 달력. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const repo = vi.hoisted(() => ({
	forUser: vi.fn(() => ({})),
	getLatestDailyBrief: vi.fn<AnyFn>(),
	listFeedAudit: vi.fn<AnyFn>(),
	listReSyncAudit: vi.fn<AnyFn>(),
	listReSyncRuns: vi.fn<AnyFn>()
}));
vi.mock('$lib/server/repo', () => repo);

import { isScheduledDay, loadHomeBlock, loadStatusBlock } from './homeBlocks';

const R = { tag: 'session' } as never;
const NOW = Date.parse('2026-12-09T20:30:00+09:00');
const RAW = { code: '42501', message: 'permission denied for table mcp_audit_log' };

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	vi.clearAllMocks();
	log = vi.spyOn(console, 'error').mockImplementation(() => {});
	repo.getLatestDailyBrief.mockResolvedValue({ data: null, error: null });
	repo.listFeedAudit.mockResolvedValue({ data: [], error: null });
	repo.listReSyncAudit.mockResolvedValue({ data: [], error: null });
	repo.listReSyncRuns.mockResolvedValue({ data: [], error: null });
});

describe('isScheduledDay (KRX 달력)', () => {
	it('평일 영업일 true, 주말·KRX 휴장일 false', () => {
		expect(isScheduledDay('2026-12-09')).toBe(true);
		expect(isScheduledDay('2026-12-12')).toBe(false); // 토
		expect(isScheduledDay('2026-12-13')).toBe(false); // 일
		expect(isScheduledDay('2026-12-25')).toBe(false); // 성탄절
		expect(isScheduledDay('2026-12-31')).toBe(false); // 연말 휴장
		expect(isScheduledDay('2027-02-08')).toBe(false); // 설 연휴
	});
	it('달력 범위 밖(2028~)은 주말만 거른다', () => {
		expect(isScheduledDay('2028-01-03')).toBe(true);
		expect(isScheduledDay('2028-01-01')).toBe(false);
	});
});

describe('loadStatusBlock', () => {
	it('네 곳을 한 번씩만 읽고(소유자 세션 그대로) 판정을 돌려준다', async () => {
		repo.getLatestDailyBrief.mockResolvedValue({
			data: { report_date: '2026-12-09', created_at: '2026-12-09T09:10:00Z' },
			error: null
		});
		const b = await loadStatusBlock(R, NOW);
		expect(repo.getLatestDailyBrief).toHaveBeenCalledTimes(1);
		expect(repo.listFeedAudit).toHaveBeenCalledTimes(1);
		expect(repo.listReSyncAudit).toHaveBeenCalledTimes(1);
		expect(repo.listReSyncRuns).toHaveBeenCalledTimes(1);
		expect(repo.getLatestDailyBrief.mock.calls[0]![0]).toBe(R);
		// 오늘 0시(KST) 이후만 부동산 호출 기록을 읽는다
		expect(repo.listReSyncAudit.mock.calls[0]![1]).toBe('2026-12-08T15:00:00.000Z');
		expect(b.today).toBe('2026-12-09');
		expect(b.lines.map((l) => [l.key, l.state])).toEqual([
			['briefing', 'arrived'],
			['feed', 'late'],
			['realestate', 'late']
		]);
		expect(b.summary).toMatchObject({ arrived: 1, total: 3, tone: 'late' });
		expect(b.statusError).toBeNull();
	});

	it('주말에는 시세·부동산·브리핑이 모두 예정 없음', async () => {
		const b = await loadStatusBlock(R, Date.parse('2026-12-12T21:00:00+09:00'));
		expect(b.lines.map((l) => l.state)).toEqual(['none', 'none', 'none']);
	});

	it.each(['getLatestDailyBrief', 'listFeedAudit', 'listReSyncAudit', 'listReSyncRuns'] as const)(
		'%s를 못 읽으면 잘못된 늦음을 보이지 않고 오류 블록(원문은 서버 로그에만)',
		async (name) => {
			repo[name].mockResolvedValue({
				data: name === 'getLatestDailyBrief' ? null : [],
				error: RAW
			});
			const b = await loadStatusBlock(R, NOW);
			expect(b.statusError).toBeTruthy();
			expect(b.lines).toEqual([]);
			expect(JSON.stringify(b)).not.toContain('permission denied');
			expect(log).toHaveBeenCalled();
			expect(JSON.stringify(log.mock.calls)).toContain('permission denied');
		}
	);

	it('loadHomeBlock("status")는 reject하지 않는다(예상 못 한 throw도 오류 블록)', async () => {
		repo.listFeedAudit.mockRejectedValue(new Error('boom'));
		const b = (await loadHomeBlock(R, 'status')) as { statusError: string | null };
		expect(b.statusError).toBeTruthy();
	});
});
