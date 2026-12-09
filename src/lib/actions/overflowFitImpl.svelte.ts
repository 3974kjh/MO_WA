/**
 * §29 칩 줄 넘침 본체(지연 로드). 줄(node)의 자식 = 칩(항목 순서 그대로, 옮기지 않음). 폭을 재서
 *  - 들어가는 칩만 보이고(안 들어가는 칩은 data-off: 자리 없이 숨김, DOM에는 남김) 고른 칩이 밀리면 CSS order로 더보기 바로 앞으로 올리고,
 *  - 끝에 '더보기 +N' 버튼(칩 줄) 또는 '+N' 표시(태그 줄)를 붙인다.
 * 더보기를 누르면 OverflowPanel(시트·팝오버)을 받아 줄 상자 안에 붙인다.
 * 다시 재는 때: 줄 폭(ResizeObserver) · 글꼴 로드 · update(항목·선택 변경). 변경은 바로, 나머지는 rAF 한 번으로 묶는다.
 */
import { mount, tick, unmount, type Component } from 'svelte';
import '$lib/styles/overflow-chips.css';
import {
	fitChips,
	moreWidthFn,
	promoteIndex,
	type ChipItem,
	type FitResult
} from '$lib/components/ui/overflowChips';
import type { PanelProps } from '$lib/components/ui/OverflowPanel.svelte';
import { lazyImport, notifyChunkFailed } from '$lib/lazyImport';

const panelChunk = lazyImport(() => import('$lib/components/ui/OverflowPanel.svelte'));

export interface FitOpts {
	/** 칩 줄: 항목(첫 항목 = 기본값). 없으면 태그 줄 */
	items?: ChipItem[];
	/** 태그 줄: 태그 이름(+N의 title·aria-label에 씀) */
	tags?: string[];
	value?: string;
	defaultId?: string;
	label?: string;
	moreLabel?: string;
	onchange?: (id: string, e?: MouseEvent) => void;
	onreset?: () => void;
	form?: string;
	name?: string;
}

const ICON =
	'<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5H3M12 19H3M14 3v4M16 17v4M21 12h-9M21 19h-5M21 5h-7M8 10v4M8 12H3"/></svg>';
let seq = 0;

