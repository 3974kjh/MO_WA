/**
 * 지도 위 화면 기하(순수 함수) — 시안 v1.7.8 shared/realestate-map.js 의 방향키 이동·카드 자리·자동 이동을 옮김.
 * DOM·SDK에 기대지 않아 단독으로 시험한다.
 */

export type Dir = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
export interface Box {
	left: number;
	top: number;
	width: number;
	height: number;
}

const DIRS: Record<Dir, readonly [number, number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1]
};

export const isDir = (k: string): k is Dir => k in DIRS;

/**
 * 현재 핀에서 그 방향으로 가장 가까운 이웃의 인덱스(없으면 -1).
 * 방향 쪽으로 4px 넘게 떨어져 있고 옆으로 벗어난 정도가 진행 거리의 1.2배 이하인 것만 후보,
 * 점수 = 진행 거리 + 옆 거리 × 1.5.
 */
export function nearestInDirection(boxes: readonly Box[], from: number, dir: Dir): number {
	const f = boxes[from];
	if (!f) return -1;
	const [ux, uy] = DIRS[dir];
	const cx = f.left + f.width / 2;
	const cy = f.top + f.height / 2;
	let best = -1;
	let bs = Infinity;
	boxes.forEach((b, i) => {
		if (i === from) return;
		const dx = b.left + b.width / 2 - cx;
		const dy = b.top + b.height / 2 - cy;
		const along = dx * ux + dy * uy;
		const perp = Math.abs(dx * uy - dy * ux);
		if (along <= 4 || perp > along * 1.2) return;
		const s = along + perp * 1.5;
		if (s < bs) {
			bs = s;
			best = i;
		}
	});
	return best;
}

/** Shift+방향키로 지도를 미는 픽셀(중심이 방향으로 120px). */
export function panDelta(dir: Dir, step = 120): { x: number; y: number } {
	const [ux, uy] = DIRS[dir];
	return { x: ux * step, y: uy * step };
}

export const CARD_W = 328;

export interface PinGeom {
	/** 지도 상자 기준 핀 위치: 물방울은 뾰족한 끝, 그 밖은 중심 */
	x: number;
	y: number;
	tear: boolean;
	/** 물방울 핀 높이(최우선 50, 일반 43), 그 밖은 0 */
	pinH: number;
	/** 선택 핀 이름표 높이(핀 버튼 아래 1px에 붙음). 있으면 시트가 가리지 않게 시트 위 자리에 넣는다(tip4 리뷰 L-1) */
	labH?: number;
	/**
	 * 핀 끝 아래로 더 비울 높이(px, 끝 y 기준). 선택 핀이 같은 자리에 남은 묶음 원(겹친 단지에서 고른 단지) 위에 있으면
	 * 그 원의 아래 끝까지 — 아래 자리 카드가 원을 가리지 않게(후속 4 묶음 가림 스윕). 없으면 핀 모양 기본값
	 */
	below?: number;
}

