/**
 * R2 매수 기준 패널: 현재 값 · 범위 밖 값은 이유와 함께 저장 막기 · 시도 칩(1곳 이상) · 평형(1개 이상) ·
 * 기본값 되돌리기 확인 · 시군구 지정 값은 보이고 그대로 보낸다 · 읽지 못했으면 저장 불가 · 저장 시각을 함께 보낸다.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { DEFAULT_CRITERIA, cloneCriteria } from '$lib/realestate/criteria';
import CriteriaPanel from './CriteriaPanel.svelte';
import CriteriaSummary from './CriteriaSummary.svelte';

const T1 = '2026-12-18T01:00:00.123456+00:00';
const q = <T extends Element>(s: string) => document.querySelector<T>(s)!;
const save = () => q<HTMLButtonElement>('[data-testid="crit-save"]');
const sent = () =>
	JSON.parse(q<HTMLInputElement>('input[name="criteria"]').value) as ReturnType<
		typeof cloneCriteria
	>;
const type = async (sel: string, v: string) => {
	const el = q<HTMLInputElement>(sel);
	el.value = v;
	el.dispatchEvent(new Event('input', { bubbles: true }));
	await Promise.resolve();
};
const chip = (name: string) =>
	[...document.querySelectorAll<HTMLButtonElement>('[data-testid="crit-regions"] button')].find(
		(b) => b.getAttribute('title') === name
	)!;
const areaChip = (label: string) =>
	[...document.querySelectorAll<HTMLButtonElement>('[data-testid="crit-areas"] button')].find((b) =>
		b.textContent?.includes(label)
	)!;

const reset = () =>
	[...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
		b.textContent?.includes('기본값으로 되돌리기')
	)!;
const btn = (text: string) =>
	[...document.querySelectorAll<HTMLButtonElement>('button')].find(
		(b) => b.textContent?.trim() === text
	)!;

const mount = (over: Record<string, unknown> = {}) =>
	render(CriteriaPanel, {
		value: cloneCriteria(DEFAULT_CRITERIA),
		updatedAt: T1,
		updatedBy: 'bot:house-signal',
		onclose: () => {},
		...over
	});
afterEach(() => document.body.replaceChildren());

describe('CriteriaPanel', () => {
	it('현재 값으로 열린다: 7억 · 500 · 2 · 서울/경기/인천 · 평형 3개 켜짐 · 저장은 막혀 있다(바뀐 게 없음)', async () => {
		mount();
		await expect.poll(() => document.querySelector('[data-testid="criteria-form"]')).not.toBeNull();
		expect(q<HTMLInputElement>('[data-testid="crit-price"]').value).toBe('7');
		expect(q<HTMLInputElement>('[data-testid="crit-hh"]').value).toBe('500');
		expect(q<HTMLInputElement>('[data-testid="crit-trades"]').value).toBe('2');
		const on = [
			...document.querySelectorAll('[data-testid="crit-regions"] button[aria-pressed="true"]')
		];
		expect(on.map((b) => b.getAttribute('title'))).toEqual(['서울특별시', '경기도', '인천광역시']);
		expect(document.querySelectorAll('[data-testid="crit-regions"] button')).toHaveLength(17);
		expect(
			document.querySelectorAll('[data-testid="crit-areas"] button[aria-pressed="true"]')
		).toHaveLength(3);
		expect(save().disabled).toBe(true);
		const note = q('[data-testid="crit-note"]').textContent!;
		expect(note).toContain('다음 루틴(평일 08시)부터 적용돼요');
		expect(note).toContain('12/18 10:00 KST');
		expect(note).toContain('봇 house-signal');
		expect(q<HTMLFormElement>('form').getAttribute('action')).toBe('?/saveCriteria');
		expect(q<HTMLInputElement>('input[name="expected"]').value).toBe(T1);
	});

	it('가격을 바꾸면 저장할 수 있고 만원 정수로 보낸다(6.5억 → 65000)', async () => {
		mount();
		await expect.poll(() => document.querySelector('[data-testid="crit-price"]')).not.toBeNull();
		await type('[data-testid="crit-price"]', '6.5');
		await expect.poll(() => save().disabled).toBe(false);
		expect(sent().max_price_man).toBe(65000);
	});

	it('범위 밖 값은 그 칸 아래에 이유를 보이고 저장을 막는다(조용히 고치지 않음)', async () => {
		mount();
		await expect.poll(() => document.querySelector('[data-testid="crit-price"]')).not.toBeNull();
		await type('[data-testid="crit-price"]', '0');
		await expect.poll(() => q('#crit-price-help').textContent).toMatch(/1000/);
		expect(save().disabled).toBe(true);
		expect(q('[data-testid="crit-price"]').getAttribute('aria-invalid')).toBe('true');
		await type('[data-testid="crit-price"]', '7');
		await type('[data-testid="crit-hh"]', '0');
		await expect.poll(() => q('#crit-hh-help').textContent).toMatch(/1~20000/);
		await type('[data-testid="crit-hh"]', '500');
		await type('[data-testid="crit-trades"]', '51');
		await expect.poll(() => q('#crit-tr-help').textContent).toMatch(/0~50/);
		expect(save().disabled).toBe(true);
		await type('[data-testid="crit-trades"]', 'abc');
		await expect.poll(() => q('#crit-tr-help').textContent).toMatch(/0~50/);
	});

	it('시도 칩: 끄면 빠지고 켜면 시도 전체로 들어간다 · 모두 끄면 막힌다', async () => {
		mount();
		await expect.poll(() => document.querySelector('[data-testid="crit-regions"]')).not.toBeNull();
		chip('부산광역시').click();
		await expect.poll(() => sent().regions.map((r) => r.sido)).toContain('부산광역시');
		expect(sent().regions.find((r) => r.sido === '부산광역시')).toEqual({
			sido: '부산광역시',
			sigungu: []
		});
		expect(chip('부산광역시').getAttribute('aria-pressed')).toBe('true');
		for (const n of ['서울특별시', '경기도', '인천광역시', '부산광역시']) chip(n).click();
		await expect.poll(() => save().disabled).toBe(true);
		expect(document.body.textContent).toContain('지역을 1곳 이상');
	});

	it('평형: 끄고 켜기 · 모두 끄면 막힌다', async () => {
		mount();
		await expect.poll(() => document.querySelector('[data-testid="crit-areas"]')).not.toBeNull();
		areaChip('74').click();
		await expect.poll(() => sent().areas.find((a) => a.key === '74')?.enabled).toBe(false);
		await expect.poll(() => save().disabled).toBe(false);
		areaChip('84').click();
		areaChip('59').click();
		await expect.poll(() => save().disabled).toBe(true);
		expect(document.body.textContent).toContain('켜진 평형');
	});

	it('봇이 정한 시군구·제외는 화면에 보이고, 바꿔 저장해도 그대로 실린다', async () => {
		const v = cloneCriteria(DEFAULT_CRITERIA);
		v.regions[1] = { sido: '경기도', sigungu: ['수원시', '성남시'] };
		v.exclude_sigungu = ['연천군'];
		mount({ value: v });
		await expect.poll(() => document.querySelector('[data-testid="crit-pinned"]')).not.toBeNull();
		const t = q('[data-testid="crit-pinned"]').textContent!;
		expect(t).toContain('수원시·성남시');
		expect(t).toContain('제외: 연천군');
		await type('[data-testid="crit-hh"]', '800');
		await expect.poll(() => sent().min_households).toBe(800);
		expect(sent().regions[1]).toEqual({ sido: '경기도', sigungu: ['수원시', '성남시'] });
		expect(sent().exclude_sigungu).toEqual(['연천군']);
	});

	it('기본값으로 되돌리기: 먼저 확인을 묻고, 확인해야 초안이 기본값이 된다(저장은 따로)', async () => {
		const v = { ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 50000, min_households: 900 };
		mount({ value: v });
		await expect.poll(() => document.querySelector('[data-testid="crit-price"]')).not.toBeNull();
		expect(q<HTMLInputElement>('[data-testid="crit-price"]').value).toBe('5');
		const reset = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
			b.textContent?.includes('기본값으로 되돌리기')
		)!;
		reset.click();
		await expect.poll(() => document.body.textContent).toContain('되돌릴까요?');
		expect(q<HTMLInputElement>('[data-testid="crit-price"]').value).toBe('5');
		const ok = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
			(b) => b.textContent?.trim() === '되돌리기'
		)!;
		ok.click();
		await expect.poll(() => q<HTMLInputElement>('[data-testid="crit-price"]').value).toBe('7');
		expect(q<HTMLInputElement>('[data-testid="crit-hh"]').value).toBe('500');
		await expect.poll(() => save().disabled).toBe(false);
	});

	it('저장된 값을 읽지 못했으면 저장할 수 없다 · 저장된 적 없으면 안내', async () => {
		mount({ unavailable: true, updatedAt: null, updatedBy: null });
		await expect.poll(() => document.querySelector('[role="alert"]')).not.toBeNull();
		await type('[data-testid="crit-hh"]', '800');
		await expect.poll(() => q<HTMLInputElement>('[data-testid="crit-hh"]').value).toBe('800');
		expect(save().disabled).toBe(true);
		expect(q('[data-testid="crit-note"]').textContent).toContain('아직 저장한 적이 없어요');
		expect(q<HTMLInputElement>('input[name="expected"]').value).toBe('');
	});

	it('M-1: 서버 값이 바뀌면(409 뒤 새로 불러옴) 초안·expected 를 새 값으로 다시 채워, 다시 저장해도 봇 값을 덮어쓰지 않는다', async () => {
		const r = mount();
		await expect.poll(() => document.querySelector('[data-testid="crit-hh"]')).not.toBeNull();
		await type('[data-testid="crit-hh"]', '800');
		await expect.poll(() => save().disabled).toBe(false);
		// 그 사이 봇이 저장: 5억 · 서울 강동·송파·강남 · 제외 중구·노원구
		const T2 = '2026-12-18T02:00:00.5+00:00';
		const bot = cloneCriteria(DEFAULT_CRITERIA);
		bot.max_price_man = 50000;
		bot.regions[0] = { sido: '서울특별시', sigungu: ['강동구', '송파구', '강남구'] };
		bot.exclude_sigungu = ['중구', '노원구'];
		// 409 → invalidateAll 로 부모 값이 새로 내려온 상황
		r.rerender({ value: bot, updatedAt: T2, updatedBy: 'bot:house-signal' });
		await expect.poll(() => q<HTMLInputElement>('[data-testid="crit-price"]').value).toBe('5');
		expect(q<HTMLInputElement>('[data-testid="crit-hh"]').value).toBe('500');
		expect(q<HTMLInputElement>('input[name="expected"]').value).toBe(T2);
		const pin = q('[data-testid="crit-pinned"]').textContent!;
		expect(pin).toContain('강동구·송파구·강남구');
		expect(pin).toContain('제외: 중구·노원구');
		// 새 값 그대로면 저장할 게 없다 → 예전 초안으로 다시 저장하는 길이 없다
		expect(save().disabled).toBe(true);
		// 다시 고쳐 저장해도 봇 값은 실린 채 간다
		await type('[data-testid="crit-hh"]', '800');
		await expect.poll(() => save().disabled).toBe(false);
		expect(sent().max_price_man).toBe(50000);
		expect(sent().min_households).toBe(800);
		expect(sent().regions[0]).toEqual({
			sido: '서울특별시',
			sigungu: ['강동구', '송파구', '강남구']
		});
		expect(sent().exclude_sigungu).toEqual(['중구', '노원구']);
		expect(q<HTMLInputElement>('input[name="expected"]').value).toBe(T2);
	});

	it('L-2: 시도 칩을 껐다 다시 켜면 그 시도의 시군구 지정과 자리가 되살아난다', async () => {
		const v = cloneCriteria(DEFAULT_CRITERIA);
		v.regions[0] = { sido: '서울특별시', sigungu: ['강동구'] };
		mount({ value: v });
		await expect.poll(() => document.querySelector('[data-testid="crit-regions"]')).not.toBeNull();
		chip('서울특별시').click();
		await expect.poll(() => sent().regions.map((r) => r.sido)).not.toContain('서울특별시');
		chip('서울특별시').click();
		await expect.poll(() => sent().regions[0]).toEqual({ sido: '서울특별시', sigungu: ['강동구'] });
		expect(sent().regions.map((r) => r.sido)).toEqual(['서울특별시', '경기도', '인천광역시']);
		expect(save().disabled).toBe(true);
	});

	it('L-3: 가격은 0.1억 단위 숫자만, 세대·거래는 정수만(반올림·16진수·지수 표기 거절)', async () => {
		mount();
		await expect.poll(() => document.querySelector('[data-testid="crit-price"]')).not.toBeNull();
		for (const x of ['6.55', '7.00004', '0x10', '1e1', '7.', '.5', '-7']) {
			await type('[data-testid="crit-price"]', x);
			await expect.poll(() => q('#crit-price-help').textContent).toMatch(/0\.1억 단위 숫자/);
			expect(save().disabled).toBe(true);
		}
		await type('[data-testid="crit-price"]', ' 6.5 ');
		await expect.poll(() => save().disabled).toBe(false);
		expect(sent().max_price_man).toBe(65000);
		await type('[data-testid="crit-price"]', '7');
		for (const [sel, x] of [
			['[data-testid="crit-hh"]', '0x1F4'],
			['[data-testid="crit-hh"]', '5e2'],
			['[data-testid="crit-hh"]', '500.0'],
			['[data-testid="crit-trades"]', '0x2'],
			['[data-testid="crit-trades"]', '2e0']
		]) {
			await type(sel!, x!);
			await expect.poll(() => save().disabled).toBe(true);
			await type(sel!, sel!.includes('hh') ? '500' : '2');
		}
		await type('[data-testid="crit-hh"]', '800');
		await expect.poll(() => sent().min_households).toBe(800);
	});

	it('L-4: 되돌리기 확인을 열고 닫을 때 포커스가 body 로 빠지지 않는다 · 시군구 지정이 있으면 함께 지워진다고 알린다', async () => {
		const v = { ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 50000 };
		v.exclude_sigungu = ['노원구'];
		mount({ value: v });
		await expect.poll(() => document.querySelector('[data-testid="crit-price"]')).not.toBeNull();
		reset().focus();
		reset().click();
		await expect.poll(() => document.activeElement?.textContent?.trim()).toBe('되돌리기');
		expect(document.body.textContent).toContain('시군구 지정·제외도 함께 지워져요');
		btn('취소').click();
		await expect.poll(() => document.activeElement?.textContent).toContain('기본값으로 되돌리기');
		reset().click();
		await expect.poll(() => document.activeElement?.textContent?.trim()).toBe('되돌리기');
		btn('되돌리기').click();
		await expect.poll(() => q<HTMLInputElement>('[data-testid="crit-price"]').value).toBe('7');
		await expect.poll(() => document.activeElement === document.body).toBe(false);
		expect(document.activeElement?.closest('.reset')).not.toBeNull();
		expect(sent().exclude_sigungu).toEqual([]);
	});
});

describe('CriteriaSummary', () => {
	it('한 줄 요약 · 기본값 표시 · 바꾸기 버튼(aria-expanded)', async () => {
		let opened = 0;
		const r = render(CriteriaSummary, {
			value: cloneCriteria(DEFAULT_CRITERIA),
			isDefault: true,
			open: false,
			onopen: () => opened++
		});
		const s = q('[data-testid="criteria-summary"]');
		expect(s.textContent).toContain('7억 이하 · 500세대+ · 서울·경기·인천 · 84·74~76·59㎡대');
		expect(s.textContent).toContain('기본값');
		const b = q<HTMLButtonElement>('[data-testid="criteria-summary"] button');
		expect(b.getAttribute('aria-expanded')).toBe('false');
		b.click();
		expect(opened).toBe(1);
		void r;
	});

	it('저장된 값이면 기본값 표시 없음 · 못 읽었으면 안내', async () => {
		render(CriteriaSummary, {
			value: { ...cloneCriteria(DEFAULT_CRITERIA), max_price_man: 65000 },
			isDefault: false,
			onopen: () => {}
		});
		const s = q('[data-testid="criteria-summary"]');
		expect(s.textContent).toContain('6.5억 이하');
		expect(s.textContent).not.toContain('기본값');
		document.body.replaceChildren();
		render(CriteriaSummary, {
			value: cloneCriteria(DEFAULT_CRITERIA),
			isDefault: true,
			error: true,
			onopen: () => {}
		});
		expect(q('[data-testid="criteria-summary"]').textContent).toContain('불러오지 못했어요');
	});

	it('N-1: "(제외 N)" 은 줄바꿈 없는 공백으로 붙는다', async () => {
		const v = cloneCriteria(DEFAULT_CRITERIA);
		v.exclude_sigungu = ['노원구'];
		render(CriteriaSummary, { value: v, isDefault: false, onopen: () => {} });
		expect(q('[data-testid="criteria-summary"]').textContent).toContain('(제외\u00a01)');
	});
});
