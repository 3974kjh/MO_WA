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
	const tipBot = y + (tear ? 2 : 14);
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
		const down = y + 14 + 12 + h <= map.h - 30;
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
	return (p.cls === 'l' || p.cls === 'r') && coversPin(p, card.h, q);
}
/** 시트 아래 여백: 지도 하단 로고·저작권 표기를 가리지 않게 태블릿 카드와 같은 34px(디자이너 §25 보충 2 (d)) */
export const DOCK_GAP = 34;
/** 시트 가운데(스크롤) 본문의 최소 높이(후속 3 리뷰 L-1: 낮은 PC 지도에서 본문이 39px까지 눌리던 것) */
export const DOCK_BODY_MIN = 120;
/**
 * 시트 최대 높이: 지도 높이의 55%(최소 200). 고정 부분(chrome = 머리·둘째 줄·하단·여백)을 빼고 본문이
 * DOCK_BODY_MIN보다 작으면 그만큼 올린다. 단 위쪽 카운터·줌 컨트롤(아래 끝 + 8)은 가리지 않는다(그쪽이 우선).
 * reserveTop = max(카운터 아래 끝, 컨트롤 아래 끝) + 8. 시트는 지도 아래 끝에서 DOCK_GAP 위에 붙는다
 */
export function dockMaxH(mapH: number, reserveTop = 0, chrome = 0): number {
	const want = Math.max(200, Math.round(mapH * 0.55), chrome + DOCK_BODY_MIN);
	return Math.max(0, Math.min(want, mapH - DOCK_GAP - reserveTop));
}
/** 상한까지 올려도 본문이 DOCK_BODY_MIN보다 작은가 — 그러면 하단 링크 줄을 본문 안으로 옮긴다(L-1) */
export const dockBodyShort = (maxH: number, chrome: number) => maxH - chrome < DOCK_BODY_MIN;
/** 핀 몸통의 세로 범위(물방울: 끝 y에서 위로 pinH×1.14, 그 밖: 중심 ±16) */
const pinSpan = (pin: PinGeom) =>
	pin.tear
		? { top: pin.y - pin.pinH * 1.14, bottom: pin.y }
		: { top: pin.y - 16, bottom: pin.y + 16 };
/**
 * 시트가 열리면 선택 핀을 미는 양(px, +는 오른쪽·아래로). 핀 몸통을 시트 위 남은 영역의 세로 가운데에 두되,
 * 위쪽 카운터('단지 n곳 표시 중')·줌 컨트롤 자리 밑으로는 넣지 않는다(F3-4 리뷰 L-1).
 * - 핀 가로 자리에 걸린 것(카운터: x < cnt.right, 아래 끝 map.top / 컨트롤: x > w − ctl.w, 아래 끝 ctl.bottom — 둘 다 +8 여백 포함)의
 *   아래 끝부터 시트 윗변(h − DOCK_GAP − 시트)까지 가운데로. 그 구간이 핀보다 낮으면
 * - 카운터와 컨트롤 사이 빈 가로 자리로 가장 가깝게 옮기고(dx) 그 자리의 위(8)부터 가운데로.
 * - 빈 가로 자리도 없으면 [max(위 예약), 시트 윗변]의 가운데(예전 동작 + 예약).
 */
export function dockPanBy(
	pin: PinGeom,
	sheetH: number,
	map: { w: number; h: number; top?: number; ctl?: CtlZone; cnt?: CounterBox }
): { x: number; y: number } {
	const half = pinHalf(pin.tear);
	const span = pinSpan(pin);
	const bodyH = span.bottom - span.top;
	const bottom = map.h - DOCK_GAP - sheetH;
	const cntTop = map.cnt ? (map.top ?? 8) : 8;
	const topAt = (x: number) =>
		Math.max(
			8,
			map.cnt && x - half < map.cnt.right ? cntTop : 0,
			map.ctl && x + half > map.w - map.ctl.w ? map.ctl.bottom : 0
		);
	const centre = (x: number, top: number) => ({
		x: Math.round(x - pin.x) || 0,
		y: Math.round((top + bottom) / 2 - (span.top + span.bottom) / 2) || 0
	});
	const here = topAt(pin.x);
	if (bottom - here >= bodyH) return centre(pin.x, here);
	const lo = (map.cnt?.right ?? 8) + half;
	const hi = map.w - (map.ctl?.w ?? 8) - half;
	if (lo <= hi) {
		const nx = Math.min(hi, Math.max(lo, pin.x));
		const t = topAt(nx);
		if (bottom - t >= bodyH) return centre(nx, t);
	}
	return centre(pin.x, Math.max(cntTop, map.ctl?.bottom ?? 8));
}
/** 스크롤 영역 아래에 더 볼 내용이 남았는가(1px 반올림 여유) — 하단 페이드 표시 기준(F3-1) */
export const moreBelow = (el: { scrollTop: number; scrollHeight: number; clientHeight: number }) =>
	el.scrollHeight - el.scrollTop - el.clientHeight > 1;