export interface CardPlace {
	/** dock: 좁은 지도의 하단 도킹 시트(F3-3, left·top 안 씀) */
	cls: 'up' | 'down' | 'l' | 'r' | 'dock';
	left: number;
	top: number;
	ax?: number;
	ay?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * 옆 자리 화살표(세로 위치 ay)가 카드 위·아래 끝에서 떨어져야 하는 거리: 카드 모서리 반경(tokens --radius-md 12px) + 12px.
 * 화살표는 핀 중심 y를 따라가고(디자이너 Nit-H), 이 범위를 벗어나면 autoPanDy가 핀을 범위 안으로 민다.
 */
export const ARROW_INSET = 24;

/**
 * 데스크톱(≥1024) 카드 자리: 위 → 아래 → 오른쪽 → 왼쪽 순으로 들어가는 곳에 화살표와 함께 놓는다.
 * map.top: 카드 윗변 최소값(기본 8). 지도 왼쪽 위 '단지 n곳 표시 중' 카운터를 가리지 않게 그 높이를 더해 넘긴다.
 * map.ctl: 오른쪽 위 확대·축소·전체 보기 컨트롤 자리(컨트롤 폭 + 8px 여백, 지도 오른쪽 끝에서 잰 폭 w와 아래 끝 bottom).
 *   카드가 그 높이에 걸치면 그 폭만큼 왼쪽으로 비켜 놓는다(디자이너 규칙, 리뷰 Info-1). 위·아래 자리는 핀과 겹치지 않으므로
 *   가로로만 비켜도 핀·카운터를 가리지 않는다(§25). 옆 자리는 핀을 가리지 않는 것이 우선이라, ctl 없이 계산한
 *   43545acf 자리보다 핀을 더 가리는 일은 없다(리뷰 Nit-G).
 * map.cnt: 카운터 상자 폭. 핀이 카운터 줄에 있어(y < map.top) 아래 카드 윗변이 map.top보다 위면, 카드가 카운터 폭에
 *   걸칠 때 ① 카운터 오른쪽으로 옮겨(핀이 여전히 화살표 범위 안이면) ② 아니면 카운터 아래(map.top)로 내린다.
 *   어느 쪽도 안 되면 예전 자리(리뷰 Info-3).
 */
export interface CtlZone {
	w: number;
	bottom: number;
}
/** 왼쪽 위 카운터 상자의 오른쪽 끝(+8px 여백, 지도 왼쪽에서 잰 px). 아래 끝은 map.top − 8 */
export interface CounterBox {
	right: number;
}
type MapGeom = { w: number; h: number; top?: number; ctl?: CtlZone; cnt?: CounterBox };
/** 카드 세로 범위 [top, top+h]가 컨트롤 자리 높이에 걸치면 오른쪽에서 비울 폭, 아니면 12(기본 여백) */
const rightGap = (top: number, h: number, ctl?: CtlZone) =>
	ctl && top < ctl.bottom && top + h > 0 ? Math.max(12, ctl.w) : 12;

export function placeCard(pin: PinGeom, card: { h: number }, map: MapGeom): CardPlace {
	const top0 = map.top ?? 8;
	const w = CARD_W;
	const { x, y, tear, pinH } = pin;
	const half = tear ? 20 : 16;
	const tipTop = y - (tear ? pinH * 1.14 + 4 : 16);
	const tipBot = y + Math.max(tear ? 2 : 14, pin.below ?? 0);
	const h = card.h;
	if (tipTop - 12 - h >= top0) {
		const top = tipTop - 12 - h;
		const left = clamp(x - w / 2, 12, Math.max(12, map.w - w - rightGap(top, h, map.ctl)));
		return { cls: 'up', left, top, ax: clamp(x - left, 22, w - 22) };
	}
	if (tipBot + 12 + h <= map.h - 30) {
		const top = tipBot + 12;
		const maxLeft = (t: number) => Math.max(12, map.w - w - rightGap(t, h, map.ctl));
		const left = clamp(x - w / 2, 12, maxLeft(top));
		const down = (l: number, t: number): CardPlace => ({
			cls: 'down',
			left: l,
			top: t,
			ax: clamp(x - l, 22, w - 22)
		});
		// 카운터 줄의 핀(Info-3): 카드가 카운터 상자(폭 포함)에 걸치면 비킨다
		if (map.cnt && top < top0 && left < map.cnt.right) {
			const l2 = map.cnt.right;
			if (l2 <= maxLeft(top) && x - l2 >= 22) return down(l2, top);
			if (top0 + h <= map.h - 30) return down(left, top0);
		}
		return down(left, top);
	}
	const cy = y - (tear ? pinH / 2 : 0);
	const top = clamp(cy - h / 2, top0, Math.max(top0, map.h - h - 34));
	// 화살표는 핀 중심 y를 따라가고 모서리 반경 + 12 안쪽으로만(Nit-H)
	const ayOf = (t: number) => clamp(cy - t, ARROW_INSET, h - ARROW_INSET);
	const ay = ayOf(top);
	const rLeft = x + half + 14;
	const lLeft = x - half - 14 - w;
	// 오른쪽이 지도 안(여백 8)에 들어가는가 — 43545acf와 같은 판정
	if (rLeft + w > map.w - 8) return { cls: 'l', left: Math.max(8, lLeft), top, ay };
	const zoned = rightGap(top, h, map.ctl) > 12;
	if (!zoned || rLeft + w <= map.w - map.ctl!.w) return { cls: 'r', left: rLeft, top, ay };
	// 오른쪽이 컨트롤 자리 때문에만 안 될 때(§25: 핀을 가리지 않음 > 컨트롤을 피함, 리뷰 Nit-G)
	// ① 왼쪽이 온전히 들어가면(핀을 안 가림) 왼쪽
	if (lLeft >= 8) return { cls: 'l', left: lLeft, top, ay };
	// ② 오른쪽을 컨트롤 자리 아래로 내려서 들어가면 그 자리
	const top2 = Math.max(top, map.ctl!.bottom);
	if (top2 + h <= map.h - 34) return { cls: 'r', left: rLeft, top: top2, ay: ayOf(top2) };
	// ③ 그래도 안 되면 예전 오른쪽 자리(컨트롤에 걸치는 편이 핀을 가리는 것보다 낫다)
	return { cls: 'r', left: rLeft, top, ay };
}

/**
 * 카드가 핀을 가리거나 지도 밖으로 나가면 지도를 얼마나 아래(+)·위(−)로 밀어야 하는지(핀의 화면 이동량, px).
 * pc: 4방향 어디에도 안 들어갈 때 밀고, 옆 자리인데 핀 중심이 화살표 범위(카드 위·아래 끝에서 ARROW_INSET 안쪽) 밖이면
 *   핀을 그 범위 안으로 민다(Nit-H). 태블릿(카드가 지도 아래에 붙음)은 핀이 카드 위로 오게 민다.
 */
export function autoPanDy(pin: PinGeom, card: { h: number }, map: MapGeom, pc: boolean): number {
	const { x, y, pinH, tear } = pin;
	const h = card.h;
	if (pc) {
		const top0 = map.top ?? 8;
		// 위쪽 판정은 placeCard와 같은 핀 끝(tipTop) 기준: 동그라미·마름모 핀은 중심 −16, 카드 간격 12
		const offTop = tear ? pinH * 1.14 + 18 : 28;
		const up = y - offTop - h >= top0;
		const down = y + Math.max(14, pin.below ?? 0) + 12 + h <= map.h - 30;
		// 오른쪽 판정은 43545acf와 같다(여백 8). 컨트롤 자리에 걸리면 placeCard가 왼쪽·컨트롤 아래·예전 자리 순으로
		// 핀을 가리지 않는 자리를 고르므로 지도를 밀 필요가 없다(리뷰 Nit-G: 미는 바람에 핀을 가리던 경우 제거)
		const sideR = x + 34 + CARD_W <= map.w - 8;
		const sideL = x - 34 - CARD_W >= 8;
		// 어디에도 안 들어가면 위 자리가 나도록 미는 목표 y(43545acf와 같다). 이 목표는 지금 y와 무관해 다시 불러도 같다
		const yT = up || down || sideR || sideL ? y : Math.min(map.h - 40, top0 - 8 + offTop + h + 12);
		// 옆 자리 화살표 범위(Nit-H): 카드 윗변이 고정된 경우(카운터·컨트롤 아래·지도 아래 끝에 걸림)만 벗어날 수 있다.
		// 핀 중심을 [윗변 + INSET, 아랫변 − INSET]로 옮기면 같은 자리에서 화살표가 핀 중심을 가리킨다(다시 부르면 0)
		const p = placeCard({ ...pin, y: yT }, card, map);
		if (p.cls !== 'l' && p.cls !== 'r') return yT - y;
		const cy = yT - (tear ? pinH / 2 : 0);
		const lo = p.top + ARROW_INSET;
		const hi = p.top + h - ARROW_INSET;
		if (hi < lo) return yT - y; // 카드가 너무 낮음 — 맞출 범위가 없다
		return yT + clamp(cy, lo, hi) - cy - y;
	}
	const lim = map.h - (h + 34) - 16 - 26;
	let dy = 0;
	if (y > lim) dy = lim - y;
	if (y + dy - pinH < 64) dy = 64 + pinH - y;
	return dy;
}

/**
 * 좁은 지도의 '지도 하단 도킹 시트'(디자이너 F3-3). 세 번째 카드 형태 대신 카드 내용을 지도 안 아래에 붙여 보인다.
 * 판정 ①(디자이너 식): 지도 폭 < 320 + (핀 폭/2 + 16) × 2.
 * 판정 ②(식의 뜻 '좌우 어디에도 카드 폭 + 핀 여백이 안 들어감'을 핀 자리마다): 자동 팬 뒤 옆 자리 카드가 핀을 가리면.
 *   실측 PC 지도(415·565 폭)는 ①에 안 걸리지만 ②가 예전 '핀 가림' 자리(1024 42곳·1280 14곳)를 모두 넘겨받는다.
 */
export const DOCK_CARD_W = 320;
const pinHalf = (tear: boolean) => (tear ? 20 : 16);
/** 카드 자리가 핀 몸통(물방울: 폭 40·높이 pinH×1.14, 동그라미·마름모: 32×32)과 겹치는가 */
export function coversPin(p: CardPlace, h: number, pin: PinGeom): boolean {
	const half = pinHalf(pin.tear);
	const pt = pin.tear ? pin.y - pin.pinH * 1.14 : pin.y - 16;
	const pb = pin.tear ? pin.y : pin.y + 16;
	return p.left < pin.x + half && p.left + CARD_W > pin.x - half && p.top < pb && p.top + h > pt;
}
export function shouldDock(pin: PinGeom, card: { h: number }, map: MapGeom): boolean {
	if (map.w < DOCK_CARD_W + (pinHalf(pin.tear) + 16) * 2) return true;
	const q = { ...pin, y: pin.y + autoPanDy(pin, card, map, true) };
	const p = placeCard(q, card, map);
	// 판정 ③(§25 보충 5 (5)): 어느 자리든 카드가 줌·전체 보기 컨트롤에 걸리면(placeCard 마지막 대안) 시트로
	return (
		((p.cls === 'l' || p.cls === 'r') && coversPin(p, card.h, q)) || cardHitsCtl(p, card.h, map)
	);
}

/**
 * 겹친 단지 목록 카드(묶음 원 앵커)를 시트로 보낼까(후속 4 묶음 가림 스윕). 좁은·낮은 PC 지도에서는 목록 카드가 어느 자리에도
 * 들어가지 않아 옆 자리로 밀려 묶음 원을 덮거나(1024×700 30/49) 줌·전체 보기 버튼에 걸렸다(6/49). 단지 카드와 같은 규칙:
 * 판정 ①(지도 폭) · 자동 팬 뒤 자리 카드가 묶음 원(반지름 r)을 덮거나 · 컨트롤에 걸리면 시트.
 */
export function stackShouldDock(pin: PinGeom, card: { h: number }, map: MapGeom, r = 20): boolean {
	if (map.w < DOCK_CARD_W + (r + 16) * 2) return true;
	const y = pin.y + autoPanDy(pin, card, map, true);
	const p = placeCard({ ...pin, y }, card, map);
	return (
		rectsOverlap(
			{ left: p.left, top: p.top, right: p.left + CARD_W, bottom: p.top + card.h },
			{ left: pin.x - r, top: y - r, right: pin.x + r, bottom: y + r }
		) || cardHitsCtl(p, card.h, map)
	);
}

/** 지도 상자 기준 사각형 */
export interface Rect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}
/** 두 사각형이 1px이라도 겹치는가(맞닿기만 하면 아님) */
export const rectsOverlap = (a: Rect, b: Rect) =>
	a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
