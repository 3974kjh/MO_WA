<script lang="ts">
	/**
	 * 목록 날짜 필터(사용자 제보 2026-11-29: 날짜 칸이 빈 네모로만 보임).
	 * - 겉모양은 검색창과 같은 mw-input-group(높이·테두리·radius·포커스 고리). 빈 상태 = 달력 아이콘 + '날짜 선택'(muted),
	 *   고른 뒤 = 아이콘 + '11월 25일 (수)'(ink) + 지우기 X(보이는 32, 누름 44).
	 * - 실제 입력은 네이티브 date input을 상자 전체에 투명하게 깔아 탭·클릭 어디서나 브라우저 날짜 선택기가 열린다.
	 *   브라우저 기본 빈 칸(연-월-일 자리표시)은 보이지 않는다. 접근성 이름 '날짜로 찾기[, 11월 25일 선택됨]'.
	 */
	import Calendar from '@lucide/svelte/icons/calendar';
	import X from '@lucide/svelte/icons/x';
	import { dateParts } from '$lib/routing/briefings';

	let {
		value,
		onchange,
		label = '날짜로 찾기',
		placeholder = '날짜 선택'
	}: {
		/** YYYY-MM-DD 또는 '' */
		value: string;
		onchange: (v: string) => void;
		label?: string;
		placeholder?: string;
	} = $props();

	let p = $derived(value ? dateParts(value) : null);
	let short = $derived(p ? `${p.month}월 ${p.day}일` : '');
	let input = $state<HTMLInputElement>();

	function openPicker() {
		// 데스크톱 Chrome은 글자 칸 클릭만으로는 선택기가 안 열린다 → 지원하면 직접 연다.
		try {
			input?.showPicker?.();
		} catch {
			/* 사용자 동작 밖이거나 미지원 — 네이티브 동작에 맡긴다 */
		}
	}
</script>

<div class="mw-input-group datef" class:set={!!p} data-testid="date-filter">
	<Calendar size={18} strokeWidth={1.8} aria-hidden="true" />
	<span class="txt" aria-hidden="true">{p ? `${short} (${p.weekday})` : placeholder}</span>
	<input
		bind:this={input}
		class="native"
		type="date"
		{value}
		aria-label={p ? `${label}, ${short} 선택됨` : label}
		onclick={openPicker}
		onchange={(e) => onchange(e.currentTarget.value)}
	/>
	{#if p}
		<button
			type="button"
			class="clear btn-icon"
			aria-label="날짜 지우기"
			onclick={() => onchange('')}><X size={18} strokeWidth={1.8} aria-hidden="true" /></button
		>
	{/if}
</div>

<style>
	.datef {
		position: relative;
		min-width: 132px;
		min-height: 40px;
		padding-right: 12px;
		cursor: pointer;
	}
	.datef.set {
		padding-right: 4px;
	}
	.txt {
		flex: 1;
		min-width: 0;
		font-size: 15px;
		line-height: 1.25rem;
		color: var(--color-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.set .txt {
		color: var(--color-ink);
	}
	/* 네이티브 입력: 상자 전체를 덮는 투명 층(글자·기본 빈 칸·달력 버튼 모두 안 보임) */
	/* 높이는 검색창과 같은 mw-input-group(PC·태블릿 40, 모바일 44). 누름 영역은 위아래 2px씩 넓혀 늘 44 이상 */
	.datef .native {
		position: absolute;
		inset: -2px 0;
		height: calc(100% + 4px);
		width: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
		font-size: 16px; /* iOS 확대 방지 */
	}
	.native::-webkit-calendar-picker-indicator {
		position: absolute;
		inset: 0;
		width: auto;
		height: auto;
		cursor: pointer;
	}
	/* 지우기: 보이는 32, 누름 44(::after), 네이티브 층 위 */
	.datef .clear {
		position: relative;
		z-index: 1;
		flex: none;
		width: 32px;
		height: 32px;
		border: 0;
		background: transparent;
		color: var(--color-muted);
	}
	.datef .clear::after {
		content: '';
		position: absolute;
		inset: -6px;
	}
	.datef .clear:hover {
		color: var(--color-text);
	}
</style>
