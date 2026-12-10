import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	FINISH_HOLD_MS,
	IDLE_STATE,
	OVERLAY_FADE_MS,
	OVERLAY_MIN_BEFORE_POP_MS,
	OVERLAY_POP_MS,
	SHOW_DELAY_MS,
	STEP1_AFTER_MS,
	createNavProgress,
	type NavProgressState
} from './navProgress';

function setup() {
	const seen: NavProgressState[] = [];
	const p = createNavProgress({ onChange: (s) => seen.push(s), now: () => Date.now() });
	return { p, seen };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('B9 진행률 없음: 상태는 보임·종류·문구 단계·완료만 갖는다', () => {
	it('상태에 퍼센트·막대 수가 없다(움직임은 CSS 반복 애니메이션이 맡는다)', () => {
		const { p } = setup();
		p.begin('/a');
		expect(Object.keys(p.state).sort()).toEqual(
			['active', 'key', 'leaving', 'overlay', 'phase', 'step', 'visible'].sort()
		);
		expect(Object.keys(IDLE_STATE)).not.toContain('percent');
		expect(Object.keys(IDLE_STATE)).not.toContain('bars');
	});

	it('기다리는 동안에는 상태가 바뀌지 않는다 — 주기 틱이 없다(표시·문구 타이머만)', () => {
		const { p, seen } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(30_000);
		// begin, 보임(180ms), 문구 1단계(480ms) — 그 뒤 30초 동안 변화 없음
		expect(seen).toHaveLength(3);
		expect(vi.getTimerCount()).toBe(0);
		p.cancel();
	});
});

describe('보임·문구 단계', () => {
	it('시작하면 요청 단계, 아직 숨김', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		expect(p.state).toMatchObject({ active: true, visible: false, phase: 'request', step: 0 });
	});

	it('180ms 안에 끝나는 이동은 아무것도 보이지 않고 흔적도 없다(깜빡임 방지)', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS - 20);
		p.finish();
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.every((s) => !s.visible)).toBe(true);
		expect(seen.some((s) => s.phase === 'done')).toBe(false);
		vi.advanceTimersByTime(5000);
		expect(p.state).toEqual(IDLE_STATE);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('180ms가 지나면 보인다', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS - 1);
		expect(p.state.visible).toBe(false);
		vi.advanceTimersByTime(1);
		expect(p.state.visible).toBe(true);
	});

	it('응답이 늦으면 STEP1_AFTER_MS 뒤 둘째 문구, 응답을 받으면 셋째 문구. 줄어들지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(STEP1_AFTER_MS - 1);
		expect(p.state.step).toBe(0);
		vi.advanceTimersByTime(1);
		expect(p.state.step).toBe(1);
		p.received();
		expect(p.state).toMatchObject({ phase: 'received', step: 2 });
		vi.advanceTimersByTime(60_000);
		const steps = seen.map((s) => s.step);
		expect(steps).toEqual([...steps].sort((a, b) => a - b));
	});

	it('화면 코드가 오면 기다리지 않고 둘째 문구. 응답이 먼저 오면 둘째를 건너뛴다', () => {
		const a = setup();
		a.p.begin('/a');
		vi.advanceTimersByTime(100);
		a.p.codeLoaded();
		expect(a.p.state.step).toBe(1);
		a.p.cancel();
		const b = setup();
		b.p.begin('/b');
		vi.advanceTimersByTime(100);
		b.p.received();
		vi.advanceTimersByTime(STEP1_AFTER_MS);
		expect(b.seen.map((s) => s.step)).not.toContain(1);
		expect(b.p.state.step).toBe(2);
	});

	it('카드 완료: done으로 바꾸고 잠깐 둔 뒤 사라진다', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(300);
		p.received();
		p.finish();
		expect(p.state).toMatchObject({ phase: 'done', visible: true, active: true, step: 2 });
		vi.advanceTimersByTime(FINISH_HOLD_MS - 1);
		expect(p.state.phase).toBe('done');
		vi.advanceTimersByTime(2);
		expect(p.state).toEqual(IDLE_STATE);
	});

	// B9 리뷰 L-2: 위 테스트는 상수를 import해 같이 움직인다(250→20 변이가 살아남음). 리터럴로 고정한다:
	// 카드의 완료 연출은 차오름 120ms + 두기 + 페이드 120ms라 완료 뒤 240ms에도 카드가 남아 있어야 하고, 너무 오래 남아도 안 된다(허용 창 240..270ms는 NavStage.svelte.spec과 같다 — B12 재리뷰 Nit).
	it('B9 L-2: 카드는 완료 뒤 리터럴 240ms까지 남고(연출이 잘리지 않음) 270ms 안에 사라진다(NavStage 스펙과 같은 허용 창)', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(300);
		p.received();
		p.finish();
		vi.advanceTimersByTime(240);
		expect(p.state).toMatchObject({ phase: 'done', visible: true, active: true });
		vi.advanceTimersByTime(30);
		expect(p.state).toEqual(IDLE_STATE);
		expect(FINISH_HOLD_MS).toBeGreaterThanOrEqual(240);
		expect(FINISH_HOLD_MS).toBeLessThanOrEqual(270);
	});
});