/**
 * 앵커 카드가 오른쪽 위 줌·전체 보기 버튼 자리(CtlZone에서 +8 여백을 뺀 실제 버튼 범위)에 걸치는가(§25 보충 5 (5)).
 * 시트(dock)는 컨트롤 아래에 놓이므로(dockMaxH reserveTop) 해당 없음
 */
export function cardHitsCtl(p: CardPlace, h: number, map: MapGeom): boolean {
	if (p.cls === 'dock' || !map.ctl) return false;
	const zone = { left: map.w - map.ctl.w + 8, top: 0, right: map.w, bottom: map.ctl.bottom - 8 };
	return rectsOverlap(
		{ left: p.left, top: p.top, right: p.left + CARD_W, bottom: p.top + h },
		zone
	);
}
/** 시트 아래 여백: 지도 하단 로고·저작권 표기를 가리지 않게 태블릿 카드와 같은 34px(디자이너 §25 보충 2 (d)) */
export const DOCK_GAP = 34;
/** 시트 가운데(스크롤) 본문의 최소 높이(후속 3 리뷰 L-1: 낮은 PC 지도에서 본문이 39px까지 눌리던 것) */
export const DOCK_BODY_MIN = 120;
/**
 * 시트 본문 최소 높이 — 지도 카드가 접힌 시세 한 줄(B13 SPARK_COMPACT_BLOCK = 칸 28 + 위 간격 10)을 품을 때(B10 L-2).
 * 짧은 화면(1280×≤900)에서 시세 줄이 120px 본문 아래로 밀려 가려지지 않게 그만큼 올린다.
 */
