import { describe, expect, it } from 'vitest';
import {
	anchoredPan,
	ARROW_INSET,
	autoPanDy,
	cardHitsCtl,
	CARD_W,
	clearPan,
	insidePan,
	prePan,
	compactCard,
	coversPin,
	ctlRowMaxX,
	DOCK_CARD_W,
	DOCK_BODY_MIN,
	DOCK_GAP,
	DOCK_LAB_GAP,
	dockBodyShort,
	dockSparkFold,
	dockMaxH,
	dockPanBy,
	FADE_H,
	labelFit,
	labelPlace,
	BASE_BELOW,
	LAB_GAP,
	rectsOverlap,
	labelShown,
	moreBelow,
	nearestInDirection,
	panDelta,
	placeCard,
	shouldDock,
	stackShouldDock,
	touchBox,
	touchHits,
	TOUCH_CLEAR,
	type Box
} from './geometry';
import { autoPanDyA94, placeCardA94 } from './geometry.a94c545e.testdata';

const b = (x: number, y: number): Box => ({ left: x - 22, top: y - 22, width: 44, height: 44 });

describe('방향키 이웃 찾기', () => {
	// 가운데(0)를 중심으로 동서남북 + 먼 대각선
	const boxes = [b(200, 200), b(300, 205), b(100, 190), b(205, 80), b(195, 330), b(400, 600)];
	it('그 방향에서 가장 가까운 이웃으로 간다', () => {
		expect(nearestInDirection(boxes, 0, 'ArrowRight')).toBe(1);
		expect(nearestInDirection(boxes, 0, 'ArrowLeft')).toBe(2);
		expect(nearestInDirection(boxes, 0, 'ArrowUp')).toBe(3);
		expect(nearestInDirection(boxes, 0, 'ArrowDown')).toBe(4);
	});
	it('옆으로 너무 벗어난 것은 후보가 아니다(진행 거리의 1.2배 초과)', () => {
		expect(nearestInDirection([b(0, 0), b(100, 150)], 0, 'ArrowRight')).toBe(-1);
		expect(nearestInDirection([b(0, 0), b(100, 150)], 0, 'ArrowDown')).toBe(1);
	});
	it('가장자리에서는 -1(그 자리에 머문다)', () => {
		expect(nearestInDirection(boxes, 2, 'ArrowLeft')).toBe(-1);
		expect(nearestInDirection([], 0, 'ArrowUp')).toBe(-1);
	});
	it('Shift+방향키 이동량', () => {
		expect(panDelta('ArrowLeft')).toEqual({ x: -120, y: 0 });
		expect(panDelta('ArrowDown')).toEqual({ x: 0, y: 120 });
	});
});

