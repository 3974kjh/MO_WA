import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	FINISH_HOLD_MS,
	IDLE_STATE,
	OVERLAY_FADE_MS,
	OVERLAY_MIN_BEFORE_POP_MS,
	OVERLAY_POP_MS,
	RECV_CAP,
	RECV_FLOOR,
	REQ_CAP,
	REQ_FLOOR,
	SHOW_DELAY_MS,
	createNavProgress,
	stepForPercent,
	type NavProgressState
} from './navProgress';

function setup() {
	const seen: NavProgressState[] = [];
	const p = createNavProgress({ onChange: (s) => seen.push(s), now: () => Date.now() });
	return { p, seen };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('문구 단계 구간', () => {
	it('퍼센트 구간으로 0·1·2단계를 정한다', () => {
		expect(stepForPercent(0)).toBe(0);
		expect(stepForPercent(21)).toBe(0);
		expect(stepForPercent(22)).toBe(1);
		expect(stepForPercent(69)).toBe(1);
		expect(stepForPercent(70)).toBe(2);
		expect(stepForPercent(100)).toBe(2);
	});
});

describe('진행률 규칙', () => {
	it('시작하면 4%·요청 단계, 아직 패널은 숨김', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		expect(p.state).toMatchObject({
			active: true,
			visible: false,
			phase: 'request',
			percent: REQ_FLOOR,
			step: 0
		});
	});

	it('180ms 안에 끝나는 이동은 아무것도 보이지 않고 흔적도 없다(깜빡임 방지)', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS - 20);
		p.finish();
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.every((s) => !s.visible)).toBe(true);
		expect(seen.some((s) => s.percent === 100)).toBe(false);
		vi.advanceTimersByTime(5000);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('180ms가 지나면 패널이 보인다', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 60);
		expect(p.state.visible).toBe(true);
		expect(p.state.percent).toBeGreaterThan(REQ_FLOOR);
	});

	it('응답이 오지 않으면 요청 단계 상한(58%)을 넘지 않고, 100%도 되지 않는다', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(60_000);
		expect(p.state.percent).toBeLessThanOrEqual(REQ_CAP);
		expect(p.state.percent).toBeLessThan(100);
		expect(p.state.phase).toBe('request');
	});

	it('퍼센트는 줄어들지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		for (let i = 0; i < 40; i++) vi.advanceTimersByTime(100);
		p.received();
		for (let i = 0; i < 40; i++) vi.advanceTimersByTime(100);
		const pcts = seen.map((s) => s.percent);
		expect(pcts).toEqual([...pcts].sort((a, b) => a - b));
	});

	it('응답을 받으면 72% 이상으로 올라 "화면 구성"(2단계)이 되고, 상한 94%를 넘지 않는다', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(400);
		expect(p.state.step).toBe(0);
		p.received();
		expect(p.state).toMatchObject({ phase: 'received', step: 2 });
		expect(p.state.percent).toBeGreaterThanOrEqual(RECV_FLOOR);
		vi.advanceTimersByTime(60_000);
		expect(p.state.percent).toBeLessThanOrEqual(RECV_CAP);
		expect(p.state.percent).toBeLessThan(100);
	});

	it('서버 응답이 길어지면 1단계 문구를 거친다', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(2000);
		expect(seen.map((s) => s.step)).toContain(1);
		expect(p.state.percent).toBeLessThan(70);
	});

	it('완료하면 100%를 채우고, 잠깐 둔 뒤 사라진다', () => {
		const { p } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(300);
		p.received();
		p.finish();
		expect(p.state).toMatchObject({ phase: 'done', percent: 100, visible: true, active: true });
		vi.advanceTimersByTime(FINISH_HOLD_MS - 1);
		expect(p.state.percent).toBe(100);
		vi.advanceTimersByTime(2);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('보이기 전까지는 100%가 한 번도 나오지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(100);
		p.received();
		p.finish();
		expect(seen.filter((s) => s.percent === 100)).toHaveLength(0);
	});
});