export const SPARK_COMPACT_BLOCK = 38;
export const DOCK_BODY_MIN_SPARK = DOCK_BODY_MIN + SPARK_COMPACT_BLOCK;
/**
 * 시트 최대 높이: 지도 높이의 55%(최소 200). 고정 부분(chrome = 머리·둘째 줄·하단·여백)을 빼고 본문이
 * DOCK_BODY_MIN보다 작으면 그만큼 올린다. 단 위쪽 카운터·줌 컨트롤(아래 끝 + 8)은 가리지 않는다(그쪽이 우선).
 * reserveTop = max(카운터 아래 끝, 컨트롤 아래 끝) + 8. 시트는 지도 아래 끝에서 DOCK_GAP 위에 붙는다
 */
export function dockMaxH(
	mapH: number,
	reserveTop = 0,
	chrome = 0,
	bodyMin = DOCK_BODY_MIN
): number {
	const want = Math.max(200, Math.round(mapH * 0.55), chrome + bodyMin);
	return Math.max(0, Math.min(want, mapH - DOCK_GAP - reserveTop));
}
/** 상한까지 올려도 본문이 DOCK_BODY_MIN보다 작은가 — 그러면 하단 링크 줄을 본문 안으로 옮긴다(L-1) */
export const dockBodyShort = (maxH: number, chrome: number, bodyMin = DOCK_BODY_MIN) =>
	maxH - chrome < bodyMin;
/**
 * 시트에서 접힌 시세 줄을 뺄까(B13 리뷰 L-4) — 상한까지 올려도 본문이 모자란 낮은 지도(1280×800·720 등).
 * overflow = 본문 scrollHeight − clientHeight. 시세 줄만 밀려난 경우(넘침 ≤ 그 줄 높이)나 본문이 DOCK_BODY_MIN보다
 * 눌린 경우에만 뺀다. 넘침이 그보다 크고 본문이 넉넉하면(긴 상세) 줄은 스크롤로 닿으니 그대로 둔다.
 */
