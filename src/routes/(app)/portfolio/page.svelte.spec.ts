/**
 * FE-07 변경 요청 화면 렌더(client). 값은 시안 샘플과 겹치지 않는 임의 숫자.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';

// beforeNavigate 콜백을 받아 두어 화면 이동(다른 경로·닫기·같은 화면 #이동)을 테스트에서 직접 일으킨다.
const navCbs = vi.hoisted(() => [] as Array<(n: unknown) => void>);
vi.mock('$app/navigation', () => ({
	beforeNavigate: (cb: (n: unknown) => void) => {
		navCbs.push(cb);
	},
	invalidateAll: vi.fn(async () => {})
}));
vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) }));

// Nit-B: 시트를 연 뒤에만 proposedProblem 을 참으로 바꿔 confirmApprove 가드를 검사한다.
const nitbBlock = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/queue/proposals', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/queue/proposals')>();
	return {
		...actual,
		proposedProblem: (item: Parameters<(typeof actual)['proposedProblem']>[0]) =>
			nitbBlock.on
				? { ruleId: 'R-FMT-13' as const, keys: ['avg_price'] }
				: actual.proposedProblem(item)
	};
});

import { invalidateAll } from '$app/navigation';
import Page from './+page.svelte';
import { makeItem } from '../../../../tests/queue/testItem';
import { makeRow } from '../../../../tests/portfolio/testRow';
import { toast } from '$lib/components/ui/toast.svelte';

// PPMB-52: 기록 수정·고쳐서 반영 시트는 지연 청크. 미리 받아 두면 화면의 import()가 마이크로태스크로 끝난다.
beforeAll(async () => {
	await import('$lib/components/queue/CorrectionSheet.svelte');
	await import('$lib/components/queue/OverrideSheet.svelte');
	await import('$lib/components/journal/JournalRefPanel.svelte');
});
const realTimeout = globalThis.setTimeout.bind(globalThis);
/** 지연 시트가 그려질 때까지(진짜 시계로 기다림 — 가짜 타이머의 5초 유예는 움직이지 않는다) */
async function sheet(testid: string): Promise<HTMLElement> {
	for (let i = 0; i < 400; i++) {
		flushSync();
		const el = document.querySelector(`[data-testid="${testid}"]`);
		if (el) return el as HTMLElement;
		await new Promise((r) => realTimeout(r, 5));
	}
	throw new Error(`sheet ${testid} not rendered`);
}

const base = {
	title: '포트폴리오',
	pendingCount: 0,
	userEmail: null,
	queue: { items: [], total: 0 },
	queueError: null,
	history: { items: [], total: 0 },
	historyError: null,
	holdings: [],
	positionsError: null,
	portfolio: { rows: [], totalKrw: null, usdkrw: null, holdCount: 0 },
	portfolioError: null,
	valuationError: null,
	attentionNeeded: [],
	attentionLimit: 50,
	attentionError: null
};

const NOTICE = '최근 50건만 보여드려요. 처리하면 나머지가 보여요.';
const attnItems = (n: number) =>
	Array.from({ length: n }, (_, i) =>
		makeItem({
			id: `at${i}`,
			display_id: `P-${String(7000 + i)}`,
			status: 'conflict',
			attention_started_at: '2026-11-21T00:00:00Z'
		})
	);
const occurrences = (t: string, needle: string) => t.split(needle).length - 1;

