<script lang="ts">
	/**
	 * 시트·모달 (FE-02, DS §7-11, H §3)
	 * - <640: bottom(최대 var(--sheet-max-h), 그랩 핸들) 또는 full(전체 화면 + '← 목록으로')
	 * - ≥640: center 520px 모달 (variant=center는 모든 폭에서 중앙)
	 * - 포커스 트랩, 스크림 클릭·Esc·닫기 버튼으로 닫힘, 열릴 때 포커스 이동·닫힐 때 트리거로 복귀
	 * - v1.7.3(DS §7-11-1): bottom <640 은 X 없음. 손잡이 = '닫기' 버튼(누름 120×44) + 아래로 끌어 닫기(sheetDrag)
	 * - v1.7.6(DS §7-11-0): .sheet > 손잡이 · .sheet-head(고정) · .sheet-main > (.sheet-body(유일한 스크롤) + 목차 점) · .sheet-foot(고정, 선택).
	 *   스크롤바는 모달 안에서 숨기고, 위·아래로 더 있으면 머리 아래·꼬리 위에 선·그림자. 목차 = 본문 넘침 AND [data-toc] ≥ 2.
	 */
	import type { Snippet } from 'svelte';
	import { onDestroy, tick } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import X from '@lucide/svelte/icons/x';
	import { portal } from '$lib/actions/portal';
	import { focusableIn, trapTab } from '$lib/actions/focusTrap';
	import { sheetDrag } from '$lib/actions/sheetDrag';
	import type { SheetVariant } from './types';
	import { isTopEntry, registerOpenSheet, type OpenSheet } from './sheetStack';
	import { currentSection, dotHeight, moreEdges, overflows } from './sheetScroll';
	import SheetToc from './SheetToc.svelte';

	let {
		open,
		onclose: onclosed,
		variant = 'bottom',
		title,
		backLabel = '목록으로',
		footer,
		headEnd,
		tocKind = 'dots',
		resetKey,
		size = 'md',
		children
	}: {
		/** PPMB-49: 'wide' = 1024px 이상에서 넓은 시트(폼 + 오른쪽 칼럼). 그보다 좁으면 md와 같다 */
		size?: 'md' | 'wide';
		/** t485: 본문 목차 모양 — 'dots'(오른쪽 점, 기본) 또는 'panel'(종목 상세와 같은 고정 너비 목차, 본문 오른쪽 아래) */
		tocKind?: 'dots' | 'panel';
		/** 바뀌면 본문 스크롤을 맨 위로(같은 시트에서 이전·다음 항목으로 옮길 때) */
		resetKey?: unknown;
		open: boolean;
		onclose: () => void;
		variant?: SheetVariant;
		title: string;
		/** variant=full 모바일 상단 '← {backLabel}' */
		backLabel?: string;
		footer?: Snippet;
		/** 머리 오른쪽(제목과 닫기 X 사이)에 두는 텍스트 버튼 등(예: 칩 시트의 '필터 초기화') */
		headEnd?: Snippet;
		children: Snippet;
	} = $props();

	const uid = $props.id();
	/** 닫기 요청 순간의 시트·스크림 모습(끌린 자리 등). 닫힘 복제가 여기서 이어 닫는다(onDestroy 땐 DOM이 이미 떼어져 읽을 수 없다) */
	let lastLook: { transform: string; translate: string; opacity: string }[] | null = null;
	function onclose() {
		if (rootEl) {
			const look = [...rootEl.querySelectorAll<HTMLElement>('.sheet, .scrim')].map((e) => {
				const c = getComputedStyle(e);
				return { transform: c.transform, translate: c.translate, opacity: c.opacity };
			});
			lastLook = look;
			// B18(B16 L3): 부모가 이번 닫기 요청으로 바로 떼어 내지 않았으면(거절·나중에 다른 경로로 제거) 잡아 둔 모습은 낡은 값 →
			// 두 프레임 뒤 비운다. 그 뒤의 제거는 '지금 열린 모습'에서 닫힌다(아래 onDestroy 대체 경로).
			if (typeof requestAnimationFrame === 'function')
				requestAnimationFrame(() =>
					requestAnimationFrame(() => {
						if (lastLook === look) lastLook = null;
					})
				);
		}
		onclosed();
	}
	let panel = $state<HTMLDivElement>();
	let scrimEl = $state<HTMLDivElement>();
	let bodyEl = $state<HTMLDivElement>();
	// 본문 스크롤 상태: 가장자리 단서·키보드 영역·목차(점 이름·현재·높이)
	let view = $state({
		up: false,
		down: false,
		over: false,
		names: [] as string[],
		cur: 0,
		h: 40,
		avail: 0
	});
	let pin: number | null = null; // 목차를 누른 직후 그 구역을 현재로 고정(사용자가 다시 스크롤하면 해제)
	let returnTo: HTMLElement | null = null;
	let stackEntry: OpenSheet | undefined;

	$effect(() => {
		if (!open || !panel) return;
		returnTo = document.activeElement as HTMLElement | null;
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		const el = panel;
		const focusFirst = () => {
			if (!el.isConnected) return;
			if (el.contains(document.activeElement)) return;
			const items = focusableIn(el);
			// §30-R1: 일지 상세 시트(머리 목차)는 아래쪽 내용 버튼 대신 머리의 제목으로 초기 포커스
			const head = tocKind === 'panel' ? el.querySelector<HTMLElement>('.sheet-head .title') : null;
			if (head) {
				head.focus({ preventScroll: true });
				if (bodyEl && pin == null) bodyEl.scrollTop = 0;
				return;
			}
			// 손잡이·X·뒤로·스크롤 region 다음의 첫 내용 요소로, 없으면 보이는 닫기 컨트롤(<640 손잡이, ≥640 X)
			(
				items.find((n) => !n.matches('.grab, .close, .back, .sheet-body, [role="region"]')) ??
				items[0] ??
				el
			)
				// §30 P0-2: 포커스는 옮기되 그 요소를 보이게 스크롤하지 않는다(열 때 본문 맨 위 유지)
				.focus({ preventScroll: true });
			// §30 P0-2: 포커스 이동 뒤에도 본문은 맨 위(사용자가 목차를 누르기 전)
			if (bodyEl && pin == null) bodyEl.scrollTop = 0;
		};
		tick().then(focusFirst);
		// 포커스가 시트 밖에 남아 있어도 Esc로 닫히게. 맨 위 시트만 처리(겹친 시트를 한 번에 닫지 않음).
		const reg = registerOpenSheet(() => onclose());
		stackEntry = reg.entry;
		return () => {
			reg.unregister();
			stackEntry = undefined;
			document.body.style.overflow = prevOverflow;
			const target = returnTo;
			returnTo = null;
			if (target && document.contains(target)) target.focus();
		};
	});

	const tocSecs = () =>
		[...(bodyEl?.querySelectorAll<HTMLElement>('[data-toc]') ?? [])].filter(
			(e) => e.getClientRects().length > 0
		);
	function measure() {
		const b = bodyEl;
		if (!b) return;
		const { scrollTop: top, clientHeight: ch, scrollHeight: sh } = b;
		const over = overflows(ch, sh);
		const S = over ? tocSecs() : [];
		const names = S.length >= 2 ? S.map((e) => (e.dataset.toc || e.textContent || '').trim()) : [];
		const y0 = b.getBoundingClientRect().top;
		const avail = Math.max(0, ch - 16);
		const e = moreEdges(top, ch, sh);
		view.up = e.up;
		view.down = e.down;
		view.over = over;
		if (names.join('\u0001') !== view.names.join('\u0001')) view.names = names;
		view.cur = names.length
			? pin != null
				? Math.min(pin, names.length - 1)
				: currentSection(
						top,
						ch,
						sh,
						S.map((x) => x.getBoundingClientRect().top - y0)
					)
			: 0;
		view.h = dotHeight(
			avail,
			names.length || 1,
			matchMedia('(min-width: 640px)').matches ? 40 : 44
		);
		view.avail = avail;
	}
	$effect(() => {
		const b = bodyEl;
		if (!open || !b) return;
		b.scrollTop = 0;
		pin = null;
		let raf = 0;
		const sched = () => (raf ||= requestAnimationFrame(() => ((raf = 0), measure())));
		const unpin = () => (pin = null);
		const ev = ['wheel', 'touchstart', 'keydown'] as const;
		b.addEventListener('scroll', sched, { passive: true });
		ev.forEach((t) => b.addEventListener(t, unpin, { passive: true }));
		const ro = new ResizeObserver(sched);
		ro.observe(b);
		const mo = new MutationObserver(sched);
		mo.observe(b, { childList: true, subtree: true, characterData: true });
		sched();
		return () => {
			cancelAnimationFrame(raf);
			b.removeEventListener('scroll', sched);
			ev.forEach((t) => b.removeEventListener(t, unpin));
			ro.disconnect();
			mo.disconnect();
		};
	});
	$effect(() => {
		void resetKey;
		const b = bodyEl;
		if (!b || !open) return;
		b.scrollTop = 0;
		pin = null;
	});
	// 고정 너비 목차(ReportToc)는 'panel' 시트에서만 따로 받는다(다른 시트·화면 첫 로드 크기 그대로)
	type TocComp = typeof import('$lib/components/report/ReportToc.svelte').default;
	let PanelToc = $state<TocComp | null>(null);
	$effect(() => {
		if (tocKind !== 'panel' || !open || PanelToc) return;
		void import('$lib/components/report/ReportToc.svelte').then((m) => (PanelToc = m.default));
	});
	let panelItems = $derived(
		view.names.map((text, i) => ({
			id: `${uid}-toc-${i}`,
			text,
			level: 2 as const,
			part: 'A' as const
		}))
	);
	function goToc(i: number) {
		const b = bodyEl;
		const e = tocSecs()[i];
		if (!b || !e) return;
		pin = i;
		view.cur = i;
		const y = b.scrollTop + e.getBoundingClientRect().top - b.getBoundingClientRect().top - 8;
		b.scrollTo({
			top: Math.max(0, y),
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
		});
		if (!e.hasAttribute('tabindex')) e.setAttribute('tabindex', '-1');
		e.focus({ preventScroll: true });
	}

	/**
	 * PPMB-50: 처음부터 열린 채 붙은 시트({#if x}<Sheet open>)는 닫을 때 부모가 바로 떼어 내 닫힘 전환이 없었다.
	 * 열린 채로 사라지면 겉모습만 복제(글자 그대로, 포커스·읽기·id·testid 없음)해 닫힘 전환(--mw-dur-2)을 보이고 지운다.
	 * (svelte out: 전환은 전환 런타임이 첫 로드 묶음에 들어가 크기 가드를 넘어서 쓰지 않는다)
	 */
	const GHOST_DROP = /^(id|role|name|href|for|value|tabindex|data-.*|aria-.*)$/;
	let rootEl = $state<HTMLDivElement>();
	let lastOpen = false;
	$effect.pre(() => {
		// 열림 상태가 바뀌면(다시 열림 등) 예전에 잡아 둔 닫힘 위치는 버린다(B18, B16 L3)
		if (open !== lastOpen) lastLook = null;
		lastOpen = open;
	});
	onDestroy(() => {
		const root = rootEl;
		if (!lastOpen || !root || typeof document === 'undefined') return;
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		// 단위 시험에서는 앞 시험의 복제가 다음 시험의 글자 찾기에 걸리지 않게 끈다(그 동작을 보는 시험만 켬). 배포 묶음에서는 빠진다
		if (
			import.meta.env.MODE === 'test' &&
			!(globalThis as { __mwSheetGhost?: boolean }).__mwSheetGhost
		)
			return;
		// B16(t572) 닫기 모션 한 번만: 복제는 '지금 보이는 모습'에서 이어서 닫는다.
		//  - 끌어 닫은 뒤에는 시트가 끌린 자리(translateY n px)에 있다. 예전엔 복제가 열린 자리(0)에서 다시 내려와 한 번 더 닫는 것처럼 보였다.
		//  - 복제를 .open 으로 붙이면 @starting-style(투명 + 24px 아래)에서 시작해 진짜 시트가 사라진 뒤 복제가 투명하게 떠올랐다.
		//  그래서 복제는 .open 없이 붙이고(시작 스타일 없음), 진짜 시트의 현재 transform·translate·opacity를 전환 없이 먼저 입힌 뒤 풀어 닫힘 값으로 간다.
		const realParts = lastLook ?? [];
		lastLook = null;
		// B18(B16 L3): onclose를 거치지 않은 제거(부모가 직접 떼어 냄)는 잡아 둔 모습이 없다 → 복제를 열린 모습(.open)으로 전환 없이 붙였다가
		// 다음 프레임 전에 .open을 떼어 닫힘 값으로 한 번 전환한다(예전엔 처음부터 닫힌 값이라 모션이 없었다).
		const fromOpen = realParts.length === 0;
		const g = root.cloneNode(true) as HTMLElement;
		g.setAttribute('inert', '');
		g.classList.add('sheet-ghost');
		// 겉모습만: 찾기·읽기·이동에 쓰이는 속성(id·role·name·href·data-*·aria-* 등)은 모두 뗀다
		for (const e of [g, ...g.querySelectorAll('*')]) {
			for (const { name } of [...e.attributes]) {
				if (GHOST_DROP.test(name)) e.removeAttribute(name);
			}
		}
		g.setAttribute('aria-hidden', 'true');
		const opened = [...g.querySelectorAll('.open')];
		if (!fromOpen) for (const e of opened) e.classList.remove('open');
		const parts = [...g.querySelectorAll<HTMLElement>('.sheet, .scrim')];
		if (fromOpen) for (const e of parts) e.style.transition = 'none';
		parts.forEach((e, i) => {
			const r = realParts[i];
			if (!r) return;
			e.style.transition = 'none';
			e.style.transform = r.transform;
			e.style.translate = r.translate;
			e.style.opacity = r.opacity;
			e.style.visibility = 'visible';
		});
		document.body.appendChild(g);
		const from = root.querySelector('.sheet-body');
		const to = g.querySelector('.sheet-body');
		if (from && to) to.scrollTop = from.scrollTop;
		void g.offsetWidth;
		if (fromOpen) for (const e of opened) e.classList.remove('open');
		for (const e of parts) {
			for (const k of ['transition', 'transform', 'translate', 'opacity', 'visibility'])
				e.style.removeProperty(k);
		}
		setTimeout(() => g.remove(), 260);
	});

	function onkeydown(e: KeyboardEvent) {
		if (!open || !panel) return;
		if (e.key === 'Escape') {
			if (!isTopEntry(stackEntry)) return;
			e.stopPropagation();
			e.stopImmediatePropagation();
			onclose();
			return;
		}
		trapTab(e, panel);
	}