export const dockSparkFold = (overflow: number, bodyH: number) =>
	overflow > 1 && (overflow <= SPARK_COMPACT_BLOCK + 1 || bodyH < DOCK_BODY_MIN);
/** 핀 터치 영역(버튼 폭 44px) — 컨트롤·카운터와의 간격 기준(디자이너 §25 보충 4 (a)) */
export const TOUCH = 44;
/** 핀 터치 영역과 카운터·줌·전체 보기 사이 최소 간격. CtlZone·CounterBox·map.top이 이미 이 8px을 품고 있다 */
export const TOUCH_CLEAR = 8;
/**
 * 선택 핀의 터치 영역(지도 상자 기준). 가로는 버튼 폭 44, 세로는 물방울이면 끝에서 위로
 * max(44, 선택 확대 몸통 pinH×1.14)(버튼 52·48보다 크거나 같다), 그 밖은 중심 ±22
 */
export function touchBox(pin: PinGeom): {
	left: number;
	right: number;
	top: number;
	bottom: number;
} {
	const h = TOUCH / 2;
	if (pin.tear) {
		const th = Math.max(TOUCH, pin.pinH * 1.14);
		return { left: pin.x - h, right: pin.x + h, top: pin.y - th, bottom: pin.y };
	}
	return { left: pin.x - h, right: pin.x + h, top: pin.y - h, bottom: pin.y + h };
}
/** 터치 영역이 카운터 자리(폭 cnt.right·아래 map.top)·컨트롤 자리(ctl.w·ctl.bottom)에 걸리는가(둘 다 +8 여백 포함) */
export function touchHits(pin: PinGeom, map: MapGeom): { cnt: boolean; ctl: boolean } {
	const t = touchBox(pin);
	return {
		cnt: !!map.cnt && t.left < map.cnt.right && t.top < (map.top ?? 8),
		ctl: !!map.ctl && t.right > map.w - map.ctl.w && t.top < map.ctl.bottom
	};
}
/**
 * F4-1: 컨트롤 줄의 오른쪽 끝 핀이 설 수 있는 가장 오른쪽 중심 x =
 * 지도 폭 − (컨트롤 폭 = 지도 오른쪽 끝에서 컨트롤 왼쪽 끝까지, ctl.w − 8) − 핀 폭/2 − 16
 */
export function ctlRowMaxX(pin: PinGeom, map: MapGeom): number {
	return map.w - ((map.ctl?.w ?? TOUCH_CLEAR) - TOUCH_CLEAR) - pinHalf(pin.tear) - 16;
}
/**
 * 선택 핀이 카운터·줌·전체 보기 밑에 깔리지 않게 지도를 미는 양(핀의 화면 이동량, px).
 * - 터치 영역이 컨트롤 줄(아래 끝 ctl.bottom 위)에 있고 중심이 ctlRowMaxX보다 오른쪽이면 가로로 그 x까지(F4-1).
 * - 그다음 터치 영역이 카운터 자리에 걸리면 카운터 오른쪽(+22)과 카운터 아래(map.top) 중 덜 움직이는 쪽.
 *   오른쪽으로 옮긴 자리가 컨트롤 줄 한도를 넘으면 아래로.
 * 결과 자리에서 다시 부르면 0(멱등).
 */
export function clearPan(pin: PinGeom, map: MapGeom): { x: number; y: number } {
	const top0 = map.top ?? 8;
	let x = pin.x;
	let y = pin.y;
	const inCtlRows = () => !!map.ctl && touchBox({ ...pin, x, y }).top < map.ctl.bottom;
	if (inCtlRows()) x = Math.min(x, ctlRowMaxX(pin, map));
	if (touchHits({ ...pin, x, y }, map).cnt) {
		const t = touchBox({ ...pin, x, y });
		const right = map.cnt!.right + TOUCH / 2 - x;
		const down = top0 - t.top;
		const rx = x + right;
		const rOk = !inCtlRows() || rx <= ctlRowMaxX(pin, map);
		if (rOk && right <= down && rx + TOUCH / 2 <= map.w) x = rx;
		else {
			y += down;
			if (inCtlRows()) x = Math.min(x, ctlRowMaxX(pin, map));
		}
	}
	return { x: outward(x - pin.x), y: outward(y - pin.y) };
}
/** 비키는 이동량을 정수로: 0에서 먼 쪽으로 올림(반올림하면 0.5px 모자라 여백 8에 걸릴 수 있다) */
const outward = (v: number) =>
	v > 1e-6 ? Math.ceil(v - 1e-6) : v < -1e-6 ? -Math.ceil(-v - 1e-6) : 0;
/**
 * PC 앵커 카드를 열 때 지도를 미는 전체 양: 먼저 카운터·컨트롤을 비키고(clearPan), 그 자리에서 카드 자리용 세로 이동
 * (autoPanDy: 4방향이 모두 안 되거나 옆 화살표 범위 밖), 그 결과가 다시 카운터·컨트롤에 걸리면 한 번 더 비킨다.
 */
