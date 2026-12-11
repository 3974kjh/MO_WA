/**
 * B16(t572) 닫기 모션이 한 번만: {#if}로 처음부터 열린 채 붙는 시트(지도 정보 시트와 같은 방식)를 닫을 때
 * 겉모습 복제가 '지금 보이던 자리'에서 이어 한 번만 내려간다(끌어 닫은 뒤 열린 자리에서 다시 내려오거나 투명에서 떠오르지 않는다).
 */
import '../../../app.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { cdp, page } from 'vitest/browser';
import { flushSync } from 'svelte';
import Harness from '../../../../tests/ui/SheetIfHarness.svelte';
import { resetOpenSheets } from './sheetStack';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ghost = () => document.querySelector<HTMLElement>('.sheet-ghost');

async function reduce(on: boolean) {
	await cdp().send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }]
	});
}
/** 복제가 보이는 동안 시트의 transform 전환 시작·취소 횟수 */
function watch() {
	const log = { run: 0, cancel: 0 };
	const on = (e: Event) => {
		const t = e as TransitionEvent;
		const el = e.target as HTMLElement;
		if (
			!el.closest('.sheet-ghost') ||
			!el.classList.contains('sheet') ||
			t.propertyName !== 'transform'
		)
			return;
		if (e.type === 'transitionrun') log.run++;
		else log.cancel++;
	};
	document.addEventListener('transitionrun', on, true);
	document.addEventListener('transitioncancel', on, true);
	return {
		log,
		stop: () => {
			document.removeEventListener('transitionrun', on, true);
			document.removeEventListener('transitioncancel', on, true);
		}
	};
}

async function openIt(props: { ignoreClose?: boolean } = {}) {
	render(Harness, props);
	document.querySelector<HTMLElement>('[data-testid="if-opener"]')!.click();
	flushSync();
	await sleep(500);
	return document.querySelector<HTMLElement>('[role="dialog"]')!;
}
function pointer(el: Element, name: string, y: number) {
	const grab = document.querySelector('.grab')!.getBoundingClientRect();
	el.dispatchEvent(
		new PointerEvent(name, {
			bubbles: true,
			cancelable: true,
			clientX: grab.x + grab.width / 2,
			clientY: y,
			pointerId: 1,
			pointerType: 'touch',
			button: 0
		})
	);
}

beforeEach(async () => {
	(globalThis as { __mwSheetGhost?: boolean }).__mwSheetGhost = true;
	await page.viewport(390, 844);
	await reduce(false);
});
afterEach(async () => {
	(globalThis as { __mwSheetGhost?: boolean }).__mwSheetGhost = false;
	document.querySelectorAll('.sheet-ghost').forEach((n) => n.remove());
	resetOpenSheets();
	await reduce(false);
});

describe('시트 닫기 모션 1회(B16)', () => {
	it('닫기 버튼(Esc): 복제는 보이는 채(투명 아님) 열린 자리에서 시작해 transform 전환이 정확히 1번', async () => {
		await openIt();
		const w = watch();
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		flushSync();
		const s = ghost()!.querySelector<HTMLElement>('.sheet')!;
		const sc = ghost()!.querySelector<HTMLElement>('.scrim')!;
		expect(getComputedStyle(s).opacity).toBe('1');
		expect(getComputedStyle(sc).opacity).toBe('1');
		expect(new DOMMatrix(getComputedStyle(s).transform).m42).toBe(0);
		await sleep(400);
		w.stop();
		expect(w.log).toEqual({ run: 1, cancel: 0 });
		expect(ghost()).toBeNull();
	});

	it('끌어 닫기: 복제가 끌려 내려간 자리(>0)에서 이어 닫고, 열린 자리로 되돌아가지 않는다(내려가는 한 방향, 전환 1번)', async () => {
		const sheet = await openIt();
		const grab = sheet.querySelector<HTMLElement>('.grab')!;
		const y0 = grab.getBoundingClientRect().y + 10;
		pointer(grab, 'pointerdown', y0);
		pointer(sheet, 'pointermove', y0 + 60);
		const dragged = new DOMMatrix(getComputedStyle(sheet).transform).m42;
		expect(dragged).toBeGreaterThan(40);
		const w = watch();
		pointer(sheet, 'pointerup', y0 + 60);
		flushSync();
		const s = ghost()!.querySelector<HTMLElement>('.sheet')!;
		// B18(B17 L-4): 복제는 260ms 뒤 제거된다 — 값은 연결돼 있을 때만 루프 안에서 기록한다(부하로 루프가 늦어도 ''를 읽지 않음).
		const ys: number[] = [];
		const ops: string[] = [];
		for (let i = 0; i < 8 && s.isConnected; i++) {
			const cs = getComputedStyle(s);
			ys.push(new DOMMatrix(cs.transform).m42);
			ops.push(cs.opacity);
			await sleep(25);
		}
		w.stop();
		expect(ys.length).toBeGreaterThan(0); // 첫 값은 flushSync 직후 동기로 잡힌다
		expect(ys[0]).toBeGreaterThanOrEqual(dragged - 1); // 열린 자리(0)로 튀지 않는다
		for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1] - 0.5);
		expect(w.log).toEqual({ run: 1, cancel: 0 });
		expect(ops.every((o) => o === '1')).toBe(true); // 투명해지며 사라지지 않는다(이동만)
	});

	it('B18(B16 L3): onclose를 거치지 않고 바깥에서 제거돼도 열린 자리·보이는 채에서 닫힘 전환이 정확히 1번', async () => {
		await openIt();
		const w = watch();
		document.querySelector<HTMLElement>('[data-testid="if-remove"]')!.click();
		flushSync();
		const s = ghost()!.querySelector<HTMLElement>('.sheet')!;
		const cs = getComputedStyle(s);
		expect(cs.opacity).toBe('1');
		expect(new DOMMatrix(cs.transform).m42).toBe(0); // 열린 자리에서 시작
		await sleep(400);
		w.stop();
		expect(w.log).toEqual({ run: 1, cancel: 0 });
		expect(ghost()).toBeNull();
	});

	it('B18(B16 L3): 닫기 요청이 거절된 뒤 나중에 바깥에서 제거되면 낡은 끌린 자리가 아니라 지금 열린 자리에서 닫힌다', async () => {
		const sheet = await openIt({ ignoreClose: true });
		const grab = sheet.querySelector<HTMLElement>('.grab')!;
		const y0 = grab.getBoundingClientRect().y + 10;
		pointer(grab, 'pointerdown', y0);
		pointer(sheet, 'pointermove', y0 + 60);
		pointer(sheet, 'pointerup', y0 + 60); // 닫기 요청(onclose) — 부모가 무시
		flushSync();
		await sleep(400); // 시트가 열린 자리로 돌아오고, 잡아 둔 모습은 낡아 비워진다
		expect(document.querySelector('[role="dialog"]')).not.toBeNull();
		const w = watch();
		document.querySelector<HTMLElement>('[data-testid="if-remove"]')!.click();
		flushSync();
		const s = ghost()!.querySelector<HTMLElement>('.sheet')!;
		expect(new DOMMatrix(getComputedStyle(s).transform).m42).toBe(0); // 예전 끌린 자리(~60px) 아님
		await sleep(400);
		w.stop();
		expect(w.log).toEqual({ run: 1, cancel: 0 });
	});

	it('reduced-motion: 복제 자체가 없다(닫기 모션 0번, 즉시)', async () => {
		await reduce(true);
		await openIt();
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		flushSync();
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		expect(ghost()).toBeNull();
	});
});