describe('취소·연속 클릭·정리', () => {
	it('취소하면 완료 연출 없이 바로 비운다', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(900);
		expect(p.state.visible).toBe(true);
		p.cancel();
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.some((s) => s.phase === 'done')).toBe(false);
		vi.advanceTimersByTime(5000);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('연속 클릭: 보이는 중이면 표시를 유지한 채 새 목적지로 문구를 처음부터 다시 센다', () => {
		const { p } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(1500);
		p.received();
		p.begin('/b', 'in-menu');
		expect(p.state).toMatchObject({ key: '/b', visible: true, phase: 'request', step: 0 });
		expect(vi.getTimerCount()).toBe(1); // 문구 타이머 하나만(표시 타이머는 이미 보여서 없음)
	});

	it('연속 클릭: 아직 안 보이던 중이면 새로 180ms를 센다', () => {
		const { p } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(150);
		p.begin('/b', 'in-menu');
		vi.advanceTimersByTime(100);
		expect(p.state.visible).toBe(false);
		vi.advanceTimersByTime(100);
		expect(p.state.visible).toBe(true);
	});

	it('완료 연출 중에 새 이동이 시작돼도 이전 숨김 타이머가 새 이동을 지우지 않는다', () => {
		const { p } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(800);
		p.finish();
		vi.advanceTimersByTime(100);
		p.begin('/b', 'in-menu');
		// 이전 이동의 완료 타이머(FINISH_HOLD_MS)가 만료될 때까지(리터럴 250ms)
		vi.advanceTimersByTime(250);
		expect(p.state).toMatchObject({ active: true, key: '/b' });
		p.cancel();
	});

	it('정리(dispose)하면 타이머가 남지 않는다', () => {
		const { p } = setup();
		p.begin('/x', 'in-menu');
		vi.advanceTimersByTime(100);
		p.dispose();
		expect(vi.getTimerCount()).toBe(0);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('이동 중이 아닐 때의 received·finish·codeLoaded는 아무 일도 하지 않는다', () => {
		const { p, seen } = setup();
		p.received();
		p.finish();
		p.codeLoaded();
		expect(seen).toHaveLength(0);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('received는 한 번만 먹는다(중복 응답 관측)', () => {
		const { p, seen } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(300);
		p.received();
		const n = seen.length;
		p.received();
		p.codeLoaded();
		expect(seen).toHaveLength(n);
	});
});

describe('오버레이(메뉴 간 이동): 최소 표시 → 완료 연출 → 사라짐', () => {
	it('0.18초 안에 끝나면 오버레이 상태가 한 번도 나오지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS - 70);
		p.received();
		p.finish();
		vi.advanceTimersByTime(5000);
		expect(seen.some((s) => s.overlay)).toBe(false);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('0.18초가 지나면 카드를 거치지 않고 곧바로 오버레이', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		expect(p.state).toMatchObject({ overlay: true, visible: true, leaving: false });
		expect(seen.filter((s) => s.visible && !s.overlay)).toHaveLength(0);
	});

	it('완료: 뜬 지 MIN 뒤 done → leaving → 정리', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		p.received();
		p.finish();
		// 뜬 직후라 최소 표시 시간을 채운다(반복 애니메이션 계속)
		expect(p.state).toMatchObject({ overlay: true, phase: 'received' });
		vi.advanceTimersByTime(OVERLAY_MIN_BEFORE_POP_MS - 80 - 1);
		expect(p.state.phase).toBe('received');
		vi.advanceTimersByTime(1);
		expect(p.state).toMatchObject({ phase: 'done', leaving: false });
		vi.advanceTimersByTime(OVERLAY_POP_MS + 1);
		expect(p.state).toMatchObject({ phase: 'done', leaving: true });
		vi.advanceTimersByTime(OVERLAY_FADE_MS + 1);
		expect(p.state).toEqual(IDLE_STATE);
		expect(vi.getTimerCount()).toBe(0);
	});

	// B9 리뷰 Nit-1: 위 테스트는 하한만 상수로 고정한다(300→600 변이가 살아남음). 뜬 직후 끝난 이동의 타이밍을 리터럴로 고정한다.
	it('B9 Nit-1: 뜬 직후 끝난 이동은 뜬 지 리터럴 300ms에 done, 이어서 220ms 뒤 leaving, 180ms 뒤 정리(상한)', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS); // 뜬 시각(shownAt)
		expect(p.state).toMatchObject({ overlay: true, visible: true });
		p.finish();
		vi.advanceTimersByTime(299);
		expect(p.state.phase).toBe('request');
		vi.advanceTimersByTime(1);
		expect(p.state).toMatchObject({ phase: 'done', leaving: false });
		vi.advanceTimersByTime(220);
		expect(p.state).toMatchObject({ phase: 'done', leaving: true });
		vi.advanceTimersByTime(180);
		expect(p.state).toEqual(IDLE_STATE);
		expect(OVERLAY_MIN_BEFORE_POP_MS).toBe(300);
		expect(OVERLAY_POP_MS).toBe(220);
		expect(OVERLAY_FADE_MS).toBe(180);
	});

	it('오래 걸린 이동은 끝나자마자 완료 연출(최소 시간은 이미 지남)', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(3000);
		p.finish();
		vi.advanceTimersByTime(0);
		expect(p.state).toMatchObject({ phase: 'done' });
	});

	it('취소하면 완료 연출 없이 바로 비운다(타이머도 남지 않는다)', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		p.finish();
		p.cancel();
		vi.advanceTimersByTime(5000);
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.some((s) => s.phase === 'done')).toBe(false);
	});

	it('연속 클릭: 오버레이는 유지, 문구는 처음부터, 뜬 시각은 이어 쓴다', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 200);
		p.received();
		p.begin('/b');
		expect(p.state).toMatchObject({ overlay: true, visible: true, step: 0, phase: 'request' });
		p.finish();
		// 처음 뜬 지 이미 200ms: 남은 100ms만 기다린다
		vi.advanceTimersByTime(OVERLAY_MIN_BEFORE_POP_MS - 200);
		expect(p.state.phase).toBe('done');
	});

	it('연속 클릭이어도 아직 안 뜬 이동이면 오버레이를 새로 0.18초 센다', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(150);
		p.begin('/b');
		vi.advanceTimersByTime(100);
		expect(p.state).toMatchObject({ overlay: false, visible: false });
		vi.advanceTimersByTime(100);
		expect(p.state).toMatchObject({ overlay: true, visible: true });
	});

	it('0.18초를 막 넘겨 끝나도 카드 없이 오버레이 완료 연출만', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(300);
		p.finish();
		expect(p.state).toMatchObject({ overlay: true, visible: true });
		vi.advanceTimersByTime(5000);
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.filter((s) => s.visible && !s.overlay)).toHaveLength(0);
	});
});