export function anchoredPan(
	pin: PinGeom,
	card: { h: number },
	map: MapGeom
): { x: number; y: number } {
	const c = prePan(pin, map);
	const q = { ...pin, x: pin.x + c.x, y: pin.y + c.y };
	const dy = autoPanDy(q, card, map, true);
	const q2 = { ...q, y: q.y + dy };
	const c2 = clearPan(q2, map);
	return { x: c.x + c2.x, y: c.y + dy + c2.y };
}
/**
 * 후속 3 리뷰 Info-1: 지도 끝에 걸친 선택 핀의 터치 영역(44)을 지도 안으로 — 위(top ≥ 0)·좌우(0 … w). 시트 경로(dockPanBy)와 같은 규칙.
 * 아래 끝은 카드 자리 규칙(autoPanDy)이 맡는다. 이미 안이면 0(멱등). anchoredPan은 맨 앞(prePan)에서 한 번 — 그 뒤 세로 이동·비키기는
 * 터치 영역을 지도 밖으로 내보내지 않는다(geometry.spec 끝 구간 스윕)
 */
export function insidePan(pin: PinGeom, map: { w: number }): { x: number; y: number } {
	const t = touchBox(pin);
	const x = t.left < 0 ? -t.left : t.right > map.w ? map.w - t.right : 0;
	return { x: outward(x), y: outward(t.top < 0 ? -t.top : 0) };
}
/** 앵커 카드 판정 전에 먼저 미는 양: 터치 영역을 지도 안으로(Info-1) → 카운터·컨트롤 비키기(clearPan). 카드 높이와 무관 */
export function prePan(pin: PinGeom, map: MapGeom): { x: number; y: number } {
	const i = insidePan(pin, map);
	const p = { ...pin, x: pin.x + i.x, y: pin.y + i.y };
	const c = clearPan(p, map);
	return { x: i.x + c.x, y: i.y + c.y };
}
/**
 * 시트가 열리면 선택 핀을 미는 양(px, +는 오른쪽·아래로). 핀 터치 영역을 시트 위 남은 영역의 세로 가운데에 두되,
 * 위쪽 카운터('단지 n곳 표시 중')·줌 컨트롤 자리(+8 여백) 밑으로는 넣지 않는다(F3-4 리뷰 L-1, §25 보충 4 (a)).
 * - 핀 가로 자리(터치 폭 44)에 걸린 것(카운터: x − 22 < cnt.right, 아래 끝 map.top / 컨트롤: x + 22 > w − ctl.w
 *   또는 F4-1 한도 x > ctlRowMaxX, 아래 끝 ctl.bottom)의 아래 끝부터 시트 윗변(h − DOCK_GAP − 시트)까지 가운데로. 그 구간이 터치 영역보다 낮으면
 * - 카운터와 컨트롤 사이 빈 가로 자리(오른쪽 한도는 F4-1 ctlRowMaxX)로 가장 가깝게 옮기고 그 자리의 위부터 가운데로.
 * - 빈 가로 자리도 없으면 [max(위 예약), 시트 윗변]의 가운데(가릴 수밖에 없음).
 * 이름표(pin.labH)가 있으면 먼저 그 아래 끝(+4)까지를 범위로 잡고, 어디에도 안 들어가면 터치 영역만으로 다시 한다.
 */