</script>

<div use:portal class="sheet-root" bind:this={rootEl}>
	<div
		bind:this={scrimEl}
		class="scrim"
		class:open
		aria-hidden="true"
		data-no-pull
		onclick={onclose}
	></div>
	<div
		bind:this={panel}
		class="sheet {variant}"
		class:wide={size === 'wide'}
		class:open
		class:more-up={view.up}
		class:more-down={view.down}
		role="dialog"
		aria-modal="true"
		aria-labelledby="{uid}-title"
		tabindex="-1"
		inert={!open}
		{onkeydown}
		use:sheetDrag={{ enabled: open && variant === 'bottom', onclose, scrim: () => scrimEl }}
	>
		{#if variant === 'bottom'}
			<button
				type="button"
				class="grab"
				aria-label="닫기"
				title="아래로 끌거나 눌러서 닫기"
				onclick={onclose}
			></button>
		{/if}
		<div class="sheet-head">
			{#if variant === 'full'}
				<button
					type="button"
					class="back btn text-muted btn-sm hover:preset-tonal"
					onclick={onclose}
				>
					<ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />{backLabel}
				</button>
			{/if}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<h2 id="{uid}-title" class="title" tabindex={tocKind === 'panel' ? -1 : undefined}>
				{title}
			</h2>
			{#if headEnd}{@render headEnd()}{/if}
			{#if tocKind === 'panel' && open && view.names.length >= 2 && PanelToc}
				<PanelToc items={panelItems} active={view.cur} onpick={goToc} contained head />
			{/if}
			<button type="button" class="close btn-icon" aria-label="닫기" onclick={onclose}>
				<X size={20} strokeWidth={1.8} aria-hidden="true" />
			</button>
		</div>
		<div class="sheet-main">
			<!-- 넘칠 때만 키보드로 스크롤할 수 있는 영역(region)으로 -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				bind:this={bodyEl}
				class="sheet-body"
				class:has-toc={tocKind === 'dots' && view.names.length >= 2}
				tabindex={view.over ? 0 : undefined}
				role={view.over ? 'region' : undefined}
				aria-labelledby={view.over ? `${uid}-title` : undefined}
			>
				{@render children()}
			</div>
			{#if tocKind === 'panel'}
				<!-- §30 P0-2: panel 목차는 시트 머리(.sheet-head)에 그린다(본문 위에 떠 있지 않게) -->
			{:else}
				<SheetToc
					names={view.names}
					cur={view.cur}
					h={view.h}
					avail={view.avail}
					scrolls={view.names.length * view.h > view.avail}
					onpick={goToc}
				/>
			{/if}
		</div>
		{#if footer}<div class="sheet-foot">{@render footer()}</div>{/if}
	</div>
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		background: var(--color-scrim);
		z-index: 60;
		opacity: 0;
		pointer-events: none;
		transition: opacity var(--mw-dur-2) var(--mw-ease-in);
	}
	.scrim.open {
		opacity: 1;
		pointer-events: auto;
		transition: opacity var(--mw-dur-3) var(--mw-ease-out);
	}
	/* t482: 이미 열린 채 붙는 시트(목록에서 {#if}로 여는 경우)도 열림 전환이 보이게 */
	/* (translate는 transform과 따로 겹쳐 쓰여 아래 시트·중앙 모달 모두 같은 한 줄로 된다) */
	@starting-style {
		.scrim.open,
		.sheet.open {
			opacity: 0;
			translate: 0 24px;
		}
	}
	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		max-height: var(--sheet-max-h);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--mw-card-bg);
		color: var(--color-text);
		border-radius: var(--radius-lg) var(--radius-lg) 0 0;
		box-shadow: var(--mw-card-in), var(--shadow-sheet);
		z-index: 70;
		transform: translateY(105%);
		visibility: hidden;
		/* 닫힘: 빠르게(ease-in) — 열림: 조금 길게(ease-out) */
		transition:
			transform var(--mw-dur-2) var(--mw-ease-in),
			opacity var(--mw-dur-2) var(--mw-ease-in),
			visibility 0s var(--mw-dur-2);
		outline: none;
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.sheet.open {
		transform: none;
		visibility: visible;
		transition:
			transform var(--mw-dur-3) var(--mw-ease-out),
			translate var(--mw-dur-3) var(--mw-ease-out),
			opacity var(--mw-dur-3) var(--mw-ease-out),
			visibility 0s 0s;
	}
	/* L-1: Skeleton `.btn { transition: all .15s }` 가 visibility 까지 물려 받아,
	   열린 직후 focus() 시점에 버튼이 아직 hidden 이라 포커스가 무시된다. visibility 는 전환하지 않는다. */
	.sheet :global(.btn),
	.sheet :global(.btn-icon) {
		transition-property: color, background-color, border-color, box-shadow, filter;
	}
	.sheet.full {
		top: 0;
		max-height: none;
		border-radius: 0;
	}
	.sheet.full .sheet-head {
		padding-top: calc(12px + var(--safe-top));
	}
	/* 손잡이 = 버튼: 보이는 막대 40×4(위 12px), 누름 120×44. 자리는 예전 그랩과 같음(시트 위 8 패딩을 -8로 상쇄, 아래 -12) */
	.grab {
		display: block;
		position: relative;
		z-index: 2;
		width: 120px;
		height: 44px;
		flex: none;
		margin: 0 auto -12px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-base);
		background: transparent;
		cursor: grab;
		touch-action: none;
		-webkit-tap-highlight-color: transparent;
	}
	.grab::before {
		content: '';
		position: absolute;
		left: 50%;
		top: 12px;
		width: 40px;
		height: 4px;
		margin-left: -20px;
		border-radius: 2px;
		background: var(--color-line-strong);
	}
	.grab:hover::before {
		background: var(--color-muted);
	}
	.grab:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	/* 끄는 동안 손가락을 그대로 따라가게 전환 끔(놓으면 클래스가 빠져 원래 0.25s 전환으로 닫힘/되돌아감) */
	.sheet:global(.dragging),
	.scrim:global(.dragging) {
		transition: none;
	}
	.sheet:global(.dragging) {
		cursor: grabbing;
		user-select: none;
	}
	@media (max-width: 639px) {
		.sheet.bottom .sheet-head {
			padding-top: 8px; /* 손잡이 누름 영역 아래 12px 이 제목 글자에 닿지 않게 */
			touch-action: none;
		}
		.sheet.bottom .close {
			display: none; /* X 없음 — 닫기: 손잡이(버튼)·끌기·스크림·Esc·'취소' */
		}
	}
	/* 닫기 X: 평소는 아이콘만(배경·테두리 없음), hover·active 만 면.
	   라이트 --color-surface-2, 다크 --color-surface-3(시트 면 위에서 2가 거의 안 보임). 누름 44 */
	.close {
		--close-hover: var(--color-surface-2);
		width: 2.75rem;
		height: 2.75rem;
		background: transparent;
		border: 0;
	}
	.close:not(:disabled):is(:hover, :active) {
		background: var(--close-hover);
	}
	:global(:root[data-theme='dark']) .close {
		--close-hover: var(--color-surface-3);
	}
	@media (prefers-color-scheme: dark) {
		:global(:root:not([data-theme='light']):not([data-theme='dark'])) .close {
			--close-hover: var(--color-surface-3);
		}
	}
	@media (forced-colors: active) {
		.close {
			color: ButtonText;
		}
		.close:is(:hover, :active, :focus-visible) {
			outline: 2px solid Highlight;
			outline-offset: 2px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.sheet,
		.scrim,
		.sheet-head::after,
		.sheet-foot::before,
		.sheet-main:last-child::after {
			transition-duration: 0.01ms;
		}
	}
	.sheet-head {
		flex: none;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 16px;
		position: relative;
		background: transparent;
		z-index: 2;
	}
	.title {
		flex: 1;
		min-width: 0;
		font-size: var(--text-lg);
		line-height: var(--text-lg--line-height);
		font-weight: 800;
		color: var(--mw-title);
	}
	.back {
		margin-left: -8px;
	}
	.sheet-main {
		position: relative;
		flex: 1 1 auto;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.sheet-body {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 4px 16px 16px;
	}
	.sheet-main:last-child .sheet-body {
		padding-bottom: max(20px, var(--inset-b));
	}
	.sheet-body.has-toc {
		padding-right: 44px;
	}
	.sheet-body:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.sheet-foot {
		flex: none;
		position: relative;
		z-index: 2;
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		background: transparent;
		padding: 12px 16px max(16px, var(--inset-b));
	}
	.sheet-foot :global(.btn) {
		flex: 1 1 0;
	}
	/* 스크롤바는 모달 안에서 숨김(본문·표·코드·목차; 넘치는 textarea 는 단서가 없으니 제외) — 대신 위·아래로 더 있을 때만 머리 아래·꼬리 위에 선·그림자 */
	.sheet,
	.sheet :global(:not(textarea)) {
		scrollbar-width: none;
	}
	.sheet::-webkit-scrollbar,
	.sheet :global(:not(textarea)::-webkit-scrollbar) {
		display: none;
	}
	.sheet-head::after,
	.sheet-foot::before,
	.sheet-main:last-child::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		height: 14px;
		pointer-events: none;
		opacity: 0;
		transition: opacity 0.15s;
	}
	/* 머리 아래 구분선: 레이아웃을 밀지 않게 border 대신 안쪽 1px 그림자(버튼 높이 측정 테스트 보호) */
	.sheet-head {
		box-shadow: inset 0 -1px 0 var(--color-line);
	}
	.sheet-head::after {
		top: 100%;
		border-top: 0;
		background: linear-gradient(var(--sheet-edge), transparent);
	}
	.sheet-foot::before {
		bottom: 100%;
	}
	/* 꼬리가 없는 모달(full·안내)은 같은 단서를 본문 하단에 (v1.7.7) */
	.sheet-main:last-child::after {
		bottom: 0;
		z-index: 1;
	}
	.sheet-foot::before,
	.sheet-main:last-child::after {
		border-bottom: 1px solid var(--color-line);
		background: linear-gradient(to top, var(--sheet-edge), transparent);
	}
	.more-up .sheet-head::after,
	.more-down .sheet-foot::before,
	.more-down .sheet-main:last-child::after {
		opacity: 1;
	}
	/* 안쪽 가로 스크롤(표·코드)은 스크롤바 대신 가장자리 그늘(JS 없음). 특이도 0 — 자기 배경을 가진 요소는 그대로 둔다 */
	:global(:where(.sheet) :where(.tbl-wrap, pre)) {
		background:
			linear-gradient(to right, var(--color-surface) 30%, transparent) 0 0 / 32px 100% no-repeat
				local,
			linear-gradient(to left, var(--color-surface) 30%, transparent) 100% 0 / 32px 100% no-repeat
				local,
			linear-gradient(to right, var(--sheet-edge), transparent) 0 0 / 10px 100% no-repeat scroll,
			linear-gradient(to left, var(--sheet-edge), transparent) 100% 0 / 10px 100% no-repeat scroll;
	}
	/* 목차 머리글(<h4 class="sheet-sec" data-toc="이름">) — 이동·포커스 대상은 머리글 자신 */
	.sheet-body :global(.sheet-sec) {
		margin: 0;
		font-size: var(--text-sm);
		line-height: 1.25rem;
		font-weight: 800;
		color: var(--mw-title);
	}
	.sheet-body :global(.sheet-sec:not(:first-child)) {
		margin-top: 8px;
	}
	.sheet-body :global(:is(.form, .stack) > .sheet-sec) {
		margin-bottom: -6px;
	}
	.sheet-body :global([data-toc]:focus) {
		outline: none;
	}
	.sheet-body :global([data-toc]:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 3px;
		border-radius: 4px;
	}
	/* 중앙 모달: center는 모든 폭, bottom·full은 640 이상 */
	.sheet.center {
		top: 50%;
		bottom: auto;
		left: 50%;
		right: auto;
		width: min(520px, calc(100vw - 32px));
		/* DS 모달 규칙: 중앙 모달은 위아래 16px씩 남기고 화면 안에(머리·꼬리 고정, 본문만 스크롤) */
		max-height: calc(100dvh - 32px);
		border-radius: var(--radius-lg);
		transform: translate(-50%, -46%);
		opacity: 0;
	}
	.sheet.center.open {
		transform: translate(-50%, -50%);
		opacity: 1;
	}
	@media (min-width: 640px) {
		.sheet.bottom,
		.sheet.full {
			top: 50%;
			bottom: auto;
			left: 50%;
			right: auto;
			width: 520px;
			max-height: calc(100dvh - 32px);
			border-radius: var(--radius-lg);
			transform: translate(-50%, -46%);
			opacity: 0;
		}
		.sheet.bottom.open,
		.sheet.full.open {
			transform: translate(-50%, -50%);
			opacity: 1;
		}
		.grab,
		.back {
			display: none;
		}
	}
	@media (min-width: 1024px) {
		.sheet.wide {
			width: min(980px, calc(100vw - 48px));
		}
	}
	/* §30-R2 I-2: 프로그램으로 포커스를 받은 시트 제목(tabindex=-1)은 테두리 없이, 포커스 이동·읽기는 유지 */
	.sheet-head .title:focus {
		outline: none;
	}
</style>
