/**
 * FE-09 설정 화면(client). 키 값은 명백한 더미 문자열.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';

type SubmitInput = { formData: FormData; cancel?: () => void };
const { submitFns } = vi.hoisted(() => ({
	submitFns: new Map<HTMLFormElement, (input: SubmitInput) => unknown>()
}));
vi.mock('$app/forms', () => ({
	enhance: (node: HTMLFormElement, submit?: (input: SubmitInput) => unknown) => {
		if (submit) submitFns.set(node, submit);
		return { destroy() {} };
	}
}));

import Page from './+page.svelte';

const BOT = {
	id: '11111111-1111-4111-8111-111111111111',
	owner_id: 'u1',
	name: '더미봇',
	profile: 'finance-manager',
	description: null,
	key_prefix: 'dummyprfx1',
	scopes: ['read'],
	rate_limit_per_min: 60,
	expires_at: null,
	revoked_at: null,
	revoked_reason: null,
	last_used_at: '2026-11-20T03:00:00Z',
	created_at: '2026-11-01T00:00:00Z',
	updated_at: '2026-11-01T00:00:00Z'
};
const PROFILE_SCOPES = {
	'finance-manager': ['read', 'positions:propose', 'principles:propose', 'journal:write'],
	'equity-analyst': ['read', 'valuations:write'],
	importer: ['import:all'],
	custom: ['read']
};

function makeData(over: Record<string, unknown> = {}) {
	return {
		title: '설정',
		ruleIdCounts: {},
		botClients: [BOT],
		profileScopes: PROFILE_SCOPES,
		error: null,
		...over
	} as never;
}
const text = (el: Element | null | undefined) => el?.textContent ?? '';
const btn = (label: string) =>
	[...document.querySelectorAll('button')].find((b) => text(b).trim() === label) as
		| HTMLButtonElement
		| undefined;

beforeEach(() => {
	document.body.style.overflow = '';
	localStorage.clear();
	sessionStorage.clear();
});

describe('FE-09 설정 화면', () => {
	it('화면 모드 3단 선택이 있고 마지막 사용 시각을 보여 준다', () => {
		const { container } = render(Page, { data: makeData() });
		const seg = container.querySelector('[data-testid="theme-setting"]')!;
		expect([...seg.querySelectorAll('button')].map((b) => text(b))).toEqual([
			'기기 설정 따름',
			'라이트',
			'다크'
		]);
		expect(text(container.querySelector('[data-testid="last-used"]'))).toMatch(
			/마지막 사용 11\/20 12:00 KST/
		);
	});

	it('B4 폰 알림 칸: 지연 로드되고, 서버 준비 전이면 준비 중', async () => {
		const { container } = render(Page, {
			data: makeData({ push: { ready: false, publicKey: null, reason: 'no_table' } })
		});
		await vi.waitFor(() =>
			expect(text(container.querySelector('[data-testid="push-not-ready"]'))).toContain('준비 중')
		);
	});

	it('테마 선택은 공통 themeState/localStorage 로직을 쓴다', () => {
		const { container } = render(Page, { data: makeData() });
		const seg = container.querySelector('[data-testid="theme-setting"]')!;
		(
			[...seg.querySelectorAll('button')].find((b) => text(b) === '다크') as HTMLButtonElement
		).click();
		flushSync();
		expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
		expect(localStorage.getItem('mowa-theme')).toBe('dark');
		(
			[...seg.querySelectorAll('button')].find(
				(b) => text(b) === '기기 설정 따름'
			) as HTMLButtonElement
		).click();
		flushSync();
		expect(document.documentElement.getAttribute('data-theme')).toBeNull();
	});

	it('importer 프로필은 만료 필수, 제안 권한은 선택지에서 빠진다', () => {
		const { container } = render(Page, { data: makeData() });
		const sel = container.querySelector('[data-testid="issue-profile"]') as HTMLSelectElement;
		const expiry = container.querySelector('[data-testid="issue-expiry"]') as HTMLInputElement;
		const scopes = () =>
			[
				...container.querySelectorAll<HTMLInputElement>(
					'[data-testid="issue-scopes"] input[type="checkbox"]'
				)
			].map((c) => c.value);
		expect(expiry.required).toBe(false);
		expect(scopes()).toContain('positions:propose');
		expect(scopes()).toContain('principles:propose');

		sel.value = 'importer';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(expiry.required).toBe(true);

		sel.value = 'equity-analyst';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(scopes()).toEqual(['read', 'valuations:write']);
		expect(text(container.querySelector('[data-testid="propose-note"]'))).toContain(
			'재무 관리 봇에서만'
		);
		const hidden = container.querySelector('input[name="scopes"]') as HTMLInputElement;
		expect(JSON.parse(hidden.value)).toEqual(['read', 'valuations:write']);
	});

	it('market:feed는 기본으로 꺼져 있고, 직접 켜야 요청에 ["market:feed"]만 실린다', () => {
		const { container } = render(Page, { data: makeData() });
		const hidden = container.querySelector('input[name="scopes"]') as HTMLInputElement;
		const optin = () =>
			container.querySelector<HTMLInputElement>(
				'[data-testid="issue-optin-scopes"] input[value="market:feed"]'
			)!;
		flushSync();
		// 기본: 체크 안 됨, 기본 권한 어디에도 없음, 전송값에도 없음
		expect(optin().checked).toBe(false);
		expect(text(optin().closest('label'))).toContain('market:feed');
		expect(JSON.parse(hidden.value)).not.toContain('market:feed');
		const defaultChecks = [
			...container.querySelectorAll<HTMLInputElement>(
				'[data-testid="issue-scopes"] input[type="checkbox"]'
			)
		];
		expect(defaultChecks.map((c) => c.value)).not.toContain('market:feed');
		// 기본 권한이 켜진 채로 market:feed를 켜면 단독이 된다(나머지는 꺼짐)
		const defaultsBefore = JSON.parse(hidden.value) as string[];
		expect(defaultsBefore.length).toBeGreaterThan(1);
		optin().click();
		flushSync();
		expect(optin().checked).toBe(true);
		expect(JSON.parse(hidden.value)).toEqual(['market:feed']);
		expect(defaultChecks.every((c) => !c.checked)).toBe(true);
		// 다른 권한을 켜면 market:feed가 꺼진다 — 같이 보내지 않는다
		defaultChecks[0]!.click();
		flushSync();
		expect(optin().checked).toBe(false);
		expect(JSON.parse(hidden.value)).toEqual([defaultChecks[0]!.value]);
		// 다시 켜면 단독
		optin().click();
		flushSync();
		expect(JSON.parse(hidden.value)).toEqual(['market:feed']);
		// 접근성: 도움말이 체크박스에 연결되어 있다
		expect(optin().getAttribute('aria-describedby')).toBe('optin-note');
		expect(container.querySelector('#optin-note')).toBeTruthy();
		// 프로필을 바꾸면 선택지가 사라지고 값도 되돌아간다
		const sel = container.querySelector('[data-testid="issue-profile"]') as HTMLSelectElement;
		sel.value = 'equity-analyst';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		expect(container.querySelector('[data-testid="issue-optin-scopes"]')).toBeNull();
		expect(JSON.parse(hidden.value)).not.toContain('market:feed');
	});

	it('발급 성공 응답에서만 키 원문을 한 번 보여 주고, 폼이 없으면 어디에도 없다', () => {
		const KEY = 'mowa_dummydummy_DUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY1';
		const issued = render(Page, {
			data: makeData(),
			form: { ok: true, apiKey: KEY, botClient: BOT } as never
		});
		expect(text(issued.container.querySelector('[data-testid="issued-api-key"]'))).toContain(KEY);
		expect(btn('복사')).toBeTruthy();
		// L-2: 원문은 화면 전체 마크업에서 정확히 한 번(표시 영역)만. data-*·value 등 속성 사본도 잡는다.
		expect(document.body.innerHTML.split(KEY).length - 1).toBe(1);
		expect(document.documentElement.outerHTML.split(KEY).length - 1).toBe(1);
		issued.unmount();

		// 새로고침 = form 없이 다시 렌더
		const { container } = render(Page, { data: makeData() });
		expect(container.querySelector('[data-testid="issued-api-key"]')).toBeNull();
		expect(document.body.innerHTML).not.toContain(KEY);
		expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
		expect(JSON.stringify({ ...sessionStorage })).not.toContain(KEY);
		expect(document.cookie).not.toContain(KEY);
	});

	it('위젯 키는 위젯 카드에만 있고 봇 키 목록에는 없다(KWGT, t516u)', () => {
		const W = {
			...BOT,
			id: '33333333-3333-4333-8333-333333333333',
			name: 'kwgt-widget-20261208-184210',
			profile: 'custom',
			key_prefix: 'widgetpfx1',
			scopes: ['widget:summary'],
			rate_limit_per_min: 30,
			last_used_at: null
		};
		const { container } = render(Page, { data: makeData({ botClients: [BOT, W] }) });
		const bots = container.querySelector('[data-testid="bot-clients-list"]')!;
		expect(text(bots)).toContain('더미봇');
		expect(text(bots)).not.toContain('kwgt-widget');
		const widgets = container.querySelector('[data-testid="widget-keys-list"]')!;
		expect(text(widgets)).toContain('kwgt-widget-20261208-184210');
		expect(text(widgets)).toContain('마지막 사용 없음');
		expect(container.querySelector('[data-testid="widget-issue-form"]')).not.toBeNull();
		expect(btn('주소 폐기')).toBeTruthy();
	});

	it('위젯 주소 폐기는 삭제 동작(?/deleteWidget)으로, 일반 봇 키는 ?/revoke로 보낸다(t519u)', () => {
		const W = {
			...BOT,
			id: '33333333-3333-4333-8333-333333333333',
			name: 'kwgt-widget-20261208-185419',
			profile: 'custom',
			key_prefix: 'widgetpfx1',
			scopes: ['widget:summary'],
			last_used_at: null
		};
		render(Page, { data: makeData({ botClients: [BOT, W] }) });
		btn('주소 폐기')!.click();
		flushSync();
		expect(document.querySelector('#revoke-form')?.getAttribute('action')).toBe('?/deleteWidget');
		expect(text(document.querySelector('[data-testid="revoke-confirm"]'))).toContain(
			'완전히 지워져'
		);
		btn('취소')!.click();
		flushSync();
		btn('사용 중지')!.click();
		flushSync();
		expect(document.querySelector('#revoke-form')?.getAttribute('action')).toBe('?/revoke');
	});

	it('위젯 주소는 발급 응답에서만 한 번 보이고, 복사 버튼이 있고, 새로고침하면 없다', () => {
		const URL_ =
			'https://mo-wa.pages.dev/api/widget/summary?k=mowa_dummydummy_DUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY1';
		const issued = render(Page, {
			data: makeData(),
			form: { ok: true, widgetUrl: URL_, botClient: BOT } as never
		});
		expect(text(issued.container.querySelector('[data-testid="issued-widget-url"]'))).toContain(
			URL_
		);
		expect(btn('주소 복사')).toBeTruthy();
		expect(btn('수식 복사')).toBeTruthy();
		expect(document.body.innerHTML.split(URL_).length - 1).toBe(1);
		// 일반 봇 키 1회 표시 영역과 섞이지 않는다
		expect(issued.container.querySelector('[data-testid="issued-api-key"]')).toBeNull();
		issued.unmount();
		const { container } = render(Page, { data: makeData() });
		expect(container.querySelector('[data-testid="issued-widget-url"]')).toBeNull();
		expect(document.body.innerHTML).not.toContain('mowa_dummydummy_');
	});

	it('위젯 주소 복사: 전체 주소(금액 숨김이면 &amt=0)·수식을 복사하고 복사됨을 알린다(t521u)', async () => {
		const URL_ =
			'https://mo-wa.pages.dev/api/widget/summary?k=mowa_dummydummy_DUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY1';
		const writes: string[] = [];
		const spy = vi
			.spyOn(navigator.clipboard, 'writeText')
			.mockImplementation(async (t: string) => void writes.push(t));
		const { container } = render(Page, {
			data: makeData(),
			form: { ok: true, widgetUrl: URL_, botClient: BOT } as never
		});
		btn('주소 복사')!.click();
		await vi.waitFor(() => expect(writes).toEqual([URL_]));
		await vi.waitFor(() => expect(btn('복사됨')).toBeTruthy());
		expect(text(container.querySelector('[data-testid="copy-live"]'))).toContain(
			'주소를 복사했어요'
		);
		const amt = container.querySelector('[data-testid="widget-hide-amt"]') as HTMLInputElement;
		amt.click();
		flushSync();
		expect(text(container.querySelector('[data-testid="issued-widget-url"] code'))).toBe(
			URL_ + '&amt=0'
		);
		btn('수식 복사')!.click();
		await vi.waitFor(() => expect(writes[1]).toBe(`$wg("${URL_}&amt=0", json, ".total_text")$`));
		spy.mockRestore();
	});

	it('위젯 목록: 이 기기에 저장된 주소가 있는 행만 복사 아이콘, 없으면 안내, 목록에 없는 항목은 지운다(t524u)', async () => {
		const W = (id: string, name: string, extra = {}) => ({
			...BOT,
			id,
			name,
			profile: 'custom',
			key_prefix: 'widgetpfx1',
			scopes: ['widget:summary'],
			...extra
		});
		const A = W('aaaaaaaa-0000-4000-8000-000000000001', 'kwgt-widget-a');
		const B = W('aaaaaaaa-0000-4000-8000-000000000002', 'kwgt-widget-b');
		const URL_A = 'https://mo-wa.pages.dev/api/widget/summary?k=mowa_dummydummy_AAAA';
		localStorage.setItem('mowa.widgetUrl.' + A.id, URL_A);
		localStorage.setItem('mowa.widgetUrl.gone-id', 'https://x/api/widget/summary?k=gone');
		const writes: string[] = [];
		const spy = vi
			.spyOn(navigator.clipboard, 'writeText')
			.mockImplementation(async (t: string) => void writes.push(t));
		const { container } = render(Page, { data: makeData({ botClients: [BOT, A, B] }) });
		flushSync();
		const rows = container.querySelectorAll('[data-testid="widget-keys-list"] li');
		expect(rows[0].querySelector('[data-testid="copy-row-url"]')).not.toBeNull();
		expect(rows[0].querySelector('[data-testid="row-no-url"]')).toBeNull();
		expect(rows[1].querySelector('[data-testid="copy-row-url"]')).toBeNull();
		expect(text(rows[1].querySelector('[data-testid="row-no-url"]'))).toContain(
			'이 기기에 저장된 주소 없음'
		);
		expect(localStorage.getItem('mowa.widgetUrl.gone-id')).toBeNull();
		// 주소는 마크업 어디에도 없다(클립보드로만)
		expect(document.body.innerHTML).not.toContain('mowa_dummydummy_AAAA');
		const icon = rows[0].querySelector('[data-testid="copy-row-url"]') as HTMLButtonElement;
		expect(icon.getAttribute('aria-label')).toBe('위젯 주소 복사');
		icon.click();
		await vi.waitFor(() => expect(writes).toEqual([URL_A]));
		await vi.waitFor(() => expect(icon.getAttribute('aria-label')).toBe('복사됨'));
		expect(text(container.querySelector('[data-testid="copy-live"]'))).toContain('복사했어요');
		spy.mockRestore();
	});

	it('위젯 주소를 만들면 이 기기에 주소를 저장하고, 폐기된 키의 주소는 지운다(t524u)', () => {
		const URL_ = 'https://mo-wa.pages.dev/api/widget/summary?k=mowa_dummydummy_NEW1';
		const NEW = { ...BOT, id: 'bbbbbbbb-0000-4000-8000-000000000001', scopes: ['widget:summary'] };
		const r = render(Page, {
			data: makeData({ botClients: [NEW] }),
			form: { ok: true, widgetUrl: URL_, botClient: NEW } as never
		});
		flushSync();
		expect(localStorage.getItem('mowa.widgetUrl.' + NEW.id)).toBe(URL_);
		r.unmount();
		render(Page, {
			data: makeData({ botClients: [{ ...NEW, revoked_at: '2026-12-09T00:00:00Z' }] })
		});
		flushSync();
		expect(localStorage.getItem('mowa.widgetUrl.' + NEW.id)).toBeNull();
	});

	it('사용 중지 버튼은 danger 외곽선이고, 확인 시트에서는 취소가 외곽선 기본 버튼 · 사용 중지는 danger 외곽선이다 (DS §7 설정 시안)', () => {
		render(Page, { data: makeData() });
		const listBtn = btn('사용 중지')!;
		expect(listBtn.className).toContain('preset-outlined-error-700-300');
		expect(listBtn.className).not.toContain('preset-filled');
		listBtn.click();
		flushSync();
		const confirm = document.querySelector('button[form="revoke-form"]') as HTMLButtonElement;
		expect(confirm.textContent?.trim()).toBe('사용 중지');
		expect(confirm.className).toContain('preset-outlined-error-700-300');
		expect(confirm.className).toContain('btn-primary-m');
		expect(confirm.className).not.toContain('btn-sm');
		expect(confirm.className).not.toContain('preset-filled');
		const cancel = [...document.querySelectorAll('[role="dialog"] button')].find(
			(b) => b.textContent?.trim() === '취소'
		) as HTMLElement;
		expect(cancel.className).toContain('preset-outlined-surface-500');
		expect(cancel.className).toContain('btn-primary-m');
		expect(cancel.className).not.toContain('btn-sm');
		expect(cancel.className).not.toContain('preset-filled');
		// 목록의 '사용 중지'는 행 보조 버튼이라 compact 유지
		expect(listBtn.className).toContain('btn-sm');
		expect(listBtn.className).not.toContain('btn-primary-m');
	});

	it('확인 시트 설명은 시안 문구(즉시 연결 불가·되돌릴 수 없음)이고, 중지된 키 행은 흐리게 · 버튼 없음 (DS §7 설정)', () => {
		const stopped = {
			...BOT,
			id: '22222222-2222-4222-8222-222222222222',
			name: '멈춘봇',
			revoked_at: '2026-11-25T00:00:00Z'
		};
		const { container } = render(Page, { data: makeData({ botClients: [BOT, stopped] }) });
		const rows = [...container.querySelectorAll('li.row')] as HTMLElement[];
		const live = rows.find((r) => r.dataset.botId === BOT.id)!;
		const dead = rows.find((r) => r.dataset.botId === stopped.id)!;
		expect(getComputedStyle(live).opacity).toBe('1');
		expect(getComputedStyle(dead).opacity).toBe('0.6');
		expect([...dead.querySelectorAll('button')].some((b) => text(b).trim() === '사용 중지')).toBe(
			false
		);
		expect(text(dead)).toContain('중지됨');
		btn('사용 중지')!.click();
		flushSync();
		const body = text(document.querySelector('[data-testid="revoke-confirm"]'));
		expect(body).toContain('사용을 중지하면 즉시 이 키로 연결할 수 없고 되돌릴 수 없어요.');
		expect(body).not.toContain('폐기');
	});

	it('사용 중지는 확인 시트를 거쳐야 제출된다(폼은 시트 안에만 있다)', () => {
		const { container } = render(Page, { data: makeData() });
		// N-1: 대상 키를 고르기 전에는 사용 중지 폼이 아예 없다(id를 상시 들고 있지 않음).
		expect(document.getElementById('revoke-form')).toBeNull();
		btn('사용 중지')!.click();
		flushSync();
		expect(text(document.body)).toContain('키 사용을 중지할까요?');
		expect(text(document.querySelector('[data-testid="revoke-confirm"]'))).toContain('더미봇');
		const form = document.getElementById('revoke-form') as HTMLFormElement;
		expect(form).toBeTruthy();
		expect(form.closest('[role="dialog"]')).toBeTruthy();
		expect(form.getAttribute('method')?.toUpperCase()).toBe('POST');
		expect(form.getAttribute('action')).toBe('?/revoke');
		expect((form.querySelector('input[name="id"]') as HTMLInputElement).value).toBe(BOT.id);
		expect((form.querySelector('input[name="reason"]') as HTMLInputElement).value).toBe(
			'user_revoke'
		);
		const submit = vi.fn((e: Event) => e.preventDefault());
		form.addEventListener('submit', submit);
		const confirm = [
			...document.querySelectorAll('button[form="revoke-form"]')
		][0] as HTMLButtonElement;
		confirm.click();
		expect(submit).toHaveBeenCalledTimes(1);

		// 취소하면 시트가 닫히고 폼도 사라진다
		btn('취소')!.click();
		flushSync();
		expect(document.getElementById('revoke-form')).toBeNull();
		expect(container).toBeTruthy();
	});

	it('오류는 한글로, 규칙 ID는 화면에 없다', () => {
		const { container } = render(Page, {
			data: makeData(),
			form: {
				ok: false,
				message: '[R-PERM-10] importer keys require an expiry date (expires_at)',
				ruleIds: ['R-PERM-10']
			} as never
		});
		const t = text(container.querySelector('[data-testid="bot-action-error"]'));
		expect(t).toContain('만료일');
		expect(text(container)).not.toMatch(/R-[A-Z]+-\d+/);
		expect(text(container)).not.toContain('expires_at');
	});

	it('만료 시각: 제출 FormData에 +09:00을 붙이고 화면 값은 그대로 둔다(native·enhance)', () => {
		const { container } = render(Page, { data: makeData() });
		const issueForm = container.querySelector('[data-testid="bot-issue-form"]') as HTMLFormElement;
		const expiryForm = container.querySelector(
			'[data-testid="set-expiry-form"]'
		) as HTMLFormElement;
		for (const form of [issueForm, expiryForm]) {
			const input = form.querySelector('input[name="expires_at"]') as HTMLInputElement;
			expect(input.type).toBe('datetime-local');

			// 빈 값은 그대로
			input.value = '';
			expect(new FormData(form).get('expires_at')).toBe('');

			input.value = '2026-11-30T10:00';
			// native 제출 경로: formdata 이벤트(new FormData(form)도 같은 이벤트를 낸다)
			const posted = new FormData(form);
			expect(posted.get('expires_at')).toBe('2026-11-30T10:00+09:00');
			expect(input.value).toBe('2026-11-30T10:00');

			// enhance 경로: 콜백이 받은 FormData도 +09:00(이미 붙었으면 다시 붙이지 않음)
			const submit = submitFns.get(form);
			expect(submit).toBeTypeOf('function');
			const raw = new FormData();
			raw.set('expires_at', '2026-11-30T10:00');
			submit!({ formData: raw });
			expect(raw.get('expires_at')).toBe('2026-11-30T10:00+09:00');
			submit!({ formData: posted });
			expect(posted.get('expires_at')).toBe('2026-11-30T10:00+09:00');
			expect(input.value).toBe('2026-11-30T10:00');
		}
	});

	it('만료 형식 오류는 한글로, 규칙 ID·필드명 비노출', () => {
		const { container } = render(Page, {
			data: makeData(),
			form: {
				ok: false,
				message: 'expires_at must be a valid ISO datetime',
				ruleIds: ['R-PERM-10']
			} as never
		});
		const t = text(container.querySelector('[data-testid="bot-action-error"]'));
		expect(t).toBe('만료 시각 형식이 올바르지 않아요.');
		expect(text(container)).not.toMatch(/R-[A-Z]+-\d+/);
		expect(text(container)).not.toContain('expires_at');
	});

	it('만료가 있는 비importer 키를 빈 값으로 저장하면 확인 시트를 거친다(Info-2)', () => {
		const withExpiry = { ...BOT, expires_at: '2026-12-01T01:00:00Z' };
		const { container } = render(Page, { data: makeData({ botClients: [withExpiry] }) });
		const rowForm = container.querySelector('[data-testid="set-expiry-form"]') as HTMLFormElement;
		const submit = submitFns.get(rowForm)!;
		expect(document.getElementById('expiry-clear-form')).toBeNull();

		// 값이 있으면 그대로 제출(취소 안 함)
		const cancelA = vi.fn();
		const a = new FormData();
		a.set('expires_at', '2026-12-31T10:00');
		submit({ formData: a, cancel: cancelA });
		flushSync();
		expect(cancelA).not.toHaveBeenCalled();
		expect(document.getElementById('expiry-clear-form')).toBeNull();

		// 빈 값이면 제출을 멈추고 확인 시트
		const cancelB = vi.fn();
		const b = new FormData();
		b.set('expires_at', '');
		submit({ formData: b, cancel: cancelB });
		flushSync();
		expect(cancelB).toHaveBeenCalledTimes(1);
		expect(text(document.body)).toContain('만료를 해제할까요?');
		const msg = text(document.querySelector('[data-testid="expiry-clear-confirm"]'));
		expect(msg).toContain('더미봇');
		expect(msg).toContain('12/01 10:00 KST');
		expect(msg).not.toMatch(/R-[A-Z]+-\d+|expires_at/);

		const form = document.getElementById('expiry-clear-form') as HTMLFormElement;
		expect(form.closest('[role="dialog"]')).toBeTruthy();
		expect(form.getAttribute('action')).toBe('?/setExpiry');
		const fdata = new FormData(form);
		expect(fdata.get('id')).toBe(BOT.id);
		expect(fdata.get('expires_at')).toBe('');
		const onSubmit = vi.fn((e: Event) => e.preventDefault());
		form.addEventListener('submit', onSubmit);
		(document.querySelector('button[form="expiry-clear-form"]') as HTMLButtonElement).click();
		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(text(document.querySelector('button[form="expiry-clear-form"]'))).toContain('만료 해제');

		const dialog = form.closest('[role="dialog"]')!;
		(
			[...dialog.querySelectorAll('button')].find(
				(b) => text(b).trim() === '취소'
			) as HTMLButtonElement
		).click();
		flushSync();
		expect(document.getElementById('expiry-clear-form')).toBeNull();
	});

	it('importer 키·만료 없는 키는 확인 없이 그대로(Info-2 범위 밖)', () => {
		const importer = {
			...BOT,
			id: '22222222-2222-4222-8222-222222222222',
			profile: 'importer',
			expires_at: '2026-12-01T01:00:00Z'
		};
		const { container } = render(Page, { data: makeData({ botClients: [importer, BOT] }) });
		const forms = [
			...container.querySelectorAll('[data-testid="set-expiry-form"]')
		] as HTMLFormElement[];
		expect(forms).toHaveLength(2);
		for (const f of forms) {
			const cancel = vi.fn();
			const d = new FormData();
			d.set('expires_at', '');
			submitFns.get(f)!({ formData: d, cancel });
			flushSync();
			expect(cancel).not.toHaveBeenCalled();
		}
		expect(document.getElementById('expiry-clear-form')).toBeNull();
		// importer 입력은 여전히 필수
		expect((forms[0]!.querySelector('input[name="expires_at"]') as HTMLInputElement).required).toBe(
			true
		);
	});

	it('키가 없으면 안내(샘플 채우기 없음)', () => {
		const { container } = render(Page, { data: makeData({ botClients: [] }) });
		expect(text(container)).toContain('발급한 키가 없어요');
		expect(container.querySelector('[data-testid="bot-clients-list"]')).toBeNull();
	});
});