export function dockPanBy(
	pin: PinGeom,
	sheetH: number,
	map: { w: number; h: number; top?: number; ctl?: CtlZone; cnt?: CounterBox }
): { x: number; y: number } {
	const half = TOUCH / 2;
	const t = touchBox(pin);
	// 이름표 아래 끝(핀 버튼 아래 + 1 + 높이) + 시트와 간격 4 — 이름표가 있으면 그것까지 시트 위에(tip4 리뷰 L-1)
	const labBottom = pin.labH
		? (pin.tear ? pin.y : pin.y + half) + 1 + pin.labH + DOCK_LAB_GAP
		: -Infinity;
	const bottom = map.h - DOCK_GAP - sheetH;
	const cntTop = map.cnt ? (map.top ?? 8) : 8;
	const topAt = (x: number) =>
		Math.max(
			8,
			map.cnt && x - half < map.cnt.right ? cntTop : 0,
			map.ctl && (x + half > map.w - map.ctl.w || x > ctlRowMaxX(pin, map)) ? map.ctl.bottom : 0
		);
	const lo = (map.cnt?.right ?? 8) + half;
	const hi = Math.min(map.w - (map.ctl?.w ?? 8) - half, ctlRowMaxX(pin, map));
	/** 세로 범위 [top, bot](핀 y 기준 오프셋)을 남은 영역 가운데에 — 제 가로 자리, 안 되면 빈 가로 자리로 */
	const fit = (top: number, bot: number) => {
		const spanH = bot - top;
		const centre = (x: number, t0: number) => ({
			x: outward(x - pin.x),
			y: Math.round((t0 + bottom) / 2 - (top + bot) / 2 - pin.y) || 0
		});
		// 제 가로 자리 — 지도 끝에 걸친 핀은 터치 영역이 지도 안에 들어오게만 안쪽으로(핀은 늘 다 보임, §25 보충 5)
		const px = Math.min(map.w - half, Math.max(half, pin.x));
		const here = topAt(px);
		if (bottom - here >= spanH) return centre(px, here);
		if (lo <= hi) {
			const nx = Math.min(hi, Math.max(lo, pin.x));
			const tp = topAt(nx);
			if (bottom - tp >= spanH) return centre(nx, tp);
		}
		return null;
	};
	// ① 터치 영역 + 이름표 ② (자리가 모자라면) 터치 영역만 — 핀 자체가 늘 우선 ③ 위 예약 아래 가운데(가릴 수밖에 없음)
	const withLab = fit(t.top - pin.y, Math.max(t.bottom, labBottom) - pin.y);
	if (withLab) return withLab;
	const only = fit(t.top - pin.y, t.bottom - pin.y);
	if (only) return only;
	const t0 = Math.max(cntTop, map.ctl?.bottom ?? 8);
	return { x: 0, y: Math.round((t0 + bottom) / 2 - (t.top + t.bottom) / 2) || 0 };
}
/** 시트 위로 올린 이름표와 시트 윗변 사이 간격 */
export const DOCK_LAB_GAP = 4;
/**
 * 선택 핀 이름표(핀 아래 가운데)가 지도 밖으로 잘리거나 카운터·컨트롤 밑에 깔리지 않게 가로로 옮길 양
 * (F4-1 '라벨도 지도 안에 온전히'). 들어갈 가로 구간 [lo, hi]는 지도 안 여백 8, 이름표가 카운터 줄(map.top 위)이면
 * 카운터 오른쪽(cnt.right), 컨트롤 줄(ctl.bottom 위)이면 컨트롤 자리 왼쪽(w − ctl.w) — 둘 다 +8 여백 포함.
 * 이름표가 구간보다 길면 그 폭으로 줄이고(말줄임) 구간에 맞춘다.
 */
export function labelFit(
	cx: number,
	w: number,
	lab: { top: number; mapW: number; map?: MapGeom },
	margin = 8
): { dx: number; maxW: number | null } {
	const m = lab.map;
	const lo = Math.max(margin, m?.cnt && lab.top < (m.top ?? 8) ? m.cnt.right : 0);
	const hi = Math.min(
		lab.mapW - margin,
		m?.ctl && lab.top < m.ctl.bottom ? lab.mapW - m.ctl.w : Infinity
	);
	const room = hi - lo;
	// 정수 이동(0에서 먼 쪽 올림)이 반대쪽 끝을 넘지 않게 1px 덜
	const maxW = w > room ? Math.max(0, Math.floor(room) - 1) : null;
	const lw = maxW ?? w;
	const left = cx - lw / 2;
	let dx = 0;
	if (left < lo) dx = lo - left;
	else if (left + lw > hi) dx = hi - (left + lw);
	return { dx: outward(dx), maxW };
}
/**
 * 선택 핀 이름표를 보일까(§25 보충 5 (1)·(2)). 하나라도 어기면 통째로 숨긴다 — 일부만 보이거나 엉뚱한 핀에 붙어 보이는 일 없이.
 * ① 핀 중심 x가 (안쪽으로 민 뒤) 이름표 가로 범위 안 ② 카드·시트와 1px도 겹치지 않음 ③ 다른 핀·묶음(점수 숫자가 든 몸통·원 전체)과 겹치지 않음.
 * 숨겨도 정보는 그대로다: 선택 핀에는 늘 카드나 시트가 떠 있고 그 제목이 같은 이름이다.
 */
