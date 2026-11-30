import { describe, expect, it } from 'vitest';
import { autoPanDy, CARD_W, nearestInDirection, panDelta, placeCard, type Box } from './geometry';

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

	/*
	 * Nit-G 속성 시험. 기준(base) = ctl 없이 부른 같은 함수 = 43545acf geometry.ts와 같은 계산
	 * (ctl이 없으면 rightGap 12, autoPan 오른쪽 여백 8 — 43545acf 그대로).
	 * 실제 PC 지도 크기(리뷰 실측): 1024×700 → 415×468, 1280×720 → 565×488, 1040×900 → 425×640. 카드 높이 399.
	 */
	// 고정 시드. 기본 500건(공유 스위트 부담 최소), MOWA_FUZZ_N=2000 등으로 늘려 돌릴 수 있다
	const FUZZ_N = Number(process.env.MOWA_FUZZ_N) || 500;
	type M = { w: number; h: number; top: number; ctl?: typeof ctl };
	type Pin = { x: number; y: number; tear: boolean; pinH: number };
	const pinBox = (q: Pin) =>
		q.tear
			? { l: q.x - 20, r: q.x + 20, t: q.y - q.pinH * 1.14, b: q.y }
			: { l: q.x - 16, r: q.x + 16, t: q.y - 16, b: q.y + 16 };
	const overlap = (
		a: { l: number; r: number; t: number; b: number },
		c: { l: number; r: number; t: number; b: number }
	) => a.l < c.r && a.r > c.l && a.t < c.b && a.b > c.t;
	/** 앱과 같은 순서: 자동 팬 → 그 자리에서 카드 배치 */
	const settle = (q: Pin, ch: number, m: M) => {
		const dy = autoPanDy(q, { h: ch }, m, true);
		const q2 = { ...q, y: q.y + dy };
		const p = placeCard(q2, { h: ch }, m);
		const box = { l: p.left, t: p.top, r: p.left + CARD_W, b: p.top + ch };
		const zone = m.ctl ? { l: m.w - m.ctl.w, r: m.w, t: 0, b: m.ctl.bottom } : null;
		return {
			dy,
			p,
			coversPin: overlap(box, pinBox(q2)),
			hitsCtl: !!zone && overlap(box, zone),
			counterOk: p.top >= m.top
		};
	};
	/** 왼쪽·오른쪽 어디에도 핀을 비켜 둘 가로 자리가 없음(이때만 가림 허용 — 짧은 지도, Info-1 범위 밖) */
	const noSideRoom = (q: Pin, m: M) => {
		const half = q.tear ? 20 : 16;
		return q.x + half + 14 + CARD_W > m.w - 8 && q.x - half - 14 - CARD_W < 8;
	};
	const REAL: Array<[string, M]> = [
		['1024×700', { w: 415, h: 468, top: 64, ctl }],
		['1280×720', { w: 565, h: 488, top: 64, ctl }],
		['1040×900', { w: 425, h: 640, top: 64, ctl }]
	];
	function* grid(m: M) {
		for (let x = 8; x <= m.w - 8; x += 4)
			for (let y = m.top; y <= m.h - 8; y += 8)
				for (const tear of [true, false]) yield { x, y, tear, pinH: tear ? 43 : 0 };
	}
	function check(q: Pin, ch: number, m: M) {
		const base = { w: m.w, h: m.h, top: m.top };
		const n = settle(q, ch, m);
		const b0 = settle(q, ch, base);
		// 자동 팬은 43545acf와 같다 · 카운터를 안 가림
		// · 핀 가림은 비켜 둘 가로 자리가 아예 없을 때만, 그리고 43545acf도 똑같이 가릴 때만
		// · 남은 컨트롤 겹침은 43545acf와 같은 자리일 때만(핀을 가리지 않으려고 고른 예전 자리)
		const ok =
			n.dy === b0.dy &&
			n.counterOk &&
			(!n.coversPin || (noSideRoom({ ...q, y: q.y + n.dy }, m) && b0.coversPin)) &&
			(!n.hitsCtl || JSON.stringify(n.p) === JSON.stringify(b0.p));
		if (!ok) expect.fail(JSON.stringify({ m, q, ch, n, base: b0 }));
		return { n, b0 };
	}

	it('Nit-G: 자동 팬 뒤 카드는 핀을 가리지 않는다 — 실제 PC 지도 3크기, 핀 x 전 구간(8…w−8), 팬 경우 포함', () => {
		let cases = 0;
		let panned = 0;
		for (const [, m] of REAL)
			for (const q of grid(m)) {
				const { n } = check(q, 399, m);
				cases++;
				if (n.dy !== 0) panned++;
			}
		expect(cases).toBeGreaterThan(5000);
		expect(panned).toBeGreaterThan(100);
	});

	it(`Nit-G: 무작위 지도·카드·핀(고정 시드 ${FUZZ_N}건)에서도 같은 속성`, () => {
		let seed = 11;
		let panned = 0;
		const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
		for (let i = 0; i < FUZZ_N; i++) {
			const w = 415 + Math.round(rnd() * 685);
			const h = 400 + Math.round(rnd() * 500);
			const top = 56 + Math.round(rnd() * 20);
			const m = { w, h, top, ctl: { w: 60, bottom: 110 + Math.round(rnd() * 55) } };
			const tear = rnd() < 0.6;
			const q = {
				x: 8 + rnd() * (w - 16),
				y: top + rnd() * (h - top - 8),
				tear,
				pinH: tear ? 43 : 0
			};
			if (check(q, 160 + Math.round(rnd() * 260), m).n.dy !== 0) panned++;
		}
		expect(panned).toBeGreaterThan(0);
	});

	it('Nit-G: 핀 가림·컨트롤 겹침 수는 43545acf 이하, 1040×900은 핀 가림 0', () => {
		const counts: Record<string, { pin: number; basePin: number; ctl: number; baseCtl: number }> =
			{};
		for (const [name, m] of REAL) {
			const c = { pin: 0, basePin: 0, ctl: 0, baseCtl: 0 };
			const zone = { l: m.w - ctl.w, r: m.w, t: 0, b: ctl.bottom };
			for (const q of grid(m)) {
				const { n, b0 } = check(q, 399, m);
				if (n.coversPin) c.pin++;
				if (b0.coversPin) c.basePin++;
				if (n.hitsCtl) c.ctl++;
				const bb = { l: b0.p.left, t: b0.p.top, r: b0.p.left + CARD_W, b: b0.p.top + 399 };
				if (overlap(bb, zone)) c.baseCtl++;
			}
			counts[name] = c;
			expect(c.pin, name).toBeLessThanOrEqual(c.basePin);
			expect(c.ctl, name).toBeLessThanOrEqual(c.baseCtl);
		}
		// 1040×900: 핀 가림 0. 남은 컨트롤 겹침은 핀이 지도 오른쪽 끝 30px 안일 때의 왼쪽 자리뿐(43545acf와 같은 자리, 위 check가 보장)
		expect(counts['1040×900'].pin).toBe(0);
		expect(counts['1040×900'].ctl).toBeLessThan(counts['1040×900'].baseCtl / 20);
	});
});
