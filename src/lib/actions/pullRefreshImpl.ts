/**
 * 당겨서 새로고침 본체(지연 로드). 화면 맨 위에서 아래로 끌면 둥근 표시가 내려오고, 기준선을 넘겨 놓으면
 * invalidateAll()로 지금 화면의 자료를 다시 받는다(전체 새로고침이 아니라 스크롤·입력은 그대로).
 * - 맨 위(scrollY 0)에서 시작한 한 손가락 세로 끌기만. 가로로 더 움직이거나 위로 끌면 취소.
 * - 지도·차트·시트(dialog)·입력칸·안쪽 스크롤 영역([data-no-pull] 포함)에서 시작하면 끈다(그쪽 제스처를 뺏지 않는다).
 * - 시트가 하나라도 열려 있으면(sheetStack) 끈다: 바깥 어두운 영역에서 당겨도 뒤 화면을 다시 받지 않는다.
 * - 브라우저 기본 당겨서 새로고침과 겹치지 않게 overscroll-behavior-y: contain을 건다.
 * - 동작 줄이기 설정이면 움직임(전환·회전) 없이 표시만.
 */
import { invalidateAll } from '$app/navigation';
import { openSheetCount } from '$lib/components/ui/sheetStack';
import { PULL_REFRESH_EVENT } from './refreshEvent';

/** 표시가 이 높이(px)까지 내려와 있고 놓으면 새로고침 */
export const PULL_THRESHOLD = 56;
/** 표시가 내려오는 최대 높이(px) */
export const PULL_MAX = 88;
/** 손가락 이동 대비 표시 이동 비율(끌수록 무거운 느낌) */
export const PULL_RESISTANCE = 0.6;
/** 세로로 이만큼(px) 움직인 뒤에야 끌기로 본다(탭·가벼운 스크롤 보호) */
export const PULL_START_SLOP = 10;
/** 표시가 보이는 최소 시간(ms): 너무 빨리 끝나도 깜빡이지 않게 */
export const PULL_MIN_SPIN_MS = 500;

export function pullOffset(dy: number): number {
	return Math.min(PULL_MAX, Math.max(0, dy) * PULL_RESISTANCE);
}

/** 가로 움직임이 더 크거나 위로 끌면 "끌기 아님". 이만큼 움직이기 전엔 undefined(아직 모름). */
export function pullIntent(dx: number, dy: number): 'pull' | 'cancel' | undefined {
	if (dy < -4) return 'cancel';
	if (Math.abs(dx) > Math.abs(dy) * 0.8 && Math.abs(dx) > 6) return 'cancel';
	if (dy >= PULL_START_SLOP) return 'pull';
	return undefined;
}

/** 이 요소에서 시작한 제스처는 건드리지 않는다. */
const IGNORE =
	'dialog, [role="dialog"], [aria-modal="true"], [data-no-pull], input, textarea, select, canvas, iframe, [contenteditable="true"], [role="slider"]';

