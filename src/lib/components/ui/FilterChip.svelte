<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		pressed = false,
		onclick,
		count,
		name,
		value,
		title,
		form,
		children
	}: {
		pressed?: boolean;
		onclick?: (e: MouseEvent) => void;
		/** 칩 옆 건수(선택) */
		count?: number;
		/**
		 * 선택: GET 폼 안에서 submit 버튼으로 둔다(하이드레이션 전에 눌러도 `?name=value`로 이동 — 점진적 향상).
		 * 하이드레이션 뒤에는 onclick이 preventDefault로 폼 전송을 막고 클라이언트 이동을 한다.
		 */
		name?: string;
		value?: string;
		/** 160px 말줄임에 잘린 전체 이름(없으면 안 붙임) */
		title?: string;
		/** 선택: 칩이 폼 밖(시트·팝오버)에 있어도 이 id의 폼으로 전송(저널 더보기 시트) */
		form?: string;
		children: Snippet;
	} = $props();
</script>

<button
	type={name ? 'submit' : 'button'}
	{name}
	{value}
	{form}
	class="chip {pressed ? 'preset-filled-brand' : 'preset-outlined-surface-500'}"
	aria-pressed={pressed}
	{title}
	{onclick}
	><span class="lbl">{@render children()}</span>{#if count != null}<span class="count num"
			>{count}</span
		>{/if}</button
>

<style>
	/* DS §7-0: chip preset-outlined-surface-500 / 선택 preset-filled-brand, 클릭 40(overrides .chip).
	   §29: 칩 안은 줄바꿈 금지(v1.3 줄바꿈 허용 폐기) — 줄어들지 않고(flex:none) 160px에서 말줄임 */
	.chip {
		flex: none;
		gap: 6px;
		max-width: 160px;
		padding-inline: 12px;
		border-radius: var(--radius-full);
		font-size: var(--text-sm);
		line-height: 1.25;
		white-space: nowrap;
	}
	.lbl {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.count {
		font-size: var(--text-xs);
		opacity: 0.85;
	}
	.chip[aria-pressed='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip[aria-pressed='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
</style>