describe('t514 늦게 불린 완료는 로딩을 새로 띄우지 않는다(이중 표시 방지)', () => {
	function lateSetup() {
		let t = 0;
		const seen: NavProgressState[] = [];
		const p = createNavProgress({ onChange: (s) => seen.push(s), now: () => t });
		return { p, seen, at: (ms: number) => (t = ms) };
	}
	it('표시 타이머가 돌기 전에 0.18초를 넘겨 끝나도(새 화면 그리기로 늦음) 카드가 새로 뜨지 않는다', () => {
		const { p, seen, at } = lateSetup();
		p.begin('/a');
		at(SHOW_DELAY_MS + 40);
		p.received();
		p.finish();
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.some((s) => s.visible)).toBe(false);
	});
	it('0.18초를 한참 넘겨 끝나도 아직 안 뜬 오버레이는 새로 띄우지 않는다', () => {
		const { p, seen, at } = lateSetup();
		p.begin('/a');
		at(SHOW_DELAY_MS + 200);
		p.finish();
		vi.advanceTimersByTime(5000);
		expect(seen.some((s) => s.overlay || s.visible)).toBe(false);
		expect(p.state).toEqual(IDLE_STATE);
	});
	it('같은 메뉴 안 이동: 카드가 실제로 보이던 중이면 오래 걸려도 오버레이로 바꾸지 않고 카드 완료만 한다', () => {
		const { p, at } = lateSetup();
		p.begin('/a', 'in-menu');
		at(SHOW_DELAY_MS + 10);
		vi.advanceTimersByTime(SHOW_DELAY_MS); // 표시 타이머: 카드 보임
		expect(p.state).toMatchObject({ visible: true, overlay: false });
		at(5000);
		p.finish();
		expect(p.state).toMatchObject({ phase: 'done', overlay: false, visible: true });
	});
});

