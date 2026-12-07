<script lang="ts">
	import '$lib/styles/slots.css';
	/**
	 * t487 컨텍스트 칩: 탭·필터 줄(watch)이 스크롤로 화면 위로 사라지면, 상단바 바로 아래 가운데에 작은 알약으로
	 * '지금 탭 · 필터'를 띄운다. 누르면 필터 요약 버튼과 같은 선택 창(PickerSheet, PPMB-48)이 열리고,
	 * 창 안에서 고른 값은 꼬리의 적용(체크)을 눌러야 반영된다(취소·바깥·Esc·뒤로 가기 = 그대로).
	 * - 적용: 바뀐 묶음의 onpick을 차례로 부른다. 탭(주소 이동, href 있는 묶음)이 바뀌었으면 그 이동 하나만 한다.
	 * - 자리: styles/slots.css(--mw-chip-top · --mw-col-left). 목차(오른쪽 위)는 data-mw-sticky로 이 칩을 재서 겹치면 그 아래로 내려간다(t510).
	 * - 보임 판단: IntersectionObserver(페이지 스크롤 기준, 상단바 높이만큼 위를 깎음). 내부 스크롤 상자와 무관.
	 */
	import PickerSheet from './picker/PickerSheet.svelte';
	import type { PickGroup, PickResult } from './picker/types';
	import type { ChipGroup } from './contextChip';

	let {
		watch,
		groups,
		label,
		note = '',
		testid = 'context-chip'
	}: {
		/** 지켜볼 탭·필터 줄 */
		watch: HTMLElement | undefined;
		groups: ChipGroup[];
		/** 접근성 이름 앞말(예: '부동산 보기') */
		label: string;
		/** 선택 창 밖에서 고른 조건(예: 브리핑 날짜·기간) — 요약 맨 앞에 글로만 보인다 */
		note?: string;
		testid?: string;
	} = $props();

	let gone = $state(false);
	let open = $state(false);
	/** 처음 누를 때까지 선택 창(닫힌 dialog)을 문서에 두지 않는다 */
	let used = $state(false);
	let root = $state<HTMLDivElement>();

	let summary = $derived(
		[note, ...groups.map((g) => g.options.find((o) => o.active)?.label)].filter(Boolean).join(' · ')
	);
	let show = $derived(gone || open);
	let pickGroups = $derived<PickGroup[]>(
		groups.map((g) => ({
			key: g.label,
			label: g.label,
			options: g.options.map((o) => ({ id: o.id, label: o.label })),
			value: g.options.find((o) => o.active)?.id ?? ''
		}))
	);

	$effect(() => {
		const el = watch;
		if (!el || !root) return;
		// 칩 자리(--mw-chip-top = 상단바 + 8px)에서 상단바 높이를 구한다(PC 60 · 모바일 52)
		const px = Math.max(0, (parseFloat(getComputedStyle(root).top) || 68) - 8);
		let raf = 0;
		const check = () => {
			raf = 0;
			const r = el.getBoundingClientRect();
			// 줄이 상단바 밑으로 완전히 지나갔을 때만(아직 아래에 있는 경우는 제외). 페이지 스크롤 기준 — 내부 스크롤 상자와 무관
			gone = r.height > 0 && r.bottom < px + 4;
		};
		const schedule = () => {
			if (!raf) raf = requestAnimationFrame(check);
		};
		// 교차 관찰(경계 넘을 때) + 스크롤·크기 변화(rAF 한 번으로 묶음)
		const io =
			typeof IntersectionObserver === 'undefined'
				? null
				: new IntersectionObserver(schedule, {
						rootMargin: `-${Math.round(px)}px 0px 0px 0px`,
						threshold: [0, 1]
					});
		io?.observe(el);
		window.addEventListener('scroll', schedule, { passive: true });
		window.addEventListener('resize', schedule, { passive: true });
		check();
		return () => {
			io?.disconnect();
			window.removeEventListener('scroll', schedule);
			window.removeEventListener('resize', schedule);
			if (raf) cancelAnimationFrame(raf);
		};
	});

	/** 적용: 바뀐 묶음만. 주소 이동(탭) 묶음이 바뀌었으면 그 하나만(이동 뒤 화면의 필터는 새 탭 것이므로) */
	function applyPicks(changed: PickResult) {
		const picks = groups
			.filter((g) => g.label in changed)
			.map((g) => g.options.find((o) => o.id === changed[g.label]))
			.filter((o): o is NonNullable<typeof o> => !!o);
		const nav = picks.find((o) => o.href);
		if (nav) {
			nav.onpick?.();
			return;
		}
		for (const o of picks) o.onpick?.();
	}
</script>

<div
	class="cc"
	class:show
	bind:this={root}
	data-testid={testid}
	data-show={show ? 'true' : undefined}
	data-mw-sticky={show ? 'on' : 'off'}
	inert={!show}
>
	<button
		type="button"
		class="chip"
		aria-haspopup="dialog"
		aria-expanded={open}
		aria-label="{label}: {summary}. 눌러서 바꾸기"
		onclick={() => ((used = true), (open = true))}
	>
		<span class="sum">{summary}</span>
		<svg class="chev" class:up={open} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
			><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
		>
	</button>
</div>
{#if used}<PickerSheet
		{open}
		title={label}
		groups={pickGroups}
		onclose={() => (open = false)}
		onapply={applyPicks}
		testid="{testid}-panel"
	/>{/if}

<style>
	.cc {
		position: fixed;
		top: var(--mw-chip-top, 68px);
		left: calc(var(--mw-col-left, 0px) + (100vw - var(--mw-col-left, 0px)) / 2);
		z-index: 45;
		display: flex;
		flex-direction: column;
		align-items: center;
		width: max-content;
		max-width: min(560px, calc(100vw - var(--mw-col-left) - 32px));
		transform: translate(-50%, -8px);
		opacity: 0;
		visibility: hidden;
		pointer-events: none;
		transition:
			transform var(--mw-dur-2) var(--mw-ease-in),
			opacity var(--mw-dur-2) var(--mw-ease-in),
			visibility 0s var(--mw-dur-2);
	}
	.cc.show {
		transform: translate(-50%, 0);
		opacity: 1;
		visibility: visible;
		pointer-events: auto;
		transition:
			transform var(--mw-dur-3) var(--mw-ease-out),
			opacity var(--mw-dur-3) var(--mw-ease-out),
			visibility 0s 0s;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		min-height: var(--mw-chip-h);
		padding: 6px 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		/* 불투명(아래 글자가 비치지 않게, 다크·라이트 공통 토큰) */
		background: var(--color-surface);
		box-shadow: var(--shadow-card);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.chip:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.sum {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chev {
		flex: none;
		color: var(--color-muted);
		transition: transform var(--mw-dur-2) var(--mw-ease-std);
	}
	.chev.up {
		transform: rotate(180deg);
	}
</style>