const text = (c: Element) => c.textContent ?? '';
const cardOf = (c: Element, id: string) =>
	[...c.querySelectorAll('[data-testid="queue-card"]')].find((e) =>
		e.getAttribute('aria-label')?.startsWith(id)
	) as HTMLElement;

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
	navCbs.length = 0;
	// 토스트는 앱 전역 싱글턴이라 앞 테스트의 토스트가 남으면 다음 단언이 공허하게 통과한다.
	toast.items = [];
	vi.mocked(invalidateAll).mockReset();
	vi.mocked(invalidateAll).mockImplementation(async () => {});
	fetchSpy = vi.fn(
		async () =>
			new Response(
				JSON.stringify({
					type: 'success',
					status: 200,
					data: { ok: true, proposal: { status: 'approved' } }
				})
			)
	);
	vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
	nitbBlock.on = false;
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('FE-07 변경 요청 렌더', () => {
	it('빈 상태: 블록마다 한국어 빈 상태, 시안 수치 없음', async () => {
		const { container } = render(Page, { data: base as never });
		const t = text(container);
		expect(t).toContain('확인할 요청이 없어요');
		expect(t).toContain('아직 보유 기록이 없어요');
		// §30 P1-1: 보유 0건이면 자산 비중 카드는 그리지 않는다
		expect(t).not.toContain('비중을 낼 평가금액이 없어요');
		expect(container.querySelector('#weights')).toBeNull();
		expect(t).not.toMatch(/P-04\d\d|295\.04|290\.98|SGOV|NAVER|알파벳|예시|충돌/);
		expect(container.querySelector('#queue')).not.toBeNull();
	});

	it('오류: 블록별 일반 문구만', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				queueError: '목록을 불러오지 못했어요.',
				historyError: '목록을 불러오지 못했어요.',
				attentionError: '목록을 불러오지 못했어요.',
				positionsError: '목록을 불러오지 못했어요.'
			} as never
		});
		expect(container.querySelectorAll('[role="alert"]').length).toBeGreaterThanOrEqual(3);
		expect(text(container)).toContain('변경 요청을 불러오지 못했어요');
	});

	it('close는 고쳐서 반영 없이 3칸 + 안내, set_qty_avg는 2×2', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				queue: {
					items: [
						makeItem({ id: 'a', display_id: 'P-0101' }),
						makeItem({ id: 'b', display_id: 'P-0102', change_type: 'close', proposed_values: {} })
					],
					total: 2
				}
			} as never
		});
		const a = cardOf(container, 'P-0101');
		const b = cardOf(container, 'P-0102');
		expect(a.querySelectorAll('.acts button')).toHaveLength(4);
		expect(a.querySelector('[data-action="override"]')).not.toBeNull();
		expect(b.querySelector('[data-action="override"]')).toBeNull();
		expect(b.querySelectorAll('.acts button')).toHaveLength(3);
		expect(text(b)).toContain('보유 종료는 고칠 항목이 없어');
		// 왼쪽 색 세로선 없음
		expect(getComputedStyle(a).borderLeftWidth).toBe(getComputedStyle(a).borderRightWidth);
	});

	it('미리 막힌 카드: 배지 확인 대기 유지, 반영·고쳐서 반영 aria-disabled+describedby, 확인 필요 묶음 아님', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				queue: {
					items: [
						makeItem({
							id: 's',
							display_id: 'P-0201',
							approval_version: 9,
							request_values: { qty: 11 },
							live_values: { qty: 14, avg_price: 1111, currency: 'KRW' }
						})
					],
					total: 1
				}
			} as never
		});
		const c = cardOf(container, 'P-0201');
		const ok = c.querySelector('[data-action="approve"]')!;
		const ov = c.querySelector('[data-action="override"]')!;
		expect(ok.getAttribute('aria-disabled')).toBe('true');
		expect(ov.getAttribute('aria-disabled')).toBe('true');
		const note = c.querySelector('[data-testid="pre-blocked"]')!;
		expect(ok.getAttribute('aria-describedby')).toBe(note.id);
		expect(text(note)).toContain('요청 기준 11주 → 지금 14주');
		expect(text(c)).toContain('확인 대기');
		expect(text(c)).not.toContain('반영 안 됨');
		expect(c.querySelector('[data-action="hold"]')!.getAttribute('aria-disabled')).toBeNull();
		expect(container.querySelector('[data-testid="attention"]')).toBeNull();
		(ok as HTMLElement).click();
		flushSync();
		expect(document.querySelector('[data-testid="approve-confirm"]')).toBeNull();
	});

	it('서버 conflict 항목은 확인 필요 묶음 + ⚠ 반영 안 됨(보유가 달라짐) + 확인했어요', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				attentionNeeded: [
					makeItem({
						id: 'c',
						display_id: 'P-0301',
						status: 'conflict',
						attention_started_at: '2026-11-21T00:00:00Z'
					})
				]
			} as never
		});
		const attn = container.querySelector('[data-testid="attention"]')!;
		expect(attn).not.toBeNull();
		expect(text(attn)).toContain('반영 안 됨(보유가 달라짐)');
		expect(text(attn)).toContain('반영 안 된 요청이 있어요(보유가 달라짐·기한 지남)');
		expect(text(attn)).not.toContain('기록 달라짐');
		expect(attn.querySelector('[data-action="ack"]')).not.toBeNull();
		expect(attn.querySelector('[data-action="approve"]')).toBeNull();
	});

	it('지난 내역: 값을 고친 반영만 ✓ 반영됨 · 값 고침, 사용자 기록 수정·close는 반영됨', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				history: {
					items: [
						makeItem({
							id: 'm',
							display_id: 'P-0401',
							status: 'approved',
							applied_values: { qty: 12, avg_price: 1234 },
							decision_note: '체결 수량 확인'
						}),
						makeItem({
							id: 'u',
							display_id: 'P-0402',
							status: 'approved',
							proposed_by_type: 'user',
							applied_values: { qty: 1, avg_price: 1 }
						}),
						makeItem({
							id: 's',
							display_id: 'P-0403',
							status: 'approved',
							applied_values: { qty: '13', avg_price: '1234.0000' }
						})
					],
					total: 3
				}
			} as never
		});
		const seg = [...container.querySelectorAll('.seg button')].find(
			(b) => b.textContent === '지난 내역'
		) as HTMLElement;
		seg.click();
		flushSync();
		expect(text(cardOf(container, 'P-0401'))).toContain('반영됨 · 값 고침');
		expect(text(cardOf(container, 'P-0401'))).toContain('체결 수량 확인');
		expect(text(cardOf(container, 'P-0402'))).not.toContain('값 고침');
		expect(text(cardOf(container, 'P-0402'))).toContain('(직접 수정)');
		expect(text(cardOf(container, 'P-0403'))).not.toContain('값 고침');
	});

	it('확인 필요 잘림 안내: 50건이면 없음, 51건 이상이면 정확한 문구 1회, 배지 숫자는 실제 건수', async () => {
		const at50 = render(Page, {
			data: {
				...base,
				attentionNeeded: attnItems(50),
				attentionShown: 50,
				attentionTotal: 50
			} as never
		});
		expect(text(at50.container)).not.toContain('보여드려요');
		expect(at50.container.querySelector('[data-testid="attention-truncated"]')).toBeNull();
		expect(text(at50.container.querySelector('.attn .count')!)).toBe('50건');
		at50.unmount();

		const at51 = render(Page, {
			data: {
				...base,
				attentionNeeded: attnItems(50),
				attentionShown: 50,
				attentionTotal: 83
			} as never
		});
		const attn = at51.container.querySelector('[data-testid="attention"]')!;
		expect(occurrences(text(attn), NOTICE)).toBe(1);
		const note = attn.querySelector('[data-testid="attention-truncated"]')!;
		expect(text(note).trim()).toBe(NOTICE);
		// 안내는 목록(.cards) 바로 아래
		expect(attn.querySelector('.cards')!.nextElementSibling).toBe(note);
		// 배지는 잘린 목록 길이(50)가 아니라 실제 건수
		expect(text(attn.querySelector('.count')!)).toBe('83건');
	});

	it('확인 필요 잘림 안내: 경계 51건이면 안내, 건수 조회 실패(목록 길이로 대체)면 안내 없음', async () => {
		const at51 = render(Page, {
			data: {
				...base,
				attentionNeeded: attnItems(50),
				attentionShown: 50,
				attentionTotal: 51
			} as never
		});
		expect(occurrences(text(at51.container), NOTICE)).toBe(1);
		expect(text(at51.container.querySelector('.attn .count')!)).toBe('51건');
		at51.unmount();
		const few = render(Page, {
			data: {
				...base,
				attentionNeeded: attnItems(3),
				attentionShown: 3,
				attentionTotal: 3
			} as never
		});
		expect(text(few.container)).not.toContain('보여드려요');
		few.unmount();
		// 총건수가 정확히 50이면(보여 준 건수가 더 적어도) 50 초과가 아니므로 안내 없음
		const edge = render(Page, {
			data: {
				...base,
				attentionNeeded: attnItems(49),
				attentionShown: 49,
				attentionTotal: 50
			} as never
		});
		expect(text(edge.container)).not.toContain('보여드려요');
	});

	it('확인 필요 잘림 안내: 상한 숫자는 서버가 준 attentionLimit을 따른다(30이면 30건)', async () => {
		const at31 = render(Page, {
			data: {
				...base,
				attentionLimit: 30,
				attentionNeeded: attnItems(30),
				attentionShown: 30,
				attentionTotal: 31
			} as never
		});
		const note = at31.container.querySelector('[data-testid="attention-truncated"]')!;
		expect(text(note).trim()).toBe('최근 30건만 보여드려요. 처리하면 나머지가 보여요.');
		at31.unmount();
		// 총건수가 상한(30)과 같으면 안내 없음. 50이 하드코딩돼 있으면 이 경우를 구별하지 못한다.
		const at30 = render(Page, {
			data: {
				...base,
				attentionLimit: 30,
				attentionNeeded: attnItems(30),
				attentionShown: 30,
				attentionTotal: 30
			} as never
		});
		expect(at30.container.querySelector('[data-testid="attention-truncated"]')).toBeNull();
		at30.unmount();
		// 상한 30에서 총건수 45 → 안내(50 하드코딩이면 안내가 사라진다)
		const at45 = render(Page, {
			data: {
				...base,
				attentionLimit: 30,
				attentionNeeded: attnItems(30),
				attentionShown: 30,
				attentionTotal: 45
			} as never
		});
		expect(occurrences(text(at45.container), '보여드려요')).toBe(1);
		expect(text(at45.container.querySelector('.attn .count')!)).toBe('45건');
	});

	// B: 다른 세션에서 새 요청으로 바뀐(superseded) 요청은 오류 톤이 아니라 중립 안내.
	it('반영 전송이 SUPERSEDED로 돌아오면 중립 안내만 띄우고 오류 토스트·충돌 이동은 없다', async () => {
		vi.useFakeTimers();
		fetchSpy.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						type: 'failure',
						status: 400,
						data: {
							ok: false,
							code: 'SUPERSEDED',
							status: 'superseded',
							message: 'x',
							ruleIds: ['UNMAPPED']
						}
					})
				)
		);
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'ps', display_id: 'P-0698' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0698').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		await vi.advanceTimersByTimeAsync(5100);
		await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalled());
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const msgs = toast.items.map((t) => [t.message, t.tone ?? null]);
		expect(
			msgs.filter(([m]) => m === '이미 새 요청으로 바뀌었어요. 새 요청을 확인해 주세요')
		).toHaveLength(1);
		expect(toast.items.some((t) => t.tone === 'err')).toBe(false);
		expect(text(container)).not.toContain('반영 안 됨(보유가 달라짐)');
		// 낙관 상태가 풀려 카드가 대기 목록에 그대로 보인다(재조회가 실제 상태로 바꾼다).
		flushSync();
		expect(cardOf(container, 'P-0698')).toBeTruthy();
		expect(toast.items.find((t) => t.message.startsWith('이미 새 요청'))?.tone).toBe('default');
	});

	it('보류가 SUPERSEDED로 돌아와도 중립 안내(오류 톤 아님)', async () => {
		fetchSpy.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						type: 'failure',
						status: 400,
						data: {
							ok: false,
							code: 'SUPERSEDED',
							status: 'superseded',
							message: 'x',
							ruleIds: ['UNMAPPED']
						}
					})
				)
		);
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'ph', display_id: 'P-0697' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0697').querySelector('[data-action="hold"]') as HTMLElement).click();
		await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
		expect(toast.items.map((t) => t.message)).toContain(
			'이미 새 요청으로 바뀌었어요. 새 요청을 확인해 주세요'
		);
		expect(toast.items.some((t) => t.tone === 'err')).toBe(false);
	});

	it('확인 필요 잘림 안내: 서버가 정확히 상한(50/50)만 보냈고 화면에서 409 카드가 하나 더해져도 안내는 없다', async () => {
		vi.useFakeTimers();
		fetchSpy.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						type: 'failure',
						status: 409,
						data: { ok: false, code: 'CONFLICT', status: 'conflict', message: 'x' }
					})
				)
		);
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'pc', display_id: 'P-0699' })], total: 1 },
				attentionNeeded: attnItems(50),
				attentionShown: 50,
				attentionTotal: 50
			} as never
		});
		expect(container.querySelector('[data-testid="attention-truncated"]')).toBeNull();
		(cardOf(container, 'P-0699').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		await vi.advanceTimersByTimeAsync(5100);
		await vi.waitFor(() => {
			const attn = container.querySelector('[data-testid="attention"]')!;
			expect(text(attn)).toContain('P-0699');
			// 50(서버) + 1(화면에서 옮겨진 카드): 총건수는 50이라 잘린 게 아니다.
			expect(text(attn.querySelector('.count')!)).toBe('51건');
		});
		expect(container.querySelector('[data-testid="attention-truncated"]')).toBeNull();
		expect(text(container)).not.toContain('보여드려요');
	});

	it('G-2: 반영은 확인 뒤 5초가 지나야 보내고, 되돌리기면 보내지 않는다', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'g', display_id: 'P-0501' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0501').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		expect(cardOf(container, 'P-0501')).toBeUndefined();
		await vi.advanceTimersByTimeAsync(4900);
		expect(fetchSpy).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(200);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('?/approve');
		const body = init.body as FormData;
		expect(body.get('id')).toBe('g');
		expect(body.has('overrides')).toBe(false);
	});

	it('G-2: 되돌리기·pagehide면 요청을 보내지 않는다', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: {
					items: [
						makeItem({ id: 'x', display_id: 'P-0601' }),
						makeItem({ id: 'y', display_id: 'P-0602' })
					],
					total: 2
				}
			} as never
		});
		(cardOf(container, 'P-0601').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		// ToastHost는 루트 레이아웃에 있으므로 토스트 store의 '되돌리기' 동작을 직접 누른다.
		const undo = toast.items.findLast((t) => t.action?.label === '되돌리기');
		expect(undo).toBeDefined();
		undo!.action!.onclick();
		flushSync();
		expect(cardOf(container, 'P-0601')).toBeDefined();

		(cardOf(container, 'P-0602').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		window.dispatchEvent(new Event('pagehide'));
		await vi.advanceTimersByTimeAsync(6000);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('확인했어요: 전송 뒤 재조회가 실패해도 처리 안 된 거부 없이 안내가 나오고 버튼이 다시 눌린다', async () => {
		vi.mocked(invalidateAll).mockImplementationOnce(async () => {
			throw new Error('network');
		});
		const { container } = render(Page, {
			data: {
				...base,
				attentionNeeded: [makeItem({ id: 'k', display_id: 'P-0901', status: 'expired' })]
			} as never
		});
		const ack = () => container.querySelector('[data-action="ack"]') as HTMLElement;
		ack().click();
		await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
		await vi.waitFor(() => {
			flushSync();
			expect(ack().getAttribute('aria-disabled')).toBeNull();
		});
		expect(toast.items.some((t) => t.message.startsWith('확인했어요'))).toBe(true);
		expect(toast.items.some((t) => t.tone === 'err')).toBe(false);
	});

	it('거절은 확인 뒤 바로 보낸다(5초 유예 없음)', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'r', display_id: 'P-0701' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0701').querySelector('[data-action="reject"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
		await vi.advanceTimersByTimeAsync(0);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect((fetchSpy.mock.calls[0] as [string])[0]).toBe('?/reject');
	});

	it('고쳐서 반영: 허용 키 입력만, 확인 → 5초 뒤 overrides JSON + note', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'o', display_id: 'P-0801' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0801').querySelector('[data-action="override"]') as HTMLElement).click();
		const ov = await sheet('override-edit');
		const inputs = [...ov.querySelectorAll('input, select')] as HTMLInputElement[];
		const labels = inputs.map((i) => i.getAttribute('aria-label'));
		expect(labels).toEqual(['내가 고친 수량', '내가 고친 평균 단가', null]);
		expect(text(ov)).not.toMatch(/내가 고친 통화/);
		const next = document.querySelector('[data-action="override-next"]') as HTMLElement;
		expect(next.getAttribute('aria-disabled')).toBe('true');
		inputs[0].value = '12';
		inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
		inputs[2].value = '체결 수량 확인';
		inputs[2].dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		expect(next.getAttribute('aria-disabled')).toBeNull();
		next.click();
		flushSync();
		expect(document.querySelector('[data-testid="override-confirm"]')).not.toBeNull();
		(document.querySelector('[data-action="override-submit"]') as HTMLElement).click();
		flushSync();
		// PPMB-52: 시트의 참고 패널은 읽기 전용 GET /journal/ref 만 부른다(쓰기 아님)
		const refCalls = () =>
			fetchSpy.mock.calls.filter((c) => String((c as [string])[0]).startsWith('/journal/ref'));
		const actionCalls = () =>
			fetchSpy.mock.calls.filter((c) => !String((c as [string])[0]).startsWith('/journal/ref'));
		expect(refCalls().every((c) => !(c as [string, RequestInit])[1]?.method)).toBe(true);
		await vi.advanceTimersByTimeAsync(4000);
		expect(actionCalls()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1100);
		expect(actionCalls()).toHaveLength(1);
		const body = (actionCalls()[0] as [string, RequestInit])[1].body as FormData;
		expect(JSON.parse(String(body.get('overrides')))).toEqual({ qty: 12 });
		expect(body.get('note')).toBe('체결 수량 확인');
	});

	it('확인했어요는 바로 ?/ack(kind=position)', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				attentionNeeded: [makeItem({ id: 'k', display_id: 'P-0901', status: 'expired' })]
			} as never
		});
		(container.querySelector('[data-action="ack"]') as HTMLElement).click();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('?/ack');
		expect((init.body as FormData).get('kind')).toBe('position');
	});

	it('기록 수정: 보유 행에서 시작, 확인 뒤 5초가 지나야 ?/correct(base_version·client_ref 포함)', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				holdings: [
					{
						id: 'pos-9',
						name: '보유종목',
						status: 'holding',
						currency: 'KRW',
						qty: 7,
						avg_price: 3333,
						approval_version: 5,
						asset_type: 'stock'
					}
				],
				portfolio: {
					...base.portfolio,
					rows: [makeRow({ id: 'pos-9', name: '보유종목', qty: 7, avg_price: 3333 })]
				}
			} as never
		});
		(container.querySelector('[data-action="correct"]') as HTMLElement).click();
		const ce = await sheet('correction-edit');
		expect(text(ce)).not.toMatch(/고쳐서 반영|값 고침/);
		// 통화는 칩(radiogroup)이라 입력란은 종목·수량·평균 단가·이유
		const [, qty, , reason] = [...ce.querySelectorAll('input, select')] as HTMLInputElement[];
		qty.value = '8';
		qty.dispatchEvent(new Event('input', { bubbles: true }));
		reason.value = '증권사 앱 확인';
		reason.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		(document.querySelector('[data-action="correction-next"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="correction-submit"]') as HTMLElement).click();
		flushSync();
		expect(text(container)).toContain('8주');
		await vi.advanceTimersByTimeAsync(4900);
		expect(fetchSpy).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(200);
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('?/correct');
		const body = init.body as FormData;
		expect(body.get('position_id')).toBe('pos-9');
		expect(body.get('qty')).toBe('8');
		expect(body.get('base_version')).toBe('5');
		expect(String(body.get('client_ref'))).toMatch(/^[0-9a-f-]{36}$/);
	});

	// FE-07 Low-2: 예약(5초 유예)·전송 중인 기록 수정이 있는 행은 '기록 수정'을 잠근다.
	const correctionData = {
		...base,
		holdings: [
			{
				id: 'pos-9',
				name: '보유종목',
				status: 'holding',
				currency: 'KRW',
				qty: 7,
				avg_price: 3333,
				approval_version: 5,
				asset_type: 'stock'
			}
		],
		portfolio: {
			...base.portfolio,
			rows: [makeRow({ id: 'pos-9', name: '보유종목', qty: 7, avg_price: 3333 })]
		}
	};
	const correctBtn = (c: Element) => c.querySelector('[data-action="correct"]') as HTMLElement;
	const correctionSheet = () => document.querySelector('[data-testid="correction-edit"]');
	const submitCorrection = async (c: Element, qtyValue: string, reasonValue: string) => {
		correctBtn(c).click();
		const ce = await sheet('correction-edit');
		const [, qty, , reason] = [...ce.querySelectorAll('input, select')] as HTMLInputElement[];
		qty.value = qtyValue;
		qty.dispatchEvent(new Event('input', { bubbles: true }));
		reason.value = reasonValue;
		reason.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		(document.querySelector('[data-action="correction-next"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="correction-submit"]') as HTMLElement).click();
		flushSync();
	};
	const correctCalls = () =>
		fetchSpy.mock.calls.filter((call) => (call as [string, RequestInit])[0] === '?/correct');
	const correctBody = (n: number) =>
		(correctCalls()[n] as [string, RequestInit])[1].body as FormData;

	it('Low-2: 기록 수정 예약(5초 유예)·전송 중에는 같은 행 기록 수정이 잠기고, 첫 전송은 원래 값 그대로 한 번만, 끝나면 풀린다', async () => {
		vi.useFakeTimers();
		let release: (r: Response) => void = () => {};
		fetchSpy.mockImplementationOnce(
			() =>
				new Promise<Response>((resolve) => {
					release = resolve;
				})
		);
		const { container } = render(Page, { data: correctionData as never });
		expect(correctBtn(container).getAttribute('aria-disabled')).toBeNull();
		await submitCorrection(container, '8', '증권사 앱 확인');
		expect(correctionSheet()).toBeNull();

		// 유예 중: 잠김 — 다시 눌러도 시트가 열리지 않는다
		expect(correctBtn(container).getAttribute('aria-disabled')).toBe('true');
		correctBtn(container).click();
		flushSync();
		expect(correctionSheet()).toBeNull();
		expect(text(container)).toContain('8주');

		// 5초 뒤 첫 수정만 전송, 전송 중에도 잠김
		await vi.advanceTimersByTimeAsync(5100);
		expect(correctCalls()).toHaveLength(1);
		const body = correctBody(0);
		expect([...body.keys()].sort()).toEqual(
			['avg_price', 'base_version', 'client_ref', 'currency', 'position_id', 'qty', 'reason'].sort()
		);
		expect(body.get('position_id')).toBe('pos-9');
		expect(body.get('qty')).toBe('8');
		expect(body.get('avg_price')).toBe('3333');
		expect(body.get('currency')).toBe('KRW');
		expect(body.get('reason')).toBe('증권사 앱 확인');
		expect(body.get('base_version')).toBe('5');
		expect(String(body.get('client_ref'))).toMatch(/^[0-9a-f-]{36}$/);
		expect(correctBtn(container).getAttribute('aria-disabled')).toBe('true');
		correctBtn(container).click();
		flushSync();
		expect(correctionSheet()).toBeNull();

		// 전송은 끝났지만 재조회(invalidateAll)가 아직이면 계속 잠김
		let refreshed: () => void = () => {};
		vi.mocked(invalidateAll).mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					refreshed = resolve;
				})
		);
		release(new Response(JSON.stringify({ type: 'success', status: 200, data: { ok: true } })));
		await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
		flushSync();
		expect(correctBtn(container).getAttribute('aria-disabled')).toBe('true');
		correctBtn(container).click();
		flushSync();
		expect(correctionSheet()).toBeNull();

		// 재조회가 끝나야 풀림, 두 번째 예약은 없었다
		refreshed();
		await vi.waitFor(() => {
			flushSync();
			expect(correctBtn(container).getAttribute('aria-disabled')).toBeNull();
		});
		await vi.advanceTimersByTimeAsync(6000);
		expect(correctCalls()).toHaveLength(1);
		correctBtn(container).click();
		expect(await sheet('correction-edit')).not.toBeNull();
	});

	it('Low-2: 되돌리기 뒤에는 같은 행 기록 수정이 다시 열리고 새 수정이 예약된다(첫 수정은 보내지 않음)', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, { data: correctionData as never });
		await submitCorrection(container, '8', '첫 수정');
		expect(correctBtn(container).getAttribute('aria-disabled')).toBe('true');
		toast.items.findLast((t) => t.action?.label === '되돌리기')!.action!.onclick();
		flushSync();
		expect(correctBtn(container).getAttribute('aria-disabled')).toBeNull();
		await submitCorrection(container, '9', '다시 수정');
		expect(correctBtn(container).getAttribute('aria-disabled')).toBe('true');
		await vi.advanceTimersByTimeAsync(5100);
		expect(correctCalls()).toHaveLength(1);
		expect(correctBody(0).get('qty')).toBe('9');
		expect(correctBody(0).get('reason')).toBe('다시 수정');
		expect(correctBody(0).get('base_version')).toBe('5');
	});

	it('Low-2: 재조회(invalidateAll)가 실패해도 잠금이 풀린다', async () => {
		vi.useFakeTimers();
		vi.mocked(invalidateAll).mockImplementationOnce(async () => {
			throw new Error('network');
		});
		const { container } = render(Page, { data: correctionData as never });
		await submitCorrection(container, '8', '증권사 앱 확인');
		expect(correctBtn(container).getAttribute('aria-disabled')).toBe('true');
		await vi.advanceTimersByTimeAsync(5100);
		expect(correctCalls()).toHaveLength(1);
		await vi.waitFor(() => {
			flushSync();
			expect(correctBtn(container).getAttribute('aria-disabled')).toBeNull();
		});
	});

	it('pagehide로 버려진 예약은 누를 수 없는 되돌리기 토스트도 내린다(반영·기록 수정)', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...correctionData,
				queue: { items: [makeItem({ id: 'd', display_id: 'P-0901' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0901').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		await submitCorrection(container, '8', '증권사 앱 확인');
		expect(toast.items.filter((t) => t.action?.label === '되돌리기')).toHaveLength(2);
		window.dispatchEvent(new Event('pagehide'));
		flushSync();
		expect(toast.items.filter((t) => t.action?.label === '되돌리기')).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(6000);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	const principleItem = (over: Parameters<typeof makeItem>[0] = {}) =>
		makeItem({
			kind: 'principle',
			change_type: 'principle',
			display_id: 'R-0031',
			base_version: 4,
			approval_version: null,
			proposed_values: {},
			request_values: null,
			live_values: null,
			position_id: null,
			name: null,
			ticker: null,
			asset_type: null,
			clause_ref: '2-1',
			body_preview: '새 원칙 본문 줄',
			reason: '원칙 이유 줄',
			...over
		});

	it('원칙 개정 요청: R- 번호, 본문은 평문, 고쳐서 반영 없이 반영·보류·거절 3칸', async () => {
		const { container } = render(Page, {
			data: {
				...base,
				queue: {
					items: [
						principleItem({ id: 'p1' }),
						principleItem({
							id: 'p2',
							display_id: 'R-0032',
							status: 'on_hold',
							body_preview: '<b>굵게</b>'
						})
					],
					total: 2
				}
			} as never
		});
		const c = cardOf(container, 'R-0031');
		expect(c).toBeDefined();
		expect(c.getAttribute('data-kind')).toBe('principle');
		expect(text(c)).toContain('투자 원칙 개정 · 2-1');
		expect(text(c)).toContain('새 원칙 본문 줄');
		expect(text(c)).toContain('원칙 이유 줄');
		expect(c.querySelector('[data-action="override"]')).toBeNull();
		expect(c.querySelector('[data-action="approve"]')?.getAttribute('aria-disabled')).toBeNull();
		expect(c.querySelectorAll('.acts button')).toHaveLength(3);
		const held = cardOf(container, 'R-0032');
		expect(held.querySelector('[data-action="unhold"]')?.textContent).toContain('대기로 되돌리기');
		// 본문은 평문: 태그가 요소로 만들어지지 않는다
		expect(held.querySelector('[data-testid="principle-body"] b')).toBeNull();
		expect(text(held)).toContain('<b>굵게</b>');
		expect(text(container)).not.toContain('충돌');
	});

	it('G-2: 원칙 반영도 5초 뒤 ?/approvePrinciple(id만), 되돌리기·pagehide면 보내지 않는다', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: {
					items: [
						principleItem({ id: 'pa', display_id: 'R-0041' }),
						principleItem({ id: 'pb', display_id: 'R-0042' }),
						principleItem({ id: 'pc', display_id: 'R-0043' })
					],
					total: 3
				}
			} as never
		});
		const approve = (id: string) => {
			(cardOf(container, id).querySelector('[data-action="approve"]') as HTMLElement).click();
			flushSync();
			expect(document.querySelector('[data-testid="principle-body"]')).not.toBeNull();
			(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
			flushSync();
		};
		approve('R-0041');
		expect(cardOf(container, 'R-0041')).toBeUndefined();
		toast.items.findLast((t) => t.action?.label === '되돌리기')!.action!.onclick();
		flushSync();
		expect(cardOf(container, 'R-0041')).toBeDefined();
		await vi.advanceTimersByTimeAsync(6000);
		expect(fetchSpy).not.toHaveBeenCalled();

		approve('R-0042');
		window.dispatchEvent(new Event('pagehide'));
		await vi.advanceTimersByTimeAsync(6000);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('G-2: 원칙 반영은 4.9초엔 안 보내고 5초 뒤 한 번 보낸다', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [principleItem({ id: 'pd', display_id: 'R-0044' })], total: 1 }
			} as never
		});
		(cardOf(container, 'R-0044').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		await vi.advanceTimersByTimeAsync(4900);
		expect(fetchSpy).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(200);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('?/approvePrinciple');
		const body = init.body as FormData;
		expect([...body.keys()]).toEqual(['id']);
		expect(body.get('id')).toBe('pd');
	});

	it('원칙 거절(확인 뒤 즉시)·보류·대기로 되돌리기는 ?/decidePrinciple, 확인했어요는 ?/ack kind=principle', async () => {
		vi.useFakeTimers();
		const { container } = render(Page, {
			data: {
				...base,
				queue: {
					items: [
						principleItem({ id: 'r1', display_id: 'R-0051' }),
						principleItem({ id: 'r2', display_id: 'R-0052' }),
						principleItem({ id: 'r3', display_id: 'R-0053', status: 'on_hold' })
					],
					total: 3
				},
				attentionNeeded: [
					principleItem({
						id: 'r4',
						display_id: 'R-0054',
						status: 'conflict',
						body_truncated: true
					})
				]
			} as never
		});
		(cardOf(container, 'R-0051').querySelector('[data-action="reject"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
		await vi.advanceTimersByTimeAsync(0);
		(cardOf(container, 'R-0052').querySelector('[data-action="hold"]') as HTMLElement).click();
		await vi.advanceTimersByTimeAsync(0);
		(cardOf(container, 'R-0053').querySelector('[data-action="unhold"]') as HTMLElement).click();
		await vi.advanceTimersByTimeAsync(0);
		const att = cardOf(container, 'R-0054');
		expect(text(att)).toContain('반영 안 됨(보유가 달라짐)');
		// 확인 필요 원칙 카드도 본문 평문 미리보기를 보인다
		expect(att.querySelector('[data-testid="principle-body"]')).not.toBeNull();
		expect(text(att)).toContain('새 원칙 본문 줄');
		expect(text(att)).toContain('본문이 길어 앞부분만 보여요');
		(att.querySelector('[data-action="ack"]') as HTMLElement).click();
		await vi.advanceTimersByTimeAsync(0);
		const calls = (fetchSpy.mock.calls as [string, RequestInit][]).map(([u, i]) => [
			u,
			Object.fromEntries((i.body as FormData).entries())
		]);
		expect(calls).toEqual([
			['?/decidePrinciple', { id: 'r1', action: 'reject' }],
			['?/decidePrinciple', { id: 'r2', action: 'hold' }],
			['?/decidePrinciple', { id: 'r3', action: 'unhold' }],
			['?/ack', { id: 'r4', kind: 'principle' }]
		]);
	});

	it('포지션 그대로 반영 409는 확인 필요로 옮기고 중립 토스트(시트 없음, 일반 오류 토스트 아님)', async () => {
		vi.useFakeTimers();
		fetchSpy.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						type: 'failure',
						status: 409,
						data: { ok: false, code: 'CONFLICT', status: 'conflict', message: 'x' }
					})
				)
		);
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [makeItem({ id: 'pc', display_id: 'P-0601' })], total: 1 }
			} as never
		});
		(cardOf(container, 'P-0601').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		await vi.advanceTimersByTimeAsync(5100);
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('?/approve');
		expect((init.body as FormData).has('overrides')).toBe(false);
		await vi.waitFor(() =>
			expect(
				toast.items.some((t) => t.message === '반영 안 됨(보유가 달라짐) · ‘확인 필요’로 옮겼어요')
			).toBe(true)
		);
		const conflictToast = toast.items.find((t) => t.message.includes('반영 안 됨'))!;
		expect(conflictToast.tone).not.toBe('err');
		// 화면 안에서 '확인 필요' 묶음으로 옮겨진다(페이지 이동 없음).
		await vi.waitFor(() => {
			const attn = container.querySelector('[data-testid="attention"]');
			expect(attn).not.toBeNull();
			expect(text(attn!)).toContain('P-0601');
		});
		// 시트는 열리지 않는다(그대로 반영이라 고쳐서 반영 시트 경로 아님).
		expect(document.querySelector('[data-testid="override-edit"]')).toBeNull();
	});

	describe('FE-07 Low-1: 같은 종목 형제 요청 잠금', () => {
		const approveBtn = (c: Element, id: string) =>
			cardOf(c, id).querySelector('[data-action="approve"]') as HTMLElement;
		const locked = (c: Element, id: string) =>
			approveBtn(c, id).getAttribute('aria-disabled') === 'true';
		const confirmApproveOf = (c: Element, id: string) => {
			approveBtn(c, id).click();
			flushSync();
			(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
			flushSync();
		};
		const setup = (items: ReturnType<typeof makeItem>[]) =>
			render(Page, { data: { ...base, queue: { items, total: items.length } } as never });
		// DB가 만들 수 있는 조합: 포지션 연결 요청 + 같은 종목의 position 없는 open_holding
		const linked = (over: Parameters<typeof makeItem>[0] = {}) =>
			makeItem({
				id: 'a',
				display_id: 'P-0801',
				position_id: 'pos-1',
				instrument_id: 'inst-1',
				...over
			});
		const loose = (over: Parameters<typeof makeItem>[0] = {}) =>
			makeItem({
				id: 'b',
				display_id: 'P-0802',
				change_type: 'open_holding',
				position_id: null,
				instrument_id: 'inst-1',
				// 새 보유를 만드는 요청은 통화가 있어야 반영된다(RPC·재검증 M01)
				proposed_values: { qty: 13, avg_price: 1234, currency: 'KRW' },
				...over
			});

		it('포지션 연결 요청을 반영하면 같은 종목의 position 없는 open_holding이 잠기고, 보내지도 열리지도 않는다', async () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose()]);
			expect(locked(container, 'P-0802')).toBe(false);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(true);
			await vi.advanceTimersByTimeAsync(500);
			const sheetBefore = document.querySelector('[data-action="approve-confirm"]');
			approveBtn(container, 'P-0802').click();
			flushSync();
			expect(document.querySelector('[data-action="approve-confirm"]')).toBe(sheetBefore);
			await vi.advanceTimersByTimeAsync(4700);
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect((fetchSpy.mock.calls[0][1] as RequestInit).body).toSatisfy(
				(b: FormData) => b.get('id') === 'a'
			);
			expect(toast.items.some((t) => t.tone === 'err')).toBe(false);
		});

		it('반대로 open_holding을 반영하면 같은 종목의 포지션 연결 카드가 잠긴다', () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose()]);
			confirmApproveOf(container, 'P-0802');
			expect(locked(container, 'P-0801')).toBe(true);
		});

		it('첫 요청을 되돌리면 형제 잠금이 풀리고 아무것도 보내지 않는다', async () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose()]);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(true);
			toast.items.findLast((t) => t.action?.label === '되돌리기')!.action!.onclick();
			flushSync();
			expect(locked(container, 'P-0802')).toBe(false);
			await vi.advanceTimersByTimeAsync(6000);
			expect(fetchSpy).not.toHaveBeenCalled();
		});

		it('다른 종목은 유예 중에도 따로 반영할 수 있다', async () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose({ instrument_id: 'inst-2' })]);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(false);
			confirmApproveOf(container, 'P-0802');
			await vi.advanceTimersByTimeAsync(5100);
			expect(fetchSpy).toHaveBeenCalledTimes(2);
		});

		it('instrument_id가 없으면 종목 기준으로 잠그지 않는다', () => {
			vi.useFakeTimers();
			const { container } = setup([
				linked({ instrument_id: null }),
				loose({ instrument_id: null })
			]);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(false);
		});

		it('원칙 요청은 서로, 그리고 포지션 요청과도 묶어 잠그지 않는다', () => {
			vi.useFakeTimers();
			const { container } = setup([
				principleItem({ id: 'r1', display_id: 'R-0071' }),
				principleItem({ id: 'r2', display_id: 'R-0072' }),
				linked()
			]);
			confirmApproveOf(container, 'R-0071');
			expect(locked(container, 'R-0072')).toBe(false);
			expect(locked(container, 'P-0801')).toBe(false);
		});

		it('과잠금 없음: 보유 position의 set_qty_avg 유예 중에도 같은 종목 planned position의 open_holding은 열려 있다', () => {
			vi.useFakeTimers();
			const { container } = setup([
				linked(),
				makeItem({
					id: 'c',
					display_id: 'P-0803',
					change_type: 'open_holding',
					position_id: 'pos-2',
					instrument_id: 'inst-1'
				})
			]);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0803')).toBe(false);
		});

		it('과잠금 없음: 종목이 다른 position 없는 open_holding 둘은 서로 잠그지 않는다', async () => {
			vi.useFakeTimers();
			const { container } = setup([
				loose({ id: 'b1', display_id: 'P-0811', instrument_id: 'inst-1' }),
				loose({ id: 'b2', display_id: 'P-0812', instrument_id: 'inst-2' })
			]);
			confirmApproveOf(container, 'P-0811');
			expect(locked(container, 'P-0812')).toBe(false);
			confirmApproveOf(container, 'P-0812');
			await vi.advanceTimersByTimeAsync(5100);
			expect(fetchSpy).toHaveBeenCalledTimes(2);
			expect(toast.items.some((t) => t.message.startsWith('같은 종목의 다른 요청'))).toBe(false);
		});

		it('같은 position_id는 방어적으로 계속 잠근다', () => {
			vi.useFakeTimers();
			const { container } = setup([
				linked(),
				makeItem({ id: 'b', display_id: 'P-0802', position_id: 'pos-1', instrument_id: null })
			]);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(true);
		});

		// F2: 거절 확인도 반영과 같은 형제 가드(이미 열린 거절 시트를 형제 유예 중에 확인한 경우).
		it('형제가 유예 중일 때 이미 열린 거절 시트를 확인하면 보내지 않고 시트 안에 같은 안내를 보인다', async () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose()]);
			(cardOf(container, 'P-0802').querySelector('[data-action="reject"]') as HTMLElement).click();
			flushSync();
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(true);
			(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
			flushSync();
			// v1.7.1: 시트가 열려 있으니 안내는 토스트가 아니라 시트 안 callout(role=status)이다.
			const lock = document.querySelector('[data-testid="reject-lock-callout"]');
			expect(lock?.getAttribute('role')).toBe('status');
			expect(lock?.classList.contains('mw-callout')).toBe(true);
			expect(lock?.textContent?.trim()).toBe(
				'같은 종목의 다른 요청을 처리하는 중이에요 · 끝난 뒤 다시 확인해 주세요'
			);
			expect(
				lock?.closest('.sheet')?.querySelector('[data-action="reject-confirm"]')
			).not.toBeNull();
			expect(toast.items.some((t) => t.message.startsWith('같은 종목의 다른 요청'))).toBe(false);
			await vi.advanceTimersByTimeAsync(6000);
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect((fetchSpy.mock.calls[0] as [string])[0]).toBe('?/approve');
		});

		// F2 후속 Info-1: 가드에 막히면 시트를 열어 둔 채 사유를 유지하고, 잠금이 풀린 뒤 같은 사유로 보낸다.
		it('형제 가드가 거절을 막으면 시트와 입력한 사유가 남고, 잠금이 풀린 뒤 다시 누르면 그 사유로 보낸다', async () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose()]);
			(cardOf(container, 'P-0802').querySelector('[data-action="reject"]') as HTMLElement).click();
			flushSync();
			const input = document.querySelector('#reject-note') as HTMLInputElement;
			input.value = '  시세 확인 뒤 다시  ';
			input.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(true);
			(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
			flushSync();
			// v1.7.1: 시트가 열려 있으니 안내는 토스트가 아니라 시트 안 callout(role=status)이다.
			const lock = document.querySelector('[data-testid="reject-lock-callout"]');
			expect(lock?.getAttribute('role')).toBe('status');
			expect(lock?.classList.contains('mw-callout')).toBe(true);
			expect(lock?.textContent?.trim()).toBe(
				'같은 종목의 다른 요청을 처리하는 중이에요 · 끝난 뒤 다시 확인해 주세요'
			);
			expect(
				lock?.closest('.sheet')?.querySelector('[data-action="reject-confirm"]')
			).not.toBeNull();
			expect(toast.items.some((t) => t.message.startsWith('같은 종목의 다른 요청'))).toBe(false);
			// 시트가 열려 있고 사유가 그대로다.
			expect(document.querySelector('[data-action="reject-confirm"]')).not.toBeNull();
			expect((document.querySelector('#reject-note') as HTMLInputElement | null)?.value).toBe(
				'  시세 확인 뒤 다시  '
			);
			expect(fetchSpy).not.toHaveBeenCalled();
			// 반영이 전송되고 재조회가 끝나 잠금이 풀린다.
			await vi.advanceTimersByTimeAsync(6000);
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			await vi.waitFor(() => {
				flushSync();
				expect(locked(container, 'P-0802')).toBe(false);
			});
			// 잠금이 풀리면 낡은 안내는 사라진다.
			expect(document.querySelector('[data-testid="reject-lock-callout"]')).toBeNull();
			expect((document.querySelector('#reject-note') as HTMLInputElement | null)?.value).toBe(
				'  시세 확인 뒤 다시  '
			);
			(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
			await vi.advanceTimersByTimeAsync(0);
			const calls = (fetchSpy.mock.calls as [string, RequestInit][]).map(([u, i]) => [
				u,
				Object.fromEntries((i.body as FormData).entries())
			]);
			expect(calls[1]).toEqual(['?/reject', { id: 'b', note: '시세 확인 뒤 다시' }]);
			expect(fetchSpy).toHaveBeenCalledTimes(2);
			// 전송한 뒤에는 시트가 닫히고 사유가 비워진다.
			flushSync();
			expect(document.querySelector('#reject-note')).toBeNull();
		});

		// F2 후속 Nit-1: 거절·보류 뒤 재조회 실패도 처리 안 된 거부 없이 버튼이 다시 눌린다.
		it('거절 뒤 재조회가 실패해도 처리 안 된 거부가 없고 버튼이 다시 눌리며 거절 토스트가 남는다', async () => {
			vi.mocked(invalidateAll).mockImplementationOnce(async () => {
				throw new Error('network');
			});
			const { container } = setup([loose({ instrument_id: 'inst-9' })]);
			(cardOf(container, 'P-0802').querySelector('[data-action="reject"]') as HTMLElement).click();
			flushSync();
			(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
			await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
			await vi.waitFor(() => {
				flushSync();
				expect(
					cardOf(container, 'P-0802')
						.querySelector('[data-action="reject"]')!
						.getAttribute('aria-disabled')
				).toBeNull();
			});
			expect(toast.items.some((t) => t.message === '요청을 거절했어요')).toBe(true);
			expect(toast.items.some((t) => t.tone === 'err')).toBe(false);
		});

		it('보류 뒤 재조회가 실패해도 처리 안 된 거부가 없고 버튼이 다시 눌리며 보류 토스트가 남는다', async () => {
			vi.mocked(invalidateAll).mockImplementationOnce(async () => {
				throw new Error('network');
			});
			const { container } = setup([loose({ instrument_id: 'inst-9' })]);
			(cardOf(container, 'P-0802').querySelector('[data-action="hold"]') as HTMLElement).click();
			await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
			await vi.waitFor(() => {
				flushSync();
				expect(
					cardOf(container, 'P-0802')
						.querySelector('[data-action="hold"]')!
						.getAttribute('aria-disabled')
				).toBeNull();
			});
			expect(toast.items.some((t) => t.message === '요청을 보류했어요')).toBe(true);
			expect(toast.items.some((t) => t.tone === 'err')).toBe(false);
		});

		it('형제가 없으면 거절은 그대로 바로 전송된다', async () => {
			vi.useFakeTimers();
			const { container } = setup([linked(), loose({ instrument_id: 'inst-2' })]);
			confirmApproveOf(container, 'P-0801');
			(cardOf(container, 'P-0802').querySelector('[data-action="reject"]') as HTMLElement).click();
			flushSync();
			(document.querySelector('[data-action="reject-confirm"]') as HTMLElement).click();
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect((fetchSpy.mock.calls[0] as [string])[0]).toBe('?/reject');
		});

		// F1 후속 Nit-2: 반영 경로의 재조회(invalidateAll)와 잠금 해제 순서.
		it('반영 전송 뒤 재조회가 실패해도 카드가 돌아오고 형제 잠금이 풀리며, 처리 안 된 거부가 없다', async () => {
			vi.useFakeTimers();
			vi.mocked(invalidateAll).mockImplementationOnce(async () => {
				throw new Error('network');
			});
			const { container } = setup([linked(), loose()]);
			confirmApproveOf(container, 'P-0801');
			expect(locked(container, 'P-0802')).toBe(true);
			await vi.advanceTimersByTimeAsync(5100);
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			await vi.waitFor(() => {
				flushSync();
				expect(locked(container, 'P-0802')).toBe(false);
				expect(cardOf(container, 'P-0801')).toBeTruthy();
			});
		});

		it('반영 재조회가 끝나기 전에는 형제 잠금이 유지되고, 끝나면 풀린다', async () => {
			vi.useFakeTimers();
			let done: () => void = () => {};
			vi.mocked(invalidateAll).mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						done = resolve;
					})
			);
			const { container } = setup([linked(), loose()]);
			confirmApproveOf(container, 'P-0801');
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
			flushSync();
			expect(locked(container, 'P-0802')).toBe(true);
			done();
			await vi.waitFor(() => {
				flushSync();
				expect(locked(container, 'P-0802')).toBe(false);
			});
		});

		it('기록 수정 재조회가 실패한 뒤에도 같은 행을 다시 수정해 한 번 더 보낼 수 있다', async () => {
			vi.useFakeTimers();
			vi.mocked(invalidateAll).mockImplementationOnce(async () => {
				throw new Error('network');
			});
			const { container } = render(Page, { data: correctionData as never });
			await submitCorrection(container, '8', '증권사 앱 확인');
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => {
				flushSync();
				expect(correctBtn(container).getAttribute('aria-disabled')).toBeNull();
			});
			await submitCorrection(container, '9', '증권사 앱 확인');
			await vi.advanceTimersByTimeAsync(5100);
			await vi.waitFor(() => expect(correctCalls()).toHaveLength(2));
			expect(correctBody(1).get('qty')).toBe('9');
		});

		// F1 후속 Nit-3: 화면 이동·닫기·unmount 때 대기 전송을 버리고 되돌리기 토스트도 내린다.
		describe('유예 중 화면 이동(beforeNavigate)', () => {
			const undoCount = () => toast.items.filter((t) => t.action?.label === '되돌리기').length;
			const nav = (from: string, to: string | null) =>
				navCbs[navCbs.length - 1]({
					from: { url: new URL(`http://localhost${from}`) },
					to: to === null ? null : { url: new URL(`http://localhost${to}`) }
				});
			const dualData = () =>
				({ ...correctionData, queue: { items: [linked()], total: 1 } }) as never;
			// 반영(P-0801)과 기록 수정(pos-9)을 동시에 유예 상태로 둔다.
			const startBoth = async (c: Element) => {
				confirmApproveOf(c, 'P-0801');
				await submitCorrection(c, '8', '증권사 앱 확인');
			};

			it('다른 화면으로 이동하면 되돌리기 토스트 2개가 사라지고 아무것도 보내지 않으며 잠금도 풀린다', async () => {
				vi.useFakeTimers();
				const { container } = render(Page, { data: dualData() });
				await startBoth(container);
				expect(undoCount()).toBe(2);
				nav('/portfolio', '/journal');
				flushSync();
				expect(undoCount()).toBe(0);
				await vi.advanceTimersByTimeAsync(6000);
				expect(fetchSpy).not.toHaveBeenCalled();
				expect(correctBtn(container).getAttribute('aria-disabled')).toBeNull();
			});

			it('탭을 닫는 이동(to=null)도 같은 방식으로 버린다', async () => {
				vi.useFakeTimers();
				const { container } = render(Page, { data: dualData() });
				await startBoth(container);
				nav('/portfolio', null);
				flushSync();
				expect(undoCount()).toBe(0);
				await vi.advanceTimersByTimeAsync(6000);
				expect(fetchSpy).not.toHaveBeenCalled();
			});

			it('같은 화면 안 #이동은 그대로 두고 5초 뒤 각각 한 번만 보낸다', async () => {
				vi.useFakeTimers();
				const { container } = render(Page, { data: dualData() });
				await startBoth(container);
				nav('/portfolio', '/portfolio#queue');
				flushSync();
				expect(undoCount()).toBe(2);
				await vi.advanceTimersByTimeAsync(11100);
				expect(fetchSpy).toHaveBeenCalledTimes(2);
				// 이미 전송이 시작된 뒤의 pagehide는 추가 전송을 만들지 않는다.
				window.dispatchEvent(new Event('pagehide'));
				await vi.advanceTimersByTimeAsync(6000);
				expect(fetchSpy).toHaveBeenCalledTimes(2);
			});

			it('화면이 사라지면(unmount) 토스트를 내리고 보내지 않으며, 그 뒤 pagehide도 무해하다', async () => {
				vi.useFakeTimers();
				const r = render(Page, { data: dualData() });
				await startBoth(r.container);
				r.unmount();
				expect(undoCount()).toBe(0);
				window.dispatchEvent(new Event('pagehide'));
				await vi.advanceTimersByTimeAsync(6000);
				expect(fetchSpy).not.toHaveBeenCalled();
			});

			it('되돌리기를 누른 뒤 pagehide가 와도 되돌렸다는 안내는 남고 전송은 없다', async () => {
				vi.useFakeTimers();
				const { container } = render(Page, { data: dualData() });
				confirmApproveOf(container, 'P-0801');
				toast.items.find((t) => t.action?.label === '되돌리기')!.action!.onclick();
				flushSync();
				window.dispatchEvent(new Event('pagehide'));
				flushSync();
				expect(toast.items.some((t) => t.message.startsWith('되돌렸어요'))).toBe(true);
				await vi.advanceTimersByTimeAsync(6000);
				expect(fetchSpy).not.toHaveBeenCalled();
			});
		});
	});

	it('Nit-B: 확인 시트가 열린 뒤 봇 값이 막히는 요청이 되면 확인을 눌러도 보내지 않는다', async () => {
		vi.useFakeTimers();
		const item = makeItem({
			id: 'nb',
			display_id: 'P-1301',
			proposed_values: { qty: 13, avg_price: 1234 }
		});
		const { container } = render(Page, {
			data: { ...base, queue: { items: [item], total: 1 } } as never
		});
		(cardOf(container, 'P-1301').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		expect(document.querySelector('[data-action="approve-confirm"]')).not.toBeNull();
		// 카드 가드를 우회해 시트를 연 뒤 proposedProblem 이 참이 되면 confirmApprove 가 막는다.
		// 이 가드를 빼면 5초 뒤 ?/approve 가 나간다.
		nitbBlock.on = true;
		flushSync();
		const btn = document.querySelector('[data-action="approve-confirm"]') as HTMLElement;
		btn.click();
		flushSync();
		await vi.advanceTimersByTimeAsync(6000);
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(toast.items.some((t) => t.action?.label === '되돌리기')).toBe(false);
	});

	it('Nit-2: proposedProblem이면 확인 버튼이 aria-disabled이다', async () => {
		const item = makeItem({
			id: 'n2',
			display_id: 'P-1302',
			proposed_values: { qty: 13, avg_price: 1234 }
		});
		const { container } = render(Page, {
			data: { ...base, queue: { items: [item], total: 1 } } as never
		});
		// 카드의 problem $derived는 첫 렌더에서 이미 false로 계산됨.
		// 모킹을 켠 뒤 flush 없이 반영을 누르면 카드 가드는 그대로 통과하고,
		// 시트가 처음 그려질 때 proposedProblem 이 참이라 aria-disabled 가 붙는다.
		// (시트를 연 뒤에 모킹을 켜면, approveTarget 이 바뀌지 않아 속성이 다시 계산되지 않음.)
		nitbBlock.on = true;
		(cardOf(container, 'P-1302').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		const btn = document.querySelector('[data-action="approve-confirm"]') as HTMLElement;
		expect(btn).not.toBeNull();
		expect(btn.getAttribute('aria-disabled')).toBe('true');
	});

	it('원칙 반영 409는 확인 필요로 옮기고 중립 토스트(시트 없음)', async () => {
		vi.useFakeTimers();
		fetchSpy.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						type: 'failure',
						status: 409,
						data: { ok: false, code: 'CONFLICT', status: 'conflict', message: 'x' }
					})
				)
		);
		const { container } = render(Page, {
			data: {
				...base,
				queue: { items: [principleItem({ id: 'rc', display_id: 'R-0061' })], total: 1 }
			} as never
		});
		(cardOf(container, 'R-0061').querySelector('[data-action="approve"]') as HTMLElement).click();
		flushSync();
		(document.querySelector('[data-action="approve-confirm"]') as HTMLElement).click();
		flushSync();
		await vi.advanceTimersByTimeAsync(5100);
		expect((fetchSpy.mock.calls[0] as [string])[0]).toBe('?/approvePrinciple');
		await vi.waitFor(() =>
			expect(
				toast.items.some((t) => t.message === '반영 안 됨(보유가 달라짐) · ‘확인 필요’로 옮겼어요')
			).toBe(true)
		);
		expect(document.querySelector('[data-testid="override-edit"]')).toBeNull();
	});
});