describe('t527 한 번에 표시 하나: 이동 종류가 카드·오버레이를 정한다', () => {
	/** 어느 순간에도 카드(visible && !overlay)와 오버레이(overlay)가 함께 있을 수 없다 — 상태 표현상 배타적이다 */
	const kindOf = (s: NavProgressState) => (!s.visible ? 'none' : s.overlay ? 'overlay' : 'card');

	it('다른 메뉴로: 0.18초까지 아무것도 없다가 오버레이만 — 카드는 한 번도 안 나온다', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS - 20);
		expect(kindOf(p.state)).toBe('none');
		vi.advanceTimersByTime(80);
		expect(kindOf(p.state)).toBe('overlay');
		vi.advanceTimersByTime(30_000);
		expect(kindOf(p.state)).toBe('overlay');
		p.received();
		p.finish();
		vi.advanceTimersByTime(5000);
		expect(new Set(seen.map(kindOf))).toEqual(new Set(['none', 'overlay']));
	});

	it('같은 메뉴 안: 0.18초까지 아무것도 없다가 카드만 — 오래 걸려도(30초) 오버레이로 바뀌지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/stocks?tab=b', 'in-menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS - 20);
		expect(kindOf(p.state)).toBe('none');
		vi.advanceTimersByTime(80);
		expect(kindOf(p.state)).toBe('card');
		vi.advanceTimersByTime(30_000);
		expect(kindOf(p.state)).toBe('card');
		p.finish();
		vi.advanceTimersByTime(5000);
		expect(p.state).toEqual(IDLE_STATE);
		expect(new Set(seen.map(kindOf))).toEqual(new Set(['none', 'card']));
		expect(seen.some((s) => s.overlay)).toBe(false);
	});

	it('kind를 생략하면 메뉴 간(오버레이)', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 60);
		expect(kindOf(p.state)).toBe('overlay');
	});

	it('오버레이가 떠 있는 중 같은 메뉴 안 이동이 시작돼도 오버레이를 이어 쓴다(카드로 바뀌지 않는다)', () => {
		const { p, seen } = setup();
		p.begin('/a', 'menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 60);
		const n = seen.length;
		p.begin('/a/x', 'in-menu');
		vi.advanceTimersByTime(30_000);
		expect(seen.slice(n).every((s) => kindOf(s) === 'overlay')).toBe(true);
	});

	it('카드가 떠 있는 중 메뉴 간 이동이 시작되면 이미 기다린 뒤라 곧바로 오버레이로 바뀐다', () => {
		const { p } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 60);
		expect(kindOf(p.state)).toBe('card');
		p.begin('/b', 'menu');
		expect(kindOf(p.state)).toBe('overlay');
		expect(p.state.step).toBe(0);
	});

	it('아직 안 떴던 같은 메뉴 안 이동이 메뉴 간 이동으로 바뀌면 오버레이를 새로 0.18초 센다', () => {
		const { p } = setup();
		p.begin('/a?x', 'in-menu');
		vi.advanceTimersByTime(100);
		p.begin('/b', 'menu');
		vi.advanceTimersByTime(100);
		expect(kindOf(p.state)).toBe('none');
		vi.advanceTimersByTime(100);
		expect(kindOf(p.state)).toBe('overlay');
	});
});