export function overflowFit(node: HTMLElement, initial: FitOpts) {
	let o = initial;
	const tagMode = !o.items;
	const root = (tagMode ? node : node.parentElement) as HTMLElement;
	const gap = parseFloat(getComputedStyle(node).columnGap) || 0;
	const pid = `oc-panel-${++seq}`;
	const more = document.createElement(tagMode ? 'span' : 'button');
	more.setAttribute('data-oc-more', '');
	more.setAttribute('data-off', '');
	if (tagMode) {
		more.className = 'tr-more';
		more.setAttribute('role', 'img');
	} else {
		(more as HTMLButtonElement).type = 'button';
		more.className = 'oc-more';
		more.setAttribute('aria-haspopup', 'dialog');
		more.setAttribute('aria-expanded', 'false');
		more.innerHTML = `${ICON}<span class="oc-n" aria-hidden="true"></span>`;
	}
	node.appendChild(more);
	const nEl = tagMode ? more : (more.lastElementChild as HTMLElement);
	const kids = () => [...node.children].filter((e) => e !== more) as HTMLElement[];
	const count = () => (o.items ?? o.tags ?? []).length;
	const hiddenItems = (): ChipItem[] => {
		const k = kids();
		return (o.items ?? []).filter((_, i) => k[i]?.hasAttribute('data-off'));
	};
	let raf = 0;
	let last = '';
	let hiddenN = 0;

	function paint(n: number) {
		nEl.textContent = `+${n}`;
		if (tagMode) {
			const names = (o.tags ?? []).filter((_, i) => kids()[i]?.hasAttribute('data-off')).join(', ');
			more.setAttribute('aria-label', `외 ${n}개 태그: ${names}`);
			more.title = names;
		} else {
			more.setAttribute('aria-label', `${o.moreLabel ?? '필터 더보기'}, ${n}개 더 있음`);
		}
	}
	function apply(r: FitResult) {
		const k = kids();
		const rank: Record<number, number> = {};
		r.visible.forEach((i, j) => (rank[i] = j));
		k.forEach((el, i) => {
			if (i in rank) {
				el.removeAttribute('data-off');
				el.style.order = String(rank[i]);
			} else {
				el.setAttribute('data-off', '');
				el.style.order = '';
			}
		});
		hiddenN = r.hidden.length;
		if (hiddenN) {
			paint(hiddenN);
			more.style.order = '999';
			more.removeAttribute('data-off');
		} else more.setAttribute('data-off', '');
		root.dataset.ready = '';
	}
	function run(force = false) {
		raf = 0;
		const avail = node.clientWidth;
		const k = kids();
		if (!avail || k.length !== count() || !k.length) return;
		const hadFocus = document.activeElement === more;
		// 더보기 폭은 가장 긴 숫자('+' + 칩 수-1)로 재고, 자릿수가 줄면 보정한다
		paint(Math.max(1, k.length - 1));
		const mw = Math.ceil(more.getBoundingClientRect().width);
		const digits = String(Math.max(1, k.length - 1)).length;
		const widths = k.map((e) => Math.ceil(e.getBoundingClientRect().width));
		const promote = o.items
			? promoteIndex(
					o.items.map((i) => i.id),
					o.value ?? '',
					o.defaultId ?? o.items[0]?.id ?? ''
				)
			: -1;
		const r = fitChips({ widths, avail, gap, moreW: moreWidthFn(mw, digits), promote });
		const key = r.visible.join() + '|' + r.hidden.join();
		if (key === last && !force) {
			if (hiddenN) paint(hiddenN);
			return;
		}
		last = key;
		apply(r);
		syncPanel();
		if (!r.hidden.length) {
			setOpen(false);
			// 더보기가 사라지면 포커스를 고른 칩으로(없으면 첫 칩)
			if (hadFocus) (k.find((e) => e.getAttribute('aria-pressed') === 'true') ?? k[0])?.focus();
		}
	}
	const schedule = () => {
		raf ||= requestAnimationFrame(() => run());
	};

	// ── 패널(시트·팝오버) ──
	let panel: ReturnType<typeof mount> | null = null;
	let Panel: Component<PanelProps> | null = null;
	let timer = 0;
	const ps = $state<PanelProps>({
		mode: 'sheet',
		open: false,
		id: pid,
		items: [],
		label: '',
		moreLabel: '필터 더보기',
		value: '',
		defaultId: '',
		onpick: (id, e) => {
			o.onchange?.(id, e);
			close();
		},
		onreset: () => {
			if (o.onreset) o.onreset();
			else o.onchange?.(ps.defaultId);
			close();
		},
		onclose: (restore = true) => close(restore)
	});
	function syncPanel() {
		ps.items = hiddenItems();
		ps.label = o.label ?? '';
		ps.moreLabel = o.moreLabel ?? '필터 더보기';
		ps.value = o.value ?? '';
		ps.defaultId = o.defaultId ?? o.items?.[0]?.id ?? '';
		ps.form = o.form;
		ps.name = o.name;
	}
	function setOpen(v: boolean) {
		clearTimeout(timer);
		more.setAttribute('aria-expanded', String(v));
		if (v) more.setAttribute('aria-controls', pid);
		else more.removeAttribute('aria-controls');
		if (v) {
			syncPanel();
			ps.anchor = more;
			ps.root = root;
			ps.open = true; // 처음부터 열린 채 붙인다(@starting-style이 열림 전환을 보인다)
			if (!panel && Panel) panel = mount(Panel, { target: root, props: ps });
			return;
		}
		if (!ps.open) return;
		ps.open = false;
		timer = window.setTimeout(() => {
			if (panel) void unmount(panel);
			panel = null;
		}, 280);
	}
	function close(restore = true) {
		setOpen(false);
		if (restore) void tick().then(() => !more.hasAttribute('data-off') && more.focus());
	}
	async function toggle() {
		if (ps.open) return close();
		ps.mode = matchMedia('(min-width: 640px)').matches ? 'pop' : 'sheet';
		try {
			// 누른 사람이 기다리는 일이라 사용자 호출로 로드한다: 옛 배포(404)면 한 번 새로고침, 아니면 안내
			Panel ??= (await panelChunk.load()).default;
		} catch {
			notifyChunkFailed('목록을 불러오지 못했어요');
			return;
		}
		setOpen(true);
	}
	const loadPanel = () => void panelChunk.load({ silent: true }).catch(() => {});
	if (!tagMode) {
		more.addEventListener('click', toggle);
		more.addEventListener('pointerenter', loadPanel);
		more.addEventListener('focus', loadPanel);
	}

	const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
	ro?.observe(node);
	void document.fonts?.ready.then(schedule);
	run();
	return {
		update(next: FitOpts) {
			o = next;
			// 항목·선택이 바뀐 직후(DOM은 이미 갱신됨) 바로 다시 재서 한 프레임도 넘치게 두지 않는다
			run(true);
		},
		destroy() {
			ro?.disconnect();
			if (raf) cancelAnimationFrame(raf);
			clearTimeout(timer);
			if (panel) void unmount(panel);
			more.remove();
			delete root.dataset.ready;
		}
	};
}