describe('카드 자리·자동 이동(PC)', () => {
	const map = { w: 700, h: 600 };
	const tear = { tear: true, pinH: 43 };
	it('위에 자리가 있으면 위쪽(화살표 아래로)', () => {
		const p = placeCard({ x: 350, y: 400, ...tear }, { h: 200 }, map);
		expect(p.cls).toBe('up');
		expect(p.left).toBeCloseTo(350 - CARD_W / 2);
		expect(p.top).toBeLessThan(400);
		expect(p.ax).toBeCloseTo(CARD_W / 2);
	});
	it('위가 모자라면 아래쪽', () => {
		const p = placeCard({ x: 350, y: 120, ...tear }, { h: 200 }, map);
		expect(p.cls).toBe('down');
		expect(p.top).toBeGreaterThan(120);
	});
	it('위·아래가 다 모자라면 옆(오른쪽 먼저, 안 되면 왼쪽)', () => {
		const small = { w: 700, h: 300 };
		expect(placeCard({ x: 120, y: 200, ...tear }, { h: 260 }, small).cls).toBe('r');
		expect(placeCard({ x: 600, y: 200, ...tear }, { h: 260 }, small).cls).toBe('l');
	});
	it('가장자리 핀은 카드가 지도 밖으로 나가지 않는다', () => {
		const p = placeCard({ x: 10, y: 400, ...tear }, { h: 200 }, map);
		expect(p.left).toBeGreaterThanOrEqual(12);
		const q = placeCard({ x: 695, y: 400, ...tear }, { h: 200 }, map);
		expect(q.left + CARD_W).toBeLessThanOrEqual(map.w - 12);
	});
	it('어느 쪽에도 안 들어갈 때만 지도를 민다', () => {
		expect(autoPanDy({ x: 350, y: 400, ...tear }, { h: 200 }, map, true)).toBe(0);
		const tiny = { w: 340, h: 300 };
		expect(autoPanDy({ x: 170, y: 150, ...tear }, { h: 260 }, tiny, true)).not.toBe(0);
	});
	it('동그라미·마름모 핀: autoPan의 "위에 들어감" 판정이 placeCard와 같다(가운데 핀 + 큰 카드가 핀을 덮지 않음)', () => {
		const dot = { tear: false, pinH: 0 };
		const m = { w: 565, h: 640 };
		const pin = { x: 283, y: 405, ...dot };
		// 위로는 10px 모자라고 옆·아래도 안 들어간다 → 밀어야 한다
		const dy = autoPanDy(pin, { h: 375 }, m, true);
		expect(dy).toBeGreaterThan(0);
		const moved = placeCard({ ...pin, y: pin.y + dy }, { h: 375 }, m);
		expect(moved.cls).toBe('up');
		expect(moved.top + 375).toBeLessThanOrEqual(pin.y + dy - 16);
	});
	it('map.top(왼쪽 위 카운터 아래)만큼 카드 윗변을 비운다 — autoPan과 placeCard가 같은 기준', () => {
		const dot = { tear: false, pinH: 0 };
		const m = { w: 565, h: 640, top: 64 };
		// 기본(8)이면 위에 들어가지만 카운터(64)를 비우면 모자라 민다
		const pin = { x: 283, y: 430, ...dot };
		expect(placeCard(pin, { h: 375 }, { w: 565, h: 640 }).cls).toBe('up');
		const dy = autoPanDy(pin, { h: 375 }, m, true);
		expect(dy).toBeGreaterThan(0);
		const p = placeCard({ ...pin, y: pin.y + dy }, { h: 375 }, m);
		expect(p.cls).toBe('up');
		expect(p.top).toBeGreaterThanOrEqual(64);
		// 옆에 붙는 카드도 카운터 아래로
		const side = placeCard({ x: 100, y: 120, ...dot }, { h: 300 }, { w: 900, h: 400, top: 64 });
		expect(side.cls).toBe('r');
		expect(side.top).toBeGreaterThanOrEqual(64);
	});
	it('태블릿: 카드가 지도 아래를 덮으면 핀을 위로 올린다', () => {
		const dy = autoPanDy({ x: 300, y: 560, ...tear }, { h: 200 }, map, false);
		expect(dy).toBeLessThan(0);
		expect(autoPanDy({ x: 300, y: 200, ...tear }, { h: 150 }, map, false)).toBe(0);
	});

	// 1040 PC: 컨트롤(오른쪽 12 + 폭 40 + 여백 8 = 60, 아래 끝 12 + 129 + 8 = 149)
	const ctl = { w: 60, bottom: 149 };
	it('Info-1: 컨트롤 높이에 걸친 위·아래 카드는 컨트롤 자리(폭 + 8px)를 비켜 왼쪽으로, 화살표는 핀 쪽', () => {
		const m = { w: 640, h: 600, top: 64, ctl };
		const pin = { x: 600, y: 330, ...tear };
		const before = placeCard(pin, { h: 200 }, { w: 640, h: 600, top: 64 });
		expect(before.left + CARD_W).toBe(640 - 12); // 이전: 컨트롤(580–628)과 겹침
		const p = placeCard(pin, { h: 200 }, m);
		expect(p.cls).toBe('up');
		expect(p.top).toBeLessThan(ctl.bottom);
		expect(p.left + CARD_W).toBeLessThanOrEqual(640 - ctl.w);
		expect(p.top + 200).toBeLessThanOrEqual(pin.y - 43); // 핀 위 — 핀을 가리지 않음
		expect(p.ax).toBe(CARD_W - 22);
	});
	it('Info-1: 컨트롤 아래쪽 높이의 카드는 그대로(오른쪽 여백 12)', () => {
		const pin = { x: 600, y: 150, ...tear };
		const p = placeCard(pin, { h: 200 }, { w: 640, h: 600, top: 64, ctl });
		expect(p.cls).toBe('down');
		expect(p.top).toBeGreaterThanOrEqual(ctl.bottom);
		expect(p.left + CARD_W).toBe(640 - 12);
	});
	it('Nit-G: 옆 자리 — 오른쪽이 컨트롤 자리 때문에만 안 되면 왼쪽(핀 안 가림) → 컨트롤 아래 오른쪽 → 예전 오른쪽', () => {
		const pin = { x: 320, y: 250, tear: false, pinH: 0 };
		const card = { h: 300 };
		// ① 왼쪽이 온전히 들어가면 왼쪽(핀 왼쪽)
		const l = placeCard({ ...pin, x: 400 }, card, { w: 800, h: 500, top: 64, ctl });
		expect(l).toMatchObject({ cls: 'l', left: 400 - 16 - 14 - CARD_W });
		// ② 왼쪽이면 핀을 가림 → 오른쪽을 컨트롤 자리 아래로
		const below = placeCard(pin, card, { w: 700, h: 500, top: 64, ctl });
		expect(below).toMatchObject({ cls: 'r', left: 320 + 16 + 14, top: ctl.bottom });
		expect(below.top + 300).toBeLessThanOrEqual(500 - 34);
		// ③ 아래에도 자리가 없으면 43545acf와 같은 오른쪽(컨트롤에 걸치는 편이 핀을 가리는 것보다 낫다)
		const m3 = { w: 700, h: 460, top: 64 };
		const old = placeCard(pin, card, { ...m3, ctl });
		expect(old).toEqual(placeCard(pin, card, m3));
		expect(old.cls).toBe('r');
		// 컨트롤 자리에 안 걸리면 그대로 오른쪽
		expect(placeCard({ ...pin, x: 270 }, card, { w: 700, h: 500, top: 64, ctl }).top).toBeLessThan(
			ctl.bottom
		);
	});

	it('Nit-H: 옆 자리 화살표는 핀 중심 y를 따라가고, 모서리 반경 + 12(ARROW_INSET) 안쪽으로만', () => {
		const dot = { tear: false, pinH: 0 };
		const m = { w: 900, h: 400, top: 64 };
		// 가운데 핀: 카드가 핀 중심에 맞춰 놓여 화살표가 한가운데
		const mid = placeCard({ x: 100, y: 200, ...dot }, { h: 300 }, m);
		expect(mid).toMatchObject({ cls: 'r', ay: 200 - mid.top });
		// 카운터 바로 아래 핀: 카드 윗변이 map.top에 걸려 화살표가 위 끝으로 — 22가 아니라 24에서 멈춘다
		const hi = placeCard({ x: 100, y: 70, ...dot }, { h: 300 }, m);
		expect(hi).toMatchObject({ cls: 'r', top: 64, ay: ARROW_INSET });
		// 범위 밖이면 핀을 범위 안으로 민다 → 민 자리에서 화살표가 정확히 핀 중심, 다시 부르면 0
		const dy = autoPanDy({ x: 100, y: 70, ...dot }, { h: 300 }, m, true);
		expect(dy).toBe(64 + ARROW_INSET - 70);
		const after = placeCard({ x: 100, y: 70 + dy, ...dot }, { h: 300 }, m);
		expect(after.ay).toBe(70 + dy - after.top);
		expect(autoPanDy({ x: 100, y: 70 + dy, ...dot }, { h: 300 }, m, true)).toBe(0);
		// 지도 아래 끝 핀: 위로 민다
		const low = autoPanDy({ x: 100, y: 390, ...dot }, { h: 300 }, m, true);
		expect(low).toBe(400 - 34 - ARROW_INSET - 390);
		// 물방울 핀은 머리 쪽 중심(y − pinH/2)을 가리킨다
		const t = placeCard({ x: 100, y: 230, tear: true, pinH: 43 }, { h: 300 }, m);
		expect(t.ay).toBe(230 - 21.5 - t.top);
		// 컨트롤 아래로 내린 오른쪽 자리(Nit-G ②)도 같은 범위
		const below = placeCard(
			{ x: 320, y: 150, ...dot },
			{ h: 300 },
			{ w: 700, h: 500, top: 64, ctl }
		);
		expect(below).toMatchObject({ cls: 'r', top: ctl.bottom, ay: ARROW_INSET });
		const d2 = autoPanDy(
			{ x: 320, y: 150, ...dot },
			{ h: 300 },
			{ w: 700, h: 500, top: 64, ctl },
			true
		);
		expect(d2).toBe(ctl.bottom + ARROW_INSET - 150);
	});
	it('Info-3: 카운터 줄 핀의 아래 카드는 카운터 상자(폭 포함)를 비킨다 — 오른쪽으로, 안 되면 카운터 아래로', () => {
		const dot = { tear: false, pinH: 0 };
		const cnt = { right: 150 };
		const m = { w: 565, h: 488, top: 64, ctl, cnt };
		// 핀 x=220, y=30: 가운데 맞춤(left 56)이면 카운터(…150)에 걸린다 → left = 150, 화살표는 핀 쪽
		const before = placeCard({ x: 220, y: 30, ...dot }, { h: 300 }, { ...m, cnt: undefined });
		expect(before).toMatchObject({ cls: 'down', top: 56 });
		expect(before.left).toBeLessThan(cnt.right);
		const r = placeCard({ x: 220, y: 30, ...dot }, { h: 300 }, m);
		expect(r).toMatchObject({ cls: 'down', top: 56, left: cnt.right, ax: 220 - cnt.right });
		// 오른쪽으로 옮기면 화살표가 카드 밖(핀 x − left < 22) → 카운터 아래(map.top)로 내린다
		const d = placeCard({ x: 160, y: 30, ...dot }, { h: 300 }, m);
		expect(d).toMatchObject({ cls: 'down', top: 64 });
		// 내릴 자리도 없으면 예전 자리(지도 밖보다 카운터 겹침이 낫다 — 앱은 Info-1 상한으로 이 경우를 없앤다)
		const tall = placeCard({ x: 160, y: 30, ...dot }, { h: 400 }, m);
		expect(tall).toEqual(
			placeCard({ x: 160, y: 30, ...dot }, { h: 400 }, { ...m, cnt: undefined })
		);
		// 카운터 폭 밖이면 그대로
		const far = placeCard({ x: 400, y: 30, ...dot }, { h: 300 }, m);
		expect(far).toEqual(placeCard({ x: 400, y: 30, ...dot }, { h: 300 }, { ...m, cnt: undefined }));
	});

	/*
	 * 속성 시험(Nit-G·Nit-H·Info-3). 기준(ref) = a94c545e geometry.ts를 얼린 사본(geometry.a94c545e.testdata.ts).
	 * 실제 PC 지도 크기(리뷰 실측): 1024×700 → 415×468, 1280×720 → 565×488, 1040×900 → 425×640. 카드 높이 399,
	 * 앱은 Info-1 상한(지도 높이 − 카운터 아래 − 36)으로 줄인 높이를 넘긴다. 카운터 상자 오른쪽 끝 + 8 = 150(실측 근사).
	 */
	// 고정 시드. 기본 500건(공유 스위트 부담 최소), MOWA_FUZZ_N=2000 등으로 늘려 돌릴 수 있다
	const FUZZ_N = Number(process.env.MOWA_FUZZ_N) || 500;
	type M = { w: number; h: number; top: number; ctl?: typeof ctl; cnt?: { right: number } };
	type Pin = { x: number; y: number; tear: boolean; pinH: number };
	const pinBox = (q: Pin) =>
		q.tear
			? { l: q.x - 20, r: q.x + 20, t: q.y - q.pinH * 1.14, b: q.y }
			: { l: q.x - 16, r: q.x + 16, t: q.y - 16, b: q.y + 16 };
	const overlap = (
		a: { l: number; r: number; t: number; b: number },
		c: { l: number; r: number; t: number; b: number }
	) => a.l < c.r && a.r > c.l && a.t < c.b && a.b > c.t;
	type Fns = { place: typeof placeCard; pan: typeof autoPanDy };
	const NEW: Fns = { place: placeCard, pan: autoPanDy };
	const REF: Fns = { place: placeCardA94, pan: autoPanDyA94 };
	/** 앱과 같은 순서: 자동 팬 → 그 자리에서 카드 배치. 카운터 상자 = 지도 왼쪽 위 [0, cnt.right] × [0, map.top](여백 포함) */
	const settle = (q: Pin, ch: number, m: M, f: Fns = NEW) => {
		const dy = f.pan(q, { h: ch }, m, true);
		const q2 = { ...q, y: q.y + dy };
		const p = f.place(q2, { h: ch }, m);
		const box = { l: p.left, t: p.top, r: p.left + CARD_W, b: p.top + ch };
		const zone = m.ctl ? { l: m.w - m.ctl.w, r: m.w, t: 0, b: m.ctl.bottom } : null;
		const cbox = { l: 0, r: m.cnt?.right ?? 0, t: 0, b: m.top };
		return {
			dy,
			q2,
			p,
			coversPin: overlap(box, pinBox(q2)),
			hitsCtl: !!zone && overlap(box, zone),
			hitsCounter: overlap(box, cbox),
			offMap: box.b > m.h
		};
	};
	/** 왼쪽·오른쪽 어디에도 핀을 비켜 둘 가로 자리가 없음(이때만 가림 허용 — 짧은 지도, Info-1 범위 밖) */
	const noSideRoom = (q: Pin, m: M) => {
		const half = q.tear ? 20 : 16;
		return q.x + half + 14 + CARD_W > m.w - 8 && q.x - half - 14 - CARD_W < 8;
	};
	const cnt = { right: 150 };
	const REAL: Array<[string, M]> = [
		['1024×700', { w: 415, h: 468, top: 64, ctl, cnt }],
		['1280×720', { w: 565, h: 488, top: 64, ctl, cnt }],
		['1040×900', { w: 425, h: 640, top: 64, ctl, cnt }]
	];
	/** 앱의 Info-1 상한(ComplexMap iwMax: 지도 높이 − (12 + 카운터 높이 + 8) − 36, 최소 160) */
	const capped = (ch: number, m: M) => Math.min(ch, Math.max(160, m.h - m.top - 36));
	// 핀 y는 카운터 줄(y < map.top)부터(Info-3)
	function* grid(m: M) {
		for (let x = 8; x <= m.w - 8; x += 4)
			for (let y = 8; y <= m.h - 8; y += 8)
				for (const tear of [true, false]) yield { x, y, tear, pinH: tear ? 43 : 0 };
	}
	function check(q: Pin, ch: number, m: M) {
		const n = settle(q, ch, m);
		const r = settle(q, ch, m, REF);
		const side = n.p.cls === 'l' || n.p.cls === 'r';
		const cy = n.q2.y - (q.tear ? q.pinH / 2 : 0);
		const fail: string[] = [];
		// 자동 팬: a94c545e와 같거나, 다르면 옆 자리 화살표 맞춤(Nit-H)뿐. 민 자리에서 다시 부르면 0
		if (n.dy !== r.dy && !side) fail.push('dy');
		if (NEW.pan(n.q2, { h: ch }, m, true) !== 0) fail.push('pan-not-idempotent');
		// Nit-H: 옆 자리 화살표는 ARROW_INSET 범위 안, 카드 높이가 되면 정확히 핀 중심
		if (side) {
			const ay = n.p.ay!;
			if (ch >= 2 * ARROW_INSET && (ay < ARROW_INSET || ay > ch - ARROW_INSET))
				fail.push('ay-range');
			if (ch >= 2 * ARROW_INSET && ay !== cy - n.p.top) fail.push('ay-not-pin');
		}
		// 카운터: 윗변은 카운터 아래(위·옆) · 아래 카드는 카운터 상자(폭 포함)를 안 가림(내릴 자리가 없는 키 큰 카드만 예외)
		if (n.p.cls !== 'down' && n.p.top < m.top) fail.push('counter-top');
		if (n.hitsCounter && !(n.p.cls === 'down' && m.top + ch > m.h - 30)) fail.push('counter-box');
		// 핀 가림·컨트롤 겹침은 칸마다 a94c545e보다 늘지 않음 · 핀 가림은 비켜 둘 가로 자리가 아예 없을 때만
		if (n.coversPin && !(r.coversPin && noSideRoom(n.q2, m))) fail.push('pin');
		if (n.hitsCtl && !r.hitsCtl) fail.push('ctl');
		if (fail.length) expect.fail(JSON.stringify({ fail, m, q, ch, n, ref: r }));
		return { n, r };
	}

	it('자동 팬 뒤 카드: 핀·카운터를 안 가리고 화살표가 핀 중심 — 실제 PC 지도 3크기, 핀 x 전 구간, 카운터 줄 포함', () => {
		let cases = 0;
		let panned = 0;
		let arrowPan = 0;
		let counterRow = 0;
		for (const [, m] of REAL)
			for (const q of grid(m)) {
				const { n, r } = check(q, capped(399, m), m);
				cases++;
				if (n.dy !== 0) panned++;
				if (n.dy !== r.dy) arrowPan++;
				if (q.y < m.top) counterRow++;
			}
		expect(cases).toBeGreaterThan(5000);
		expect(panned).toBeGreaterThan(100);
		expect(arrowPan).toBeGreaterThan(100);
		expect(counterRow).toBeGreaterThan(500);
	});

	it(`무작위 지도·카드·핀(고정 시드 ${FUZZ_N}건, 상한 없는 카드 포함)에서도 같은 속성`, () => {
		let seed = 11;
		let panned = 0;
		const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
		for (let i = 0; i < FUZZ_N; i++) {
			const w = 415 + Math.round(rnd() * 685);
			const h = 400 + Math.round(rnd() * 500);
			const top = 56 + Math.round(rnd() * 20);
			const m = {
				w,
				h,
				top,
				ctl: { w: 60, bottom: 110 + Math.round(rnd() * 55) },
				cnt: { right: 120 + Math.round(rnd() * 60) }
			};
			const tear = rnd() < 0.6;
			const q = { x: 8 + rnd() * (w - 16), y: 8 + rnd() * (h - 16), tear, pinH: tear ? 43 : 0 };
			if (check(q, 160 + Math.round(rnd() * 260), m).n.dy !== 0) panned++;
		}
		expect(panned).toBeGreaterThan(0);
	});

	it('핀 가림·컨트롤 겹침 수는 a94c545e 이하, 카운터 겹침 0(a94c545e는 있음), 1040×900은 핀 가림 0', () => {
		const counts: Record<string, Record<string, number>> = {};
		for (const [name, m] of REAL) {
			const c = { pin: 0, refPin: 0, ctl: 0, refCtl: 0, counter: 0, refCounter: 0 };
			for (const q of grid(m)) {
				const { n, r } = check(q, capped(399, m), m);
				c.pin += +n.coversPin;
				c.refPin += +r.coversPin;
				c.ctl += +n.hitsCtl;
				c.refCtl += +r.hitsCtl;
				c.counter += +n.hitsCounter;
				c.refCounter += +r.hitsCounter;
			}
			counts[name] = c;
			expect(c.pin, name).toBeLessThanOrEqual(c.refPin);
			expect(c.ctl, name).toBeLessThanOrEqual(c.refCtl);
			expect(c.counter, name).toBe(0);
			expect(c.refCounter, name).toBeGreaterThan(0);
		}
		expect(counts['1040×900'].pin).toBe(0);
	});

	// ── 좁은 지도 도킹 시트(디자이너 F3-3) ──
	it('F3-3 판정 ①: 지도 폭 < 320 + (핀 폭/2 + 16)×2 이면 어디서든 도킹(물방울 392, 동그라미·마름모 384)', () => {
		const tear = { tear: true, pinH: 43 };
		const dot = { tear: false, pinH: 0 };
		expect(DOCK_CARD_W).toBe(320);
		const mk = (w: number) => ({ w, h: 700, top: 64 });
		// 위에 넉넉히 들어가는 자리라도 폭이 모자라면 도킹
		expect(shouldDock({ x: 195, y: 600, ...tear }, { h: 200 }, mk(391))).toBe(true);
		expect(shouldDock({ x: 195, y: 600, ...tear }, { h: 200 }, mk(392))).toBe(false);
		expect(shouldDock({ x: 190, y: 600, ...dot }, { h: 200 }, mk(383))).toBe(true);
		expect(shouldDock({ x: 190, y: 600, ...dot }, { h: 200 }, mk(384))).toBe(false);
	});
	it('F3-3 판정 ②·③: 자동 팬 뒤 옆 카드가 핀을 가리거나 카드가 줌·전체 보기에 걸리는 자리만 도킹 — 실제 PC 지도 3크기', () => {
		const got: Record<string, { dock: number; covered: number }> = {};
		let labCases = 0;
		let labCovered = 0;
		for (const [name, m] of REAL) {
			const c = { dock: 0, covered: 0 };
			const ch = capped(399, m);
			for (const q of grid(m)) {
				const n = settle(q, ch, m);
				const d = shouldDock(q, { h: ch }, m);
				// §25 보충 5 (5): 판정 ③ 카드가 줌·전체 보기 버튼(여백 뺀 실제 범위)에 걸치는 자리도 도킹
				const btn = { l: m.w - ctl.w + 8, r: m.w, t: 0, b: ctl.bottom - 8 };
				const hitsBtn = overlap(
					{ l: n.p.left, t: n.p.top, r: n.p.left + CARD_W, b: n.p.top + ch },
					btn
				);
				expect(cardHitsCtl(n.p, ch, m)).toBe(hitsBtn);
				if (d !== (n.coversPin || hitsBtn)) expect.fail(JSON.stringify({ name, q, d, n }));
				expect(coversPin(n.p, ch, n.q2)).toBe(n.coversPin);
				c.dock += +d;
				c.covered += +n.coversPin;
				if (d) {
					// 도킹 뒤: 시트(55% 상한 · 본문 120 몫으로 카운터·컨트롤 한도까지 올린 경우 둘 다)를 놓고 핀을 민다 →
					// 핀 터치 영역(44)이 시트 위·지도 안에 온전히, 카운터·컨트롤 자리(+8 여백) 밑에도 안 들어감
					// (F3-4 리뷰 L-1, §25 보충 4 (a)) · 컨트롤 줄에선 중심이 F4-1 한도 안쪽
					const reserve = Math.max(m.top, ctl.bottom);
					for (const sheetH of [dockMaxH(m.h, reserve), dockMaxH(m.h, reserve, 9999)])
						for (const labH of [undefined, 28]) {
							const ql = { ...q, labH };
							const d1 = dockPanBy(ql, sheetH, m);
							const q2 = { ...q, x: q.x + d1.x, y: q.y + d1.y };
							const t = touchBox(q2);
							const hits = touchHits(q2, m);
							const underCnt = hits.cnt;
							const underCtl = hits.ctl || (t.top < ctl.bottom && q2.x > ctlRowMaxX(q2, m));
							const again = dockPanBy({ ...q2, labH }, sheetH, m);
							if (labH) {
								// tip4 리뷰 L-1: 이름표(버튼 아래 1px, 높이 28)도 시트 위(간격 4)에 — 들어갈 자리가 있으면
								const lb = (q.tear ? q2.y : q2.y + 22) + 1 + labH;
								labCases++;
								if (lb > m.h - DOCK_GAP - sheetH - DOCK_LAB_GAP) labCovered++;
							}
							if (
								!(t.top >= 8 && t.bottom <= m.h - DOCK_GAP - sheetH) ||
								underCnt ||
								underCtl ||
								t.left < 0 ||
								t.right > m.w ||
								again.x !== 0 ||
								Math.abs(again.y) > 1
							)
								expect.fail(JSON.stringify({ name, q, q2, sheetH, underCnt, underCtl, again }));
						}
				}
			}
			got[name] = c;
		}
		expect(got['1024×700'].dock).toBeGreaterThan(0);
		expect(got['1280×720'].dock).toBeGreaterThan(0);
		// 1040×900: 핀 가림 도킹 0 — 도킹은 판정 ③(버튼 겹침, 이 모형은 clearPan 전 자리라 카운터 줄 핀 포함)뿐
		expect(got['1040×900'].covered).toBe(0);
		// 이름표 가림: 55% 시트·한도까지 올린 시트 모두에서 0(468·488 높이 지도엔 이름표까지 들어갈 자리가 있다)
		expect(labCases).toBeGreaterThan(1000);
		expect(labCovered).toBe(0);
	});
	it('F3-3 시트 높이: 지도의 55%(최소 200), 단 카운터·컨트롤 아래 끝(+8)은 가리지 않음 · auto-pan 목표 = 시트 위 남은 영역의 세로 가운데', () => {
		expect(dockMaxH(468)).toBe(257);
		expect(dockMaxH(300)).toBe(200);
		expect(dockMaxH(1000, 149)).toBe(550);
		expect(dockMaxH(300, 149)).toBe(300 - 34 - 149);
		expect(DOCK_GAP).toBe(34);
		// L-1: 본문 최소 120 — 고정 부분(chrome)이 크면 55%보다 올리되 카운터·컨트롤 한도까지만
		expect(DOCK_BODY_MIN).toBe(120);
		expect(dockMaxH(468, 58, 100)).toBe(257); // 257 − 100 ≥ 120 → 그대로
		expect(dockMaxH(468, 58, 170)).toBe(290);
		expect(dockMaxH(368, 58, 170)).toBe(368 - 34 - 58); // 한도에 걸림
		expect(dockBodyShort(dockMaxH(368, 58, 170), 170)).toBe(true);
		expect(dockMaxH(368, 58, 124)).toBe(244); // 링크를 본문으로 옮기면(−46) 들어감
		expect(dockBodyShort(244, 124)).toBe(false);
		// B13 리뷰 L-4: 시세 줄(38)만 밀려났거나 본문이 120보다 눌렸으면 줄을 뺀다 · 넘침 없음/긴 상세(넉넉한 본문)는 그대로
		expect(dockSparkFold(0, 100)).toBe(false);
		expect(dockSparkFold(1, 100)).toBe(false);
		expect(dockSparkFold(2, 98)).toBe(true);
		expect(dockSparkFold(39, 200)).toBe(true);
		expect(dockSparkFold(40, 200)).toBe(false);
		expect(dockSparkFold(80, 11)).toBe(true);
		// 경계(B14 리뷰 F3): 본문이 딱 120이면 눌린 것이 아니다 · 119면 눌림
		expect(dockSparkFold(50, 120)).toBe(false);
		expect(dockSparkFold(50, 119)).toBe(true);
		const dot = { tear: false, pinH: 0 };
		const m = { w: 415, h: 468 };
		// 카운터·컨트롤이 없으면: 시트 위 남은 영역 8 … 468 − 34 − 257 = 177의 가운데로(세로만)
		expect(dockPanBy({ x: 200, y: 400, ...dot }, 257, m)).toEqual({
			x: 0,
			y: Math.round((8 + 177) / 2 - 400)
		});
		// 이미 가운데면 0(다시 열어도 밀지 않음)
		expect(dockPanBy({ x: 200, y: 93, ...dot }, 257, m)).toEqual({ x: 0, y: 0 });
		// L-1(F3-4 리뷰): 카운터 가로 자리의 핀은 카운터 아래 끝(map.top)부터 시트 윗변까지의 가운데로
		const g = { w: 415, h: 468, top: 76, cnt: { right: 213 }, ctl: { w: 60, bottom: 148 } };
		const sheet = 468 - 34 - 148 - 12; // 시트 윗변 160 — 컨트롤 자리 아래엔 12px뿐
		const tear = { tear: true, pinH: 43 };
		const a = dockPanBy({ x: 100, y: 400, ...tear }, sheet, g);
		expect(a.x).toBe(0);
		expect(400 + a.y - 49).toBeGreaterThanOrEqual(76); // 터치 높이 max(44, 43×1.14)
		expect(400 + a.y).toBeLessThanOrEqual(160);
		// 컨트롤 가로 자리(남은 높이 12 < 핀)의 핀은 카운터와 컨트롤 사이 빈 가로 자리로 옮겨 위(8)부터 가운데로.
		// 오른쪽 한도 = F4-1 (지도 폭 − 컨트롤 폭 52 − 핀 폭/2 20 − 16) — 터치 한도(415 − 60 − 22)보다 안쪽
		const b = dockPanBy({ x: 390, y: 400, ...tear }, sheet, g);
		expect(390 + b.x).toBe(415 - 52 - 20 - 16);
		expect(400 + b.y - 49).toBeGreaterThanOrEqual(8);
		expect(400 + b.y).toBeLessThanOrEqual(160);
		// 빈 가로 자리가 없는 좁은 지도: 제 가로 자리(카운터 아래 76 … 234)에 들어가면 거기 가운데
		const narrow = { w: 260, h: 468, top: 76, cnt: { right: 213 }, ctl: { w: 60, bottom: 148 } };
		expect(dockPanBy({ x: 130, y: 400, ...dot }, 200, narrow)).toEqual({ x: 0, y: 155 - 400 });
		// 어디에도 핀 높이가 안 남으면 위 예약(카운터·컨트롤 중 큰 쪽) 아래 가운데(가릴 수밖에 없음)
		expect(dockPanBy({ x: 130, y: 400, ...dot }, 334, narrow)).toEqual({ x: 0, y: 124 - 400 });
	});
	// ── §25 보충 4: 핀 터치 영역 간격 (a)·오른쪽 끝 핀 F4-1·이름표·F4-2 ──
	it('터치 영역: 가로 44, 물방울은 끝에서 위로 max(44, pinH×1.14), 그 밖은 중심 ±22', () => {
		expect(touchBox({ x: 100, y: 200, tear: true, pinH: 50 })).toEqual({
			left: 78,
			right: 122,
			top: 200 - 57,
			bottom: 200
		});
		expect(touchBox({ x: 100, y: 200, tear: false, pinH: 0 })).toEqual({
			left: 78,
			right: 122,
			top: 178,
			bottom: 222
		});
		expect(TOUCH_CLEAR).toBe(8);
	});
	it('F4-1: 컨트롤 줄의 오른쪽 끝 핀은 중심이 지도 오른쪽에서 컨트롤 폭 + 핀 폭/2 + 16 안쪽으로 가로 이동', () => {
		const m = { w: 415, h: 468, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
		const tear = { tear: true, pinH: 50 };
		// 컨트롤 폭 = ctl.w − 8(여백) = 52 → 415 − 52 − 20 − 16 = 327
		expect(ctlRowMaxX({ x: 0, y: 0, ...tear }, m)).toBe(327);
		expect(ctlRowMaxX({ x: 0, y: 0, tear: false, pinH: 0 }, m)).toBe(331);
		// dock-1024x700-fx0.9-fy0.2 자리(핀 x≈374, 끝 y≈120: 줌·전체 보기 밑)
		const d = clearPan({ x: 374, y: 120, ...tear }, m);
		expect(d).toEqual({ x: 327 - 374, y: 0 });
		expect(touchHits({ x: 327, y: 120, ...tear }, m)).toEqual({ cnt: false, ctl: false });
		// 터치 영역이 컨트롤 아래(ctl.bottom 아래)면 그대로 — 오른쪽 끝이라도 컨트롤에 안 깔림
		expect(clearPan({ x: 400, y: 148 + 57, ...tear }, m)).toEqual({ x: 0, y: 0 });
		expect(clearPan({ x: 400, y: 148 + 56, ...tear }, m).x).toBe(327 - 400);
		// 멱등
		expect(clearPan({ x: 327, y: 120, ...tear }, m)).toEqual({ x: 0, y: 0 });
	});
	it('(a) 카운터 자리에 걸린 터치 영역은 카운터 오른쪽(+22)과 아래(map.top) 중 덜 움직이는 쪽으로', () => {
		const m = { w: 565, h: 488, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
		const dot = { tear: false, pinH: 0 };
		// 카운터 오른쪽 끝 근처(오른쪽 10 < 아래 54) → 오른쪽
		expect(clearPan({ x: 201, y: 44, ...dot }, m)).toEqual({ x: 213 + 22 - 201, y: 0 });
		// 카운터 한가운데(오른쪽 135 > 아래 54) → 아래
		expect(clearPan({ x: 100, y: 44, ...dot }, m)).toEqual({ x: 0, y: 76 + 22 - 44 });
		expect(touchHits({ x: 100, y: 98, ...dot }, m).cnt).toBe(false);
		expect(touchHits({ x: 100, y: 97, ...dot }, m).cnt).toBe(true);
	});
	it('(a)·F4-1 앵커 카드 자동 팬 뒤: 터치 영역이 카운터·컨트롤 자리(+8)와 안 겹치고, 컨트롤 줄 중심은 F4-1 한도 안쪽 — 실제 PC 지도 3크기 전 구간', () => {
		const mm = (m: M) => ({ ...m, top: 76, cnt: { right: 213 }, ctl: { w: 60, bottom: 148 } });
		let movedX = 0;
		let movedCnt = 0;
		let cases = 0;
		for (const [name, m0] of REAL) {
			const m = mm(m0);
			const ch = capped(399, m);
			for (const q of grid(m)) {
				const d = anchoredPan(q, { h: ch }, m);
				const q2 = { ...q, x: q.x + d.x, y: q.y + d.y };
				const hits = touchHits(q2, m);
				const t = touchBox(q2);
				const right = t.top < m.ctl.bottom && q2.x > ctlRowMaxX(q2, m);
				if (hits.cnt || hits.ctl || right) expect.fail(JSON.stringify({ name, q, d, hits, right }));
				cases++;
				if (d.x < 0) movedX++;
				if (touchHits(q, m).cnt) movedCnt++;
			}
		}
		expect(cases).toBeGreaterThan(5000);
		expect(movedX).toBeGreaterThan(100);
		expect(movedCnt).toBeGreaterThan(100);
	});
	it('F4-1 이름표: 지도 안(여백 8)에 들어오게 가로로 옮기고, 카운터·컨트롤 줄이면 그 자리도 비키고, 구간보다 길면 줄여 맞춘다', () => {
		const L = (top = 300) => ({ top, mapW: 415 });
		expect(labelFit(200, 100, L())).toEqual({ dx: 0, maxW: null });
		// 오른쪽 끝: 380 + 50 = 430 > 407 → −23
		expect(labelFit(380, 100, L())).toEqual({ dx: -23, maxW: null });
		// 왼쪽 끝: 20 − 138 = −118 → 8까지 +126
		expect(labelFit(20, 276, L())).toEqual({ dx: 126, maxW: null });
		// 지도보다 김: 398로 줄이고 8 … 407 안
		const f = labelFit(300, 500, L());
		expect(f.maxW).toBe(398);
		expect(300 - 398 / 2 + f.dx).toBeGreaterThanOrEqual(8);
		expect(300 + 398 / 2 + f.dx).toBeLessThanOrEqual(407);
		// dock-1024x700-fx0.9-fy0.2: 컨트롤 줄(이름표 윗변 115 < ctl.bottom 148)이면 컨트롤 자리 왼쪽(415 − 60 = 355)까지만
		const map = { w: 415, h: 468, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
		expect(labelFit(327, 276, { top: 115, mapW: 415, map })).toEqual({
			dx: 355 - (327 + 138),
			maxW: null
		});
		// 컨트롤 아래면 지도 끝(407)까지
		expect(labelFit(327, 276, { top: 148, mapW: 415, map }).dx).toBe(407 - (327 + 138));
		// 카운터 줄(윗변 < 76)이면 카운터 오른쪽(213)부터 — 213 … 355 구간(142)보다 길면 141로 줄임
		const g = labelFit(260, 276, { top: 40, mapW: 415, map });
		expect(g.maxW).toBe(141);
		expect(260 - 141 / 2 + g.dx).toBeGreaterThanOrEqual(213);
		expect(260 + 141 / 2 + g.dx).toBeLessThanOrEqual(355);
		for (let cx = 0; cx <= 415; cx += 2.5)
			for (const w of [60, 180.75, 276.3, 420])
				for (const top of [20, 100, 200]) {
					const lab = { top, mapW: 415, map };
					const r = labelFit(cx, w, lab);
					const lw = r.maxW ?? w;
					const lo = top < 76 ? 213 : 8;
					const hi = top < 148 ? 355 : 407;
					expect(cx - lw / 2 + r.dx).toBeGreaterThanOrEqual(lo);
					expect(cx + lw / 2 + r.dx).toBeLessThanOrEqual(hi);
				}
	});
	it('F4-2: 앵커 카드는 본문이 넘치면서 보이는 본문 < 120 이거나 점수·가격 줄이 페이드 아래면 F3-4 머리로', () => {
		expect(FADE_H).toBe(24);
		const base = { chrome: 180, bodyH: 300, keyBottom: 150 };
		// 보이는 본문 = 상한 − 고정 부분
		expect(compactCard({ ...base, maxH: 180 + 119 })).toBe(true); // 119 < 120
		expect(compactCard({ ...base, maxH: 180 + 174 })).toBe(false); // 174: 150 ≤ 174 − 24
		expect(compactCard({ ...base, maxH: 180 + 173 })).toBe(true); // 가격 줄 아래 끝이 페이드 안
		// 넘치지 않으면(다 보임) 그대로 — 짧은 본문
		expect(compactCard({ chrome: 180, bodyH: 100, keyBottom: 90, maxH: 280 })).toBe(false);
		expect(compactCard({ chrome: 180, bodyH: 101, keyBottom: 90, maxH: 280 })).toBe(false); // 1px 여유
		expect(compactCard({ chrome: 180, bodyH: 102, keyBottom: 90, maxH: 280 })).toBe(true);
	});
	it('tip4 리뷰 L-1: 시트를 열면 선택 핀 이름표까지 시트 위(간격 4)에 — 자리가 없으면 가로로, 그래도 없으면 핀만', () => {
		const g = { w: 415, h: 420, top: 76, cnt: { right: 213 }, ctl: { w: 60, bottom: 148 } };
		const tear = { tear: true, pinH: 50, labH: 28 };
		// 가운데 핀, 시트 160: 시트 윗변 420 − 34 − 160 = 226 → 이름표 아래 끝 y + 29 ≤ 222
		const a = dockPanBy({ x: 300, y: 400, ...tear }, 160, g);
		expect(400 + a.y + 1 + 28).toBeLessThanOrEqual(226 - DOCK_LAB_GAP);
		expect(400 + a.y - 57).toBeGreaterThanOrEqual(8);
		// 이름표가 없으면 터치 영역만 가운데(이름표 몫만큼 더 아래)
		const b = dockPanBy({ x: 300, y: 400, tear: true, pinH: 50 }, 160, g);
		expect(b.y).toBeGreaterThan(a.y);
		// 카운터 자리 핀(위 76부터 226까지 150): 이름표 포함 57 + 33 = 90 → 제 자리에 들어감
		const c = dockPanBy({ x: 100, y: 400, ...tear }, 160, g);
		expect(c.x).toBe(0);
		expect(400 + c.y - 57).toBeGreaterThanOrEqual(76);
		expect(400 + c.y + 29).toBeLessThanOrEqual(222);
		// 시트가 커서(윗변 150) 카운터 자리(76 … 150 = 74)엔 90이 안 들어감 → 카운터·컨트롤 사이(235 … 327)로 옮겨 위 8부터
		const d = dockPanBy({ x: 100, y: 400, ...tear }, 420 - 34 - 150, g);
		expect(100 + d.x).toBe(235);
		expect(400 + d.y + 29).toBeLessThanOrEqual(150 - DOCK_LAB_GAP);
		expect(400 + d.y - 57).toBeGreaterThanOrEqual(8);
		// 어디에도 이름표까지는 안 들어가면(윗변 70: 8 … 70 = 62 < 90) 핀(57)만 넣는다 — 핀이 우선
		const e = dockPanBy({ x: 280, y: 400, ...tear }, 420 - 34 - 70, g);
		const ny = 400 + e.y;
		expect(ny - 57).toBeGreaterThanOrEqual(8);
		expect(ny).toBeLessThanOrEqual(70);
	});
	it('F3-1 페이드 기준: 아래에 1px 넘게 남았을 때만', () => {
		expect(moreBelow({ scrollTop: 0, scrollHeight: 400, clientHeight: 300 })).toBe(true);
		expect(moreBelow({ scrollTop: 99, scrollHeight: 400, clientHeight: 300 })).toBe(false);
		expect(moreBelow({ scrollTop: 98, scrollHeight: 400, clientHeight: 300 })).toBe(true);
		expect(moreBelow({ scrollTop: 0, scrollHeight: 300, clientHeight: 300 })).toBe(false);
	});
});

describe('§25 보충 5 — 라벨 통째 숨김·카드–컨트롤 겹침 0', () => {
	const m = { w: 415, h: 468, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
	it('(5) cardHitsCtl: 버튼 실제 범위(CtlZone − 8 여백)에 1px이라도 걸치면 true, 맞닿기·시트·컨트롤 없음은 false', () => {
		const r = (left: number, top: number) => ({ cls: 'r' as const, left, top });
		expect(cardHitsCtl(r(38, 64), 300, m)).toBe(true); // 오른쪽 끝 366 > 363
		expect(cardHitsCtl(r(35, 64), 300, m)).toBe(false); // 363 = 버튼 왼쪽 끝(맞닿음)
		expect(cardHitsCtl(r(38, 140), 300, m)).toBe(false); // 윗변 = 버튼 아래 끝 140
		expect(cardHitsCtl(r(38, 139), 300, m)).toBe(true);
		expect(cardHitsCtl({ cls: 'dock', left: 0, top: 0 }, 300, m)).toBe(false);
		expect(cardHitsCtl(r(38, 64), 300, { w: 415, h: 468 })).toBe(false);
		// 예전 겹침 자리(왼쪽 끝 핀이 카운터를 비켜 내려간 뒤 'r' 카드 대안 ③): 이제 도킹
		expect(
			shouldDock(
				{ x: 8, y: 48, tear: false, pinH: 0 },
				{ h: 368 },
				{ ...m, top: 64, ctl: { w: 60, bottom: 149 }, cnt: { right: 150 } }
			)
		).toBe(true);
	});
	it('(5) 실제 PC 지도 3크기 × 핀 전 구간: 도킹하지 않은 앵커 카드는 버튼과 겹침 0', () => {
		let anchored = 0;
		for (const mm of [{ ...m }, { ...m, w: 565, h: 488 }, { ...m, w: 425, h: 640 }])
			for (let x = 8; x <= mm.w - 8; x += 4)
				for (let y = 8; y <= mm.h - 8; y += 8)
					for (const tear of [true, false]) {
						const q = { x, y, tear, pinH: tear ? 43 : 0 };
						const ch = Math.min(399, Math.max(160, mm.h - mm.top - 36));
						// 앱 autoPan과 같은 순서: 지도 안으로·카운터·컨트롤 비키기(prePan) → 그 자리에서 도킹 판정 → anchoredPan
						const c = prePan(q, mm);
						if (shouldDock({ ...q, x: q.x + c.x, y: q.y + c.y }, { h: ch }, mm)) continue;
						const d = anchoredPan(q, { h: ch }, mm);
						const q2 = { ...q, x: q.x + d.x, y: q.y + d.y };
						const p = placeCard(q2, { h: ch }, mm);
						anchored++;
						if (cardHitsCtl(p, ch, mm)) expect.fail(JSON.stringify({ mm, q, p }));
					}
		expect(anchored).toBeGreaterThan(3000);
	});
	it('(1)(2) labelShown: 핀 중심 x가 라벨 안 · 카드/시트와 1px도 안 겹침 · 다른 핀 점수 안 덮음 — 하나라도 어기면 숨김', () => {
		const lab = { left: 100, right: 300, top: 200, bottom: 228 };
		expect(labelShown(lab, 200, { scores: [] })).toBe(true);
		expect(labelShown(lab, 100, { scores: [] })).toBe(true); // 끝 포함
		expect(labelShown(lab, 99, { scores: [] })).toBe(false); // (2) 민 뒤 핀이 라벨 밖
		expect(labelShown(lab, 301, { scores: [] })).toBe(false);
		// (1) 카드가 라벨 박스와 1px 겹침 → 숨김(…크뷰 2차 아파트처럼 일부만 보이는 일 없음), 맞닿기만 하면 보임
		const card = (left: number) => ({ left, top: 0, right: left + 328, bottom: 400 });
		expect(labelShown(lab, 200, { card: card(299), scores: [] })).toBe(false);
		expect(labelShown(lab, 200, { card: card(300), scores: [] })).toBe(true);
		expect(labelShown(lab, 200, { card: null, scores: [] })).toBe(true);
		// (2) 다른 핀 점수 숫자(예: 79)를 덮으면 숨김, 옆에만 있으면 보임
		const score = (top: number) => ({ left: 250, right: 270, top, bottom: top + 16 });
		expect(labelShown(lab, 200, { scores: [score(220)] })).toBe(false);
		expect(labelShown(lab, 200, { scores: [score(228)] })).toBe(true);
	});
	it('(2) labelFit으로 민 라벨: 핀이 지도 안(여백 8 + 터치 22)이면 핀 중심은 늘 라벨 안 — 숨김은 겹침 때만', () => {
		let n = 0;
		for (const w of [60, 120, 276, 500])
			for (let cx = 30; cx <= 415 - 30; cx += 1)
				for (const top of [20, 100, 300]) {
					n++;
					const f = labelFit(cx, w, { top, mapW: 415, map: m });
					const lw = f.maxW ?? w;
					const l = cx - lw / 2 + f.dx;
					// 앱이 지키는 핀 자리(clearPan): 카운터 줄이면 카운터 오른쪽 + 터치 22, 컨트롤 줄이면 F4-1 한도(ctlRowMaxX = 415 − 52 − 20 − 16) 안
					const inRow =
						(top >= m.top || cx >= m.cnt.right + 22) &&
						(top >= m.ctl.bottom || cx <= 415 - 52 - 20 - 16);
					if (
						inRow &&
						!labelShown({ left: l, right: l + lw, top, bottom: top + 28 }, cx, { scores: [] })
					)
						expect.fail(JSON.stringify({ w, cx, top, f }));
				}
		expect(n).toBeGreaterThan(4000);
	});
});

describe('후속 3 리뷰 Info-1 — 앵커 경로도 선택 핀 터치 영역(44)을 지도 안에', () => {
	const MAPS = [
		{ w: 415, h: 468, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } },
		{ w: 565, h: 488, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } },
		{ w: 960, h: 900, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } }
	];
	it('insidePan: 위(top ≥ 0)·좌우(0 … w)로만, 이미 안이면 0(멱등)', () => {
		const m = MAPS[0];
		const dot = { tear: false, pinH: 0 };
		const tear = { tear: true, pinH: 50 };
		expect(insidePan({ x: 10, y: 200, ...dot }, m)).toEqual({ x: 12, y: 0 });
		expect(insidePan({ x: 405, y: 200, ...dot }, m)).toEqual({ x: -12, y: 0 });
		expect(insidePan({ x: 200, y: 10, ...dot }, m)).toEqual({ x: 0, y: 12 });
		// 물방울: 끝에서 위로 max(44, 50×1.14 = 57)
		expect(insidePan({ x: 200, y: 40, ...tear }, m)).toEqual({ x: 0, y: 17 });
		expect(insidePan({ x: 200, y: 300, ...tear }, m)).toEqual({ x: 0, y: 0 });
		for (const q of [
			{ x: -30, y: -30, ...dot },
			{ x: 430, y: 5, ...tear }
		]) {
			const d = insidePan(q, m);
			expect(insidePan({ ...q, x: q.x + d.x, y: q.y + d.y }, m)).toEqual({ x: 0, y: 0 });
		}
	});
	it('anchoredPan: 지도 끝에 걸친 핀(끝 바깥 −30 … 지도 밖 +30)도 민 뒤 터치 영역은 지도 안, 카운터·컨트롤과 겹침 0 — 3크기 × 물방울·동그라미', () => {
		let edge = 0;
		for (const m of MAPS)
			for (let x = -30; x <= m.w + 30; x += 6)
				for (let y = -20; y <= m.h - 40; y += 12)
					for (const tear of [true, false]) {
						const q = { x, y, tear, pinH: tear ? 43 : 0 };
						const ch = Math.min(399, Math.max(160, m.h - m.top - 36));
						const c = prePan(q, m);
						if (shouldDock({ ...q, x: q.x + c.x, y: q.y + c.y }, { h: ch }, m)) continue;
						const d = anchoredPan(q, { h: ch }, m);
						const q2 = { ...q, x: q.x + d.x, y: q.y + d.y };
						const t = touchBox(q2);
						const hits = touchHits(q2, m);
						if (t.left < 0 || t.right > m.w || t.top < 0 || hits.cnt || hits.ctl)
							expect.fail(JSON.stringify({ m: m.w, q, d, t, hits }));
						const t0 = touchBox(q);
						if (t0.left < 0 || t0.right > m.w || t0.top < 0) edge++;
					}
		expect(edge).toBeGreaterThan(500);
	});
});

describe('§25 보충 6 (A) — 이름표 대체 자리: 아래 → 핀 위 → 왼쪽 → 오른쪽, 모두 안 되면 숨김', () => {
	const map = { w: 565, h: 488, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
	// 가운데 물방울 핀: 버튼 아래 끝 300, 모양 260(57px) … 300 → 이름표 120×20
	const pin = (cx: number, bottom: number) => ({
		cx,
		btnBottom: bottom,
		body: { left: cx - 23, right: cx + 23, top: bottom - 57, bottom },
		w: 120,
		h: 20
	});
	const R = (left: number, top: number, right: number, bottom: number) => ({
		left,
		top,
		right,
		bottom
	});
	it('막힌 것이 없으면 아래(선택 받침 아래 끝 + 1px = 버튼 아래 7px, 가운데) — 받침(28×10, 버튼 아래 6px까지)과 안 겹침(후속 4 리뷰 L-1)', () => {
		const p = labelPlace(pin(280, 300), { map, scores: [] });
		expect(p).toEqual({ side: 'below', left: 220, top: 307, maxW: null });
		expect(BASE_BELOW).toBe(6);
		const base = R(280 - 14, 300 + BASE_BELOW - 10, 280 + 14, 300 + BASE_BELOW);
		expect(p!.top).toBeGreaterThanOrEqual(base.bottom);
	});
	it('아래가 카드에 걸리면 핀 위(모양 위 LAB_GAP), 위도 막히면 왼쪽, 왼쪽도 막히면 오른쪽(모양 세로 가운데)', () => {
		const below = R(100, 310, 428, 600);
		const above = R(100, 0, 428, 243);
		const left = R(120, 250, 200, 300);
		const a = labelPlace(pin(280, 300), { map, card: below, scores: [] });
		expect(a).toEqual({ side: 'above', left: 220, top: 243 - LAB_GAP - 20, maxW: null });
		const l = labelPlace(pin(280, 300), { map, card: below, scores: [above] });
		expect(l).toEqual({ side: 'left', left: 257 - LAB_GAP - 120, top: 271.5 - 10, maxW: null });
		const r = labelPlace(pin(280, 300), { map, card: below, scores: [above, left] });
		expect(r).toEqual({ side: 'right', left: 303 + LAB_GAP, top: 261.5, maxW: null });
		expect(
			labelPlace(pin(280, 300), { map, card: below, scores: [above, left, R(300, 250, 460, 300)] })
		).toBeNull();
	});
	it('지도 밖·카운터·컨트롤 자리도 막힌 것으로 본다(부분 라벨 없음) — 결과 자리는 늘 규칙을 지킨다(전 구간 스윕)', () => {
		// 지도 맨 위 핀: 아래는 카드, 핀 위는 지도 밖, 왼쪽은 카운터 자리(0 … 213, 0 … 76) → 오른쪽
		const top = labelPlace(pin(280, 40), { map, card: R(100, 50, 428, 400), scores: [] });
		expect(top?.side).toBe('right');
		let n = 0;
		const sides = new Set<string>();
		for (let cx = 0; cx <= map.w; cx += 7)
			for (let bottom = 10; bottom <= map.h; bottom += 9)
				for (const w of [60, 180, 330]) {
					const o = { ...pin(cx, bottom), w };
					// 카드는 번갈아 이름표 아래 자리에 걸치거나(14) 떨어져(40) 있다
					const card = R(cx - 160, bottom + (cx % 14 ? 14 : 40), cx + 168, bottom + 320);
					const scores = [R(cx + 30, bottom - 10, cx + 70, bottom + 40)];
					const p = labelPlace(o, { map, card, scores });
					if (!p) continue;
					sides.add(p.side);
					const lw = p.maxW ?? w;
					const lr = R(p.left, p.top, p.left + lw, p.top + 20);
					const bad =
						lr.left < 7.5 ||
						lr.right > map.w - 7.5 ||
						lr.top < 0 ||
						lr.bottom > map.h ||
						rectsOverlap(lr, card) ||
						rectsOverlap(lr, scores[0]) ||
						rectsOverlap(lr, R(0, 0, 213, 76)) ||
						rectsOverlap(lr, R(map.w - 60, 0, map.w, 148)) ||
						((p.side === 'below' || p.side === 'above') && (cx < lr.left || cx > lr.right));
					if (bad) expect.fail(JSON.stringify({ cx, bottom, w, p }));
					n++;
				}
		expect(n).toBeGreaterThan(1000);
		expect([...sides].sort()).toEqual(['above', 'below', 'left', 'right']);
	});
});

describe('후속 4 — 묶음 가림: 목록 카드 시트·고른 단지 카드가 남은 묶음 원을 비킴', () => {
	const m = { w: 415, h: 432, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
	const R = 20;
	const disc = (x: number, y: number) => ({ left: x - R, top: y - R, right: x + R, bottom: y + R });
	it('stackShouldDock: 시트로 안 가면 자동 팬 뒤 목록 카드는 묶음 원·줌 버튼과 겹침 0 (PC 지도 4크기 × 전 구간)', () => {
		let anchored = 0;
		let docked = 0;
		for (const mm of [
			m,
			{ ...m, w: 565, h: 452 },
			{ ...m, w: 565, h: 732 },
			{ ...m, w: 425, h: 640 }
		])
			for (let x = 8; x <= mm.w - 8; x += 6)
				for (let y = 8; y <= mm.h - 8; y += 8)
					for (const h of [191, 267, 343]) {
						const q = { x, y, tear: false, pinH: 0 };
						if (stackShouldDock(q, { h }, mm, R)) {
							docked++;
							continue;
						}
						const y2 = y + autoPanDy(q, { h }, mm, true);
						const p = placeCard({ ...q, y: y2 }, { h }, mm);
						const card = { left: p.left, top: p.top, right: p.left + CARD_W, bottom: p.top + h };
						anchored++;
						if (rectsOverlap(card, disc(x, y2)) || cardHitsCtl(p, h, mm))
							expect.fail(JSON.stringify({ mm, x, y, h, p }));
					}
		expect(anchored).toBeGreaterThan(3000);
		expect(docked).toBeGreaterThan(1000);
	});
	it('stackShouldDock: 1024×700 실측(지도 415×432, 목록 343) 가운데 묶음은 시트, 1280×1000 지도 위쪽 묶음은 앵커', () => {
		expect(stackShouldDock({ x: 207, y: 216, tear: false, pinH: 0 }, { h: 343 }, m, R)).toBe(true);
		expect(
			stackShouldDock(
				{ x: 280, y: 200, tear: false, pinH: 0 },
				{ h: 343 },
				{ ...m, w: 565, h: 732 },
				R
			)
		).toBe(false);
		// 지도 폭 판정 ①: 320 + (20 + 16) × 2 = 392 미만이면 늘 시트
		expect(
			stackShouldDock({ x: 195, y: 300, tear: false, pinH: 0 }, { h: 100 }, { w: 391, h: 900 }, R)
		).toBe(true);
	});
	it('below: 고른 단지 핀 끝 아래 묶음 원(끝 + 20)까지 아래 카드가 비키고, 없으면 예전 자리 그대로', () => {
		const mm = { w: 565, h: 732, top: 76, ctl: { w: 60, bottom: 148 }, cnt: { right: 213 } };
		const pin = { x: 280, y: 140, tear: true, pinH: 50 };
		const p0 = placeCard(pin, { h: 403 }, mm);
		const p1 = placeCard({ ...pin, below: 20 }, { h: 403 }, mm);
		expect(p0.cls).toBe('down');
		expect(p0.top).toBe(140 + 2 + 12);
		expect(p1.cls).toBe('down');
		expect(p1.top).toBe(140 + 20 + 12);
		expect(
			rectsOverlap(
				{ left: p1.left, top: p1.top, right: p1.left + CARD_W, bottom: p1.top + 403 },
				disc(280, 140)
			)
		).toBe(false);
		// 위 자리·옆 자리는 그대로(원은 핀 끝 둘레)
		const up = { ...pin, y: 600 };
		expect(placeCard({ ...up, below: 20 }, { h: 403 }, mm)).toEqual(placeCard(up, { h: 403 }, mm));
		// autoPanDy 아래 판정도 같은 여유: 아래 끝에 딱 맞던 자리(14)는 below 20이면 아래가 안 된다
		const yEdge = mm.h - 30 - 403 - 12 - 14;
		const q = { x: 280, y: yEdge, tear: true, pinH: 50 };
		expect(placeCard(q, { h: 403 }, mm).cls).toBe('down');
		expect(autoPanDy(q, { h: 403 }, mm, true)).toBe(0);
		expect(placeCard({ ...q, below: 20 }, { h: 403 }, mm).cls).not.toBe('down');
	});
});
