/** B7 복기·원칙 체크 화면(client). fetch는 가짜(운영 DB·네트워크 없음). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import JournalReview from './JournalReview.svelte';

const ID = '11111111-1111-4111-8111-111111111111';
const res = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const review = (o: Record<string, unknown> = {}) => ({
	id: ID,
	review_md: null,
	reviewed_at: null,
	principle_checks: {},
	by_bot: false,
	...o
});
const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';
const wait = (f: () => void) => vi.waitFor(f, { timeout: 3000 });
const row = (c: string) => document.querySelector(`li[data-clause="${c}"]`) as HTMLElement;
const btn = (c: string, label: string) =>
	[...row(c).querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;

afterEach(() => vi.restoreAllMocks());

describe('B7 JournalReview', () => {
	it('봇 초안은 "봇 초안 · 확인 전", 조항 7개 · 지킴/어김/해당 없음 토글(aria-pressed)', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			res({
				ok: true,
				review: review({
					review_md: '손절선 근처에서 버팀',
					principle_checks: { 'TR-12-STOP-LINE': 'kept' },
					by_bot: true
				})
			})
		);
		const r = render(JournalReview, { id: ID });
		await wait(() => expect(document.querySelector('[data-testid="review-state"]')).not.toBeNull());
		expect(text()).toContain('봇 초안 · 확인 전');
		expect(document.querySelectorAll('li[data-clause]')).toHaveLength(7);
		expect(btn('TR-12-STOP-LINE', '지킴').getAttribute('aria-pressed')).toBe('true');
		expect(btn('TR-12-STOP-LINE', '어김').getAttribute('aria-pressed')).toBe('false');
		expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
			'손절선 근처에서 버팀'
		);
		r.unmount();
	});

	it('사용자는 어김을 고르고(다시 누르면 지움) 저장하면 확정 — POST 본문은 복기·체크만', async () => {
		const f = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(res({ ok: true, review: review() }))
			.mockImplementationOnce(async (_u, init) => {
				const b = JSON.parse(String(init?.body));
				return res({
					ok: true,
					review: review({
						review_md: String(b.review_md).trim(),
						principle_checks: b.principle_checks,
						reviewed_at: '2026-12-10T03:00:00Z'
					})
				});
			});
		const r = render(JournalReview, { id: ID });
		await wait(() => expect(text()).toContain('아직 복기가 없어요'));
		await userEvent.click(btn('TR-09-NO-MERGE', '지킴'));
		await userEvent.click(btn('TR-09-NO-MERGE', '지킴'));
		expect(btn('TR-09-NO-MERGE', '지킴').getAttribute('aria-pressed')).toBe('false');
		await userEvent.click(btn('TR-12-STOP-LINE', '어김'));
		await userEvent.fill(document.querySelector('textarea')!, ' 손절을 미뤘다 ');
		await userEvent.click(document.querySelector('[data-testid="review-save"]')!);
		await wait(() => expect(text()).toContain('복기를 저장했어요.'));
		const [url, init] = f.mock.calls[1];
		expect(String(url)).toBe(`/journal/${ID}/review`);
		expect(init?.method).toBe('POST');
		expect(JSON.parse(String(init?.body))).toEqual({
			review_md: ' 손절을 미뤘다 ',
			principle_checks: { 'TR-12-STOP-LINE': 'broken' }
		});
		expect(text()).toContain('확정 · 2026.12.10');
		// 바뀐 것이 없으면 저장 버튼은 꺼진다
		expect(
			(document.querySelector('[data-testid="review-save"]') as HTMLButtonElement).disabled
		).toBe(true);
		r.unmount();
	});

	it('마이그레이션 전이면 "준비 중", 실패면 다시 시도', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(res({ ok: false, reason: 'not_ready' }));
		const a = render(JournalReview, { id: ID });
		await wait(() =>
			expect(document.querySelector('[data-testid="review-not-ready"]')).not.toBeNull()
		);
		a.unmount();
		vi.restoreAllMocks();
		const f = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(res({ ok: false, reason: 'error' }, 503))
			.mockResolvedValueOnce(res({ ok: true, review: review() }));
		const b = render(JournalReview, { id: ID });
		await wait(() => expect(text()).toContain('복기를 불러오지 못했어요'));
		await userEvent.click(
			[...document.querySelectorAll('button')].find((x) => x.textContent === '다시 시도')!
		);
		await wait(() => expect(text()).toContain('아직 복기가 없어요'));
		expect(f).toHaveBeenCalledTimes(2);
		b.unmount();
	});

	it('저장 실패(준비 중·검사 실패)는 안내만, 입력은 그대로', async () => {
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(res({ ok: true, review: review() }))
			.mockResolvedValueOnce(res({ ok: false, reason: 'not_ready' }, 503));
		const r = render(JournalReview, { id: ID });
		await wait(() => expect(text()).toContain('아직 복기가 없어요'));
		await userEvent.fill(document.querySelector('textarea')!, '메모');
		await userEvent.click(document.querySelector('[data-testid="review-save"]')!);
		await wait(() => expect(text()).toContain('준비 중이에요'));
		expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe('메모');
		r.unmount();
	});
});