export function shouldIgnoreStart(target: EventTarget | null): boolean {
	// 시트(모달)가 열려 있으면 어디서 시작하든 뒤 화면을 새로고침하지 않는다(바깥 어두운 영역 포함)
	if (openSheetCount() > 0) return true;
	let el = target instanceof Element ? target : null;
	if (!el) return false;
	if (el.closest(IGNORE)) return true;
	// 안쪽 스크롤 영역이 이미 아래로 스크롤돼 있으면 그쪽 스크롤이 먼저다
	for (; el && el !== document.documentElement; el = el.parentElement) {
		if (el.scrollTop > 0) return true;
	}
	return false;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function buildIndicator(reduce: boolean) {
	if (!document.getElementById('mw-ptr-style')) {
		const st = document.createElement('style');
		st.id = 'mw-ptr-style';
		st.textContent =
			'@keyframes mw-ptr-spin{to{transform:rotate(360deg)}}' +
			'#mw-ptr .mw-ptr-spin{animation:mw-ptr-spin .8s linear infinite}' +
			'@media (prefers-reduced-motion:reduce){#mw-ptr .mw-ptr-spin{animation:none}}';
		document.head.appendChild(st);
	}
	const box = document.createElement('div');
	box.id = 'mw-ptr';
	box.setAttribute('role', 'status');
	box.setAttribute('aria-live', 'polite');
	box.style.cssText =
		'position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:90;width:36px;height:36px;margin-left:-18px;' +
		'border-radius:9999px;background:var(--color-surface-2);border:1px solid var(--color-line);color:var(--color-accent);' +
		'display:flex;align-items:center;justify-content:center;pointer-events:none;opacity:0;' +
		'box-shadow:0 2px 8px rgb(0 0 0 / .25);transform:translateY(-56px);' +
		(reduce ? '' : 'transition:transform .18s ease,opacity .18s ease;');
	const label = document.createElement('span');
	label.style.cssText =
		'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;';
	const svg = document.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('width', '20');
	svg.setAttribute('height', '20');
	svg.setAttribute('fill', 'none');
	svg.setAttribute('stroke', 'currentColor');
	svg.setAttribute('stroke-width', '2');
	svg.setAttribute('stroke-linecap', 'round');
	svg.setAttribute('stroke-linejoin', 'round');
	svg.setAttribute('aria-hidden', 'true');
	// 아래 화살표(당기는 중) / 돌아가는 호(불러오는 중)는 path를 바꿔 그린다
	const path = document.createElementNS(SVG_NS, 'path');
	svg.appendChild(path);
	box.append(svg, label);
	document.body.appendChild(box);
	const ARROW = 'M12 5v14M19 12l-7 7-7-7';
	const ARC = 'M21 12a9 9 0 1 1-6.2-8.55';
	path.setAttribute('d', ARROW);
	return {
		box,
		svg,
		show(offset: number, armed: boolean) {
			box.style.opacity = String(Math.min(1, offset / 28));
			box.style.transform = `translateY(${offset - 56 + 8}px)`;
			path.setAttribute('d', ARROW);
			svg.style.transform = armed ? 'rotate(180deg)' : 'rotate(0)';
			svg.style.transition = reduce ? '' : 'transform .18s ease';
			svg.classList.remove('mw-ptr-spin');
		},
		spin() {
			box.style.opacity = '1';
			box.style.transform = `translateY(${PULL_THRESHOLD - 56 + 8}px)`;
			path.setAttribute('d', ARC);
			svg.style.transition = '';
			svg.style.transform = '';
			svg.classList.add('mw-ptr-spin');
			label.textContent = '새로고침 중';
		},
		hide() {
			box.style.opacity = '0';
			box.style.transform = 'translateY(-56px)';
			label.textContent = '';
			svg.classList.remove('mw-ptr-spin');
		},
		remove() {
			box.remove();
		}
	};
}

/** 기본 새로고침: load 자료를 다시 받고(invalidateAll), 스스로 받는 블록에도 알린다(PULL_REFRESH_EVENT). */
export function defaultRefresh(): Promise<unknown> {
	window.dispatchEvent(new Event(PULL_REFRESH_EVENT));
	return invalidateAll();
}

export function attachPullRefresh(refresh: () => Promise<unknown> = defaultRefresh): () => void {
	const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const ind = buildIndicator(reduce);
	const root = document.documentElement;
	const prevOverscroll = root.style.overscrollBehaviorY;
	root.style.overscrollBehaviorY = 'contain';

	let startX = 0;
	let startY = 0;
	let tracking = false;
	let pulling = false;
	let busy = false;
	/** 마지막으로 그린 표시 높이(놓는 순간 기준선을 넘겼는지 판단) */
	let lastOffset = 0;

	const reset = () => {
		tracking = false;
		pulling = false;
		lastOffset = 0;
		if (!busy) ind.hide();
	};

	const onStart = (e: TouchEvent) => {
		if (busy || e.touches.length !== 1 || window.scrollY > 0 || shouldIgnoreStart(e.target)) {
			tracking = false;
			return;
		}
		tracking = true;
		pulling = false;
		lastOffset = 0;
		startX = e.touches[0].clientX;
		startY = e.touches[0].clientY;
	};
	const onMove = (e: TouchEvent) => {
		if (!tracking) return;
		if (e.touches.length !== 1 || window.scrollY > 0) return reset();
		const dx = e.touches[0].clientX - startX;
		const dy = e.touches[0].clientY - startY;
		if (!pulling) {
			const intent = pullIntent(dx, dy);
			if (intent === 'cancel') return reset();
			if (intent === undefined) return;
			pulling = true;
		}
		lastOffset = pullOffset(dy);
		ind.show(lastOffset, lastOffset >= PULL_THRESHOLD);
	};
	const onEnd = async () => {
		if (!tracking) return;
		const wasPulling = pulling;
		const armed = wasPulling && lastOffset >= PULL_THRESHOLD;
		tracking = false;
		pulling = false;
		if (!wasPulling || !armed) return reset();
		busy = true;
		ind.spin();
		const t0 = Date.now();
		try {
			await refresh();
		} catch {
			/* 실패해도 화면은 그대로 둔다(각 화면이 자기 오류 표시를 가진다) */
		}
		const wait = Math.max(0, PULL_MIN_SPIN_MS - (Date.now() - t0));
		setTimeout(() => {
			busy = false;
			ind.hide();
		}, wait);
	};
	document.addEventListener('touchstart', onStart, { passive: true });
	document.addEventListener('touchmove', onMove, { passive: true });
	document.addEventListener('touchend', onEnd, { passive: true });
	document.addEventListener('touchcancel', reset, { passive: true });
	return () => {
		document.removeEventListener('touchstart', onStart);
		document.removeEventListener('touchmove', onMove);
		document.removeEventListener('touchend', onEnd);
		document.removeEventListener('touchcancel', reset);
		root.style.overscrollBehaviorY = prevOverscroll;
		ind.remove();
	};
}