describe('B5 성과 카드(실현손익·코스피 비교)', () => {
	// §30 P1-1: 보유 0건이면 성과 열기 버튼 대신 한 줄 빈 상태 → 토글 동작은 보유가 있는 데이터로 확인
	const withPerfRows = {
		...base,
		portfolio: { ...base.portfolio, rows: [makeRow({ id: 'pf1', name: '보유종목', qty: 3 })] }
	};
	const perfCalls = () =>
		fetchSpy.mock.calls.filter((c) =>
			String((c as [string])[0]).startsWith('/portfolio/performance')
		);

	it('처음엔 접혀 있고 아무것도 읽지 않는다. 열면 실현손익을 읽고, 접어도 다시 읽지 않는다', async () => {
		fetchSpy.mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						ok: true,
						part: 'realized',
						realized: {
							counted: 0,
							missingAvg: 0,
							wins: 0,
							winRate: null,
							totalKrw: 0,
							usd: { pnl: 0, n: 0 },
							noFx: 0,
							months: [],
							stocks: []
						}
					})
				)
		);
		const { container } = render(Page, { data: withPerfRows as never });
		const toggle = container.querySelector('[data-testid="perf-toggle"]') as HTMLButtonElement;
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		expect(container.querySelector('#perf-body .perf-inner')?.hasAttribute('inert')).toBe(true);
		expect(perfCalls()).toHaveLength(0);
		toggle.click();
		flushSync();
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		await vi.waitFor(() =>
			expect(container.querySelector('[data-testid="realized-empty"]')?.textContent).toContain(
				'매도 일지가 쌓이면 보여요'
			)
		);
		expect(perfCalls()).toHaveLength(1);
		expect(String((perfCalls()[0] as [string])[0])).toBe('/portfolio/performance?part=realized');
		toggle.click();
		flushSync();
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		toggle.click();
		flushSync();
		await new Promise((r) => setTimeout(r, 30));
		expect(perfCalls()).toHaveLength(1);
	});
});

describe('§30 P1-1 보유 0건 성과 카드', () => {
	it('기록이 없으면 비교 열기 버튼 대신 한 줄 빈 상태', () => {
		const { container } = render(Page, { data: base as never });
		expect(container.querySelector('[data-testid="perf-toggle"]')).toBeNull();
		expect(container.querySelector('[data-testid="perf-empty"]')?.textContent).toContain(
			'아직 성과를 낼 기록이 없어요'
		);
	});
});