export function labelShown(
	lab: Rect,
	cx: number,
	block: { card?: Rect | null; scores: readonly Rect[] }
) {
	if (cx < lab.left || cx > lab.right) return false;
	if (block.card && rectsOverlap(lab, block.card)) return false;
	return !block.scores.some((s) => rectsOverlap(lab, s));
}
/** 선택 핀 이름표 자리(§25 보충 6 (A)): 아래(기본) → 핀 위 → 왼쪽 → 오른쪽 */
export type LabSide = 'below' | 'above' | 'left' | 'right';
/** 핀 위·옆 자리에서 이름표와 핀 모양 사이 간격 */
export const LAB_GAP = 4;
/** 선택 받침(§25 보충 8, 28×10 · CSS bottom −6px)이 핀 버튼 아래 끝보다 아래로 나온 양 — 아래 이름표는 그 아래에서 시작(후속 4 리뷰 L-1) */
export const BASE_BELOW = 6;
/**
 * 선택 핀 이름표를 놓을 자리(§25 보충 6 (A), 다음 묶음 규칙). 아래(선택 받침 아래 끝 + 1px = 버튼 아래 BASE_BELOW + 1, 가로는 labelFit) → 핀 위(모양 위 LAB_GAP,
 * 가로는 labelFit) → 왼쪽 → 오른쪽(모양 옆 LAB_GAP, 세로는 모양 가운데, 줄이지 않음) 순서로 처음 맞는 자리. 모두 안 되면 null(숨김).
 * 맞는 자리 = 같은 충돌 규칙(§25 보충 5): 지도 안(좌우 여백 8, 위·아래 0 … h) · 카운터·컨트롤 자리(+8 여백)와 안 겹침 ·
 * 카드·시트와 1px도 안 겹침 · 다른 핀 몸통·묶음 원과 안 겹침 · 아래·위 자리는 핀 중심 x가 이름표 가로 범위 안(부분 라벨 금지).
 * o.cx 핀 버튼 가운데 x, o.btnBottom 버튼 아래 끝, o.body 선택 핀 모양(확대 포함) 상자, o.w·o.h 이름표 크기 — 모두 지도 상자 기준.
 */
export function labelPlace(
	o: { cx: number; btnBottom: number; body: Rect; w: number; h: number },
	env: { map: MapGeom; card?: Rect | null; scores: readonly Rect[] },
	margin = 8
): { side: LabSide; left: number; top: number; maxW: number | null } | null {
	const m = env.map;
	const zones: Rect[] = [];
	if (m.cnt) zones.push({ left: 0, top: 0, right: m.cnt.right, bottom: m.top ?? 8 });
	if (m.ctl) zones.push({ left: m.w - m.ctl.w, top: 0, right: m.w, bottom: m.ctl.bottom });
	const ok = (r: Rect, centreX: boolean) =>
		r.left >= margin - 0.5 &&
		r.right <= m.w - margin + 0.5 &&
		r.top >= 0 &&
		r.bottom <= m.h &&
		!zones.some((z) => rectsOverlap(r, z)) &&
		(!centreX || (o.cx >= r.left && o.cx <= r.right)) &&
		!(env.card && rectsOverlap(r, env.card)) &&
		!env.scores.some((s) => rectsOverlap(r, s));
	const vert = (side: 'below' | 'above', top: number) => {
		const f = labelFit(o.cx, o.w, { top, mapW: m.w, map: m }, margin);
		const lw = f.maxW ?? o.w;
		const left = o.cx - lw / 2 + f.dx;
		const r = { left, top, right: left + lw, bottom: top + o.h };
		return ok(r, true) ? { side, left, top, maxW: f.maxW } : null;
	};
	const side = (s: 'left' | 'right') => {
		const top = (o.body.top + o.body.bottom) / 2 - o.h / 2;
		const left = s === 'left' ? o.body.left - LAB_GAP - o.w : o.body.right + LAB_GAP;
		const r = { left, top, right: left + o.w, bottom: top + o.h };
		return ok(r, false) ? { side: s, left, top, maxW: null } : null;
	};
	return (
		vert('below', o.btnBottom + BASE_BELOW + 1) ??
		vert('above', o.body.top - LAB_GAP - o.h) ??
		side('left') ??
		side('right')
	);
}
/** 앵커 카드 본문 아래 페이드 높이(F3-1) */
export const FADE_H = 24;
/**
 * F4-2: 앵커 카드를 F3-4 머리(제목 1줄 + 점수, 다음 줄 등급 칩 + 실거래 중앙값 — 시트와 같음)로 바꿀까.
 * 보통 모양에서 잰 값으로 정한다(머리 모양에서는 다시 재지 않으므로 되풀이 없음):
 * maxH 카드 상한, chrome 보통 모양의 고정 부분(카드 − 본문 칸), bodyH 본문 전체 높이, keyBottom 본문 안 점수·가격 줄의 아래 끝.
 * 본문이 넘치고(아니면 다 보임) ① 보이는 본문이 DOCK_BODY_MIN(120) 미만이거나 ② 점수·가격 줄이 페이드 아래로 들어가면 바꾼다.
 */
export function compactCard(o: {
	maxH: number;
	chrome: number;
	bodyH: number;
	keyBottom: number;
}): boolean {
	const vis = o.maxH - o.chrome;
	if (o.bodyH <= vis + 1) return false;
	return vis < DOCK_BODY_MIN || o.keyBottom > vis - FADE_H;
}
/** 스크롤 영역 아래에 더 볼 내용이 남았는가(1px 반올림 여유) — 하단 페이드 표시 기준(F3-1) */
export const moreBelow = (el: { scrollTop: number; scrollHeight: number; clientHeight: number }) =>
	el.scrollHeight - el.scrollTop - el.clientHeight > 1;