describe('취소·연속 클릭·정리', () => {
	it('취소하면 100% 없이 바로 비운다', () => {
		const { p, seen } = setup();
		p.begin('/stocks', 'in-menu');
		vi.advanceTimersByTime(900);
		expect(p.state.visible).toBe(true);
		p.cancel();
		expect(p.state).toEqual(IDLE_STATE);
		expect(seen.some((s) => s.percent === 100)).toBe(false);
		vi.advanceTimersByTime(5000);
		expect(p.state).toEqual(IDLE_STATE);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('연속 클릭: 보이는 중이면 패널을 유지한 채 새 목적지로 처음부터 다시 센다', () => {
		const { p } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(1500);
		const before = p.state.percent;
		expect(p.state.visible).toBe(true);
		p.begin('/b', 'in-menu');
		expect(p.state).toMatchObject({
			key: '/b',
			visible: true,
			phase: 'request',
			percent: REQ_FLOOR
		});
		expect(before).toBeGreaterThan(REQ_FLOOR);
		expect(vi.getTimerCount()).toBe(1); // 이전 틱 타이머가 남지 않는다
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
		vi.advanceTimersByTime(FINISH_HOLD_MS);
		expect(p.state).toMatchObject({ active: true, key: '/b' });
		p.cancel();
	});

	it('에러·무신호로 끝나도(finish 없이 cancel) 타이머가 남지 않는다', () => {
		const { p } = setup();
		p.begin('/x', 'in-menu');
		vi.advanceTimersByTime(3000);
		p.dispose();
		expect(vi.getTimerCount()).toBe(0);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('이동 중이 아닐 때의 received·finish는 아무 일도 하지 않는다', () => {
		const { p, seen } = setup();
		p.received();
		p.finish();
		expect(seen).toHaveLength(0);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('received는 한 번만 먹는다(중복 응답 관측)', () => {
		const { p } = setup();
		p.begin('/a', 'in-menu');
		vi.advanceTimersByTime(300);
		p.received();
		vi.advanceTimersByTime(300);
		const pct = p.state.percent;
		p.received();
		expect(p.state.percent).toBe(pct);
	});
});

describe('오버레이 단계(t506, 메뉴 간 이동)', () => {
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

	it('0.18초가 지나면 카드를 거치지 않고 곧바로 overlay가 켜지고 첫 단계(bars 1)부터 시작한다', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		expect(p.state).toMatchObject({ overlay: true, visible: true, bars: 1, leaving: false });
		expect(seen.filter((s) => s.visible && !s.overlay)).toHaveLength(0); // 카드 상태가 한 번도 없다
	});

	it('단계는 신호로만 오른다: 코드 도착 → 2, 데이터 응답 → 3, 줄어들지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		vi.advanceTimersByTime(30_000); // 신호 없이 오래 기다려도 단계는 그대로(가짜로 차오르지 않는다)
		expect(p.state.bars).toBe(1);
		p.codeLoaded();
		expect(p.state.bars).toBe(2);
		p.codeLoaded(); // 중복은 무시
		expect(p.state.bars).toBe(2);
		p.received();
		expect(p.state.bars).toBe(3);
		const bars = seen.filter((s) => s.overlay).map((s) => s.bars);
		expect([...bars].sort((a, b) => a - b)).toEqual(bars);
		expect(bars).not.toContain(4);
	});

	it('코드 신호가 없어도 데이터 응답이면 3단계(2·3 함께)', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		p.received();
		expect(p.state.bars).toBe(3);
	});

	it('오버레이가 뜨기 전에 온 신호도 뜬 뒤 단계에 반영된다', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(100);
		p.codeLoaded();
		vi.advanceTimersByTime(SHOW_DELAY_MS);
		expect(p.state).toMatchObject({ overlay: true, bars: 2 });
	});

	it('완료: 뜬 지 MIN 뒤 pop(bars 4) → leaving → 정리. 중간에 한 번도 퍼센트 100이 먼저 나오지 않는다', () => {
		const { p, seen } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		p.received();
		p.finish();
		// 뜬 직후라 아직 pop 전: 최소 표시 시간을 채운다
		expect(p.state).toMatchObject({ overlay: true, phase: 'received', bars: 3 });
		expect(seen.some((s) => s.percent === 100)).toBe(false);
		vi.advanceTimersByTime(OVERLAY_MIN_BEFORE_POP_MS);
		expect(p.state).toMatchObject({ phase: 'done', bars: 4, percent: 100, leaving: false });
		vi.advanceTimersByTime(OVERLAY_POP_MS + 1);
		expect(p.state).toMatchObject({ phase: 'done', leaving: true, bars: 4 });
		vi.advanceTimersByTime(OVERLAY_FADE_MS + 1);
		expect(p.state).toEqual(IDLE_STATE);
	});

	it('오래 걸린 이동은 끝나자마자 pop(최소 시간은 이미 지남)', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(3000);
		p.finish();
		vi.advanceTimersByTime(0);
		expect(p.state).toMatchObject({ phase: 'done', bars: 4 });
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

	it('연속 클릭: 오버레이는 유지, 단계는 1부터 다시, 뜬 시각은 이어 쓴다', () => {
		const { p } = setup();
		p.begin('/a');
		vi.advanceTimersByTime(SHOW_DELAY_MS + 80);
		p.received();
		expect(p.state.bars).toBe(3);
		p.begin('/b');
		expect(p.state).toMatchObject({ overlay: true, visible: true, bars: 1, phase: 'request' });
		p.codeLoaded();
		expect(p.state.bars).toBe(2);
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
	it('틱이 돌기 전에 0.18초를 넘겨 끝나도(새 화면 그리기로 늦음) 카드가 새로 뜨지 않는다', () => {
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
		vi.advanceTimersByTime(60); // 틱: 카드 보임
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
		expect(p.state.bars).toBe(1);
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
