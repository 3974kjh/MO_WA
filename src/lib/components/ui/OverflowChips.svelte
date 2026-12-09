<script lang="ts">
	/**
	 * §29 칩 줄 넘침 — 한 줄에 들어가는 칩만 보이고, 끝에 '더보기 +N'. 모바일(<640)은 바닥 시트, ≥640은 팝오버.
	 * 이 파일은 칩 줄 마크업만(처음 화면 크기를 아끼려고): 폭 측정·더보기 버튼·시트/팝오버는 따로 받는 액션(overflowFit)이
	 * 붙인다. 받기 전(SSR·하이드레이션 전)에는 한 줄 높이로 자른 모양이라 첫 줄에 통째로 들어가는 칩만 보인다.
	 * 고르면 바로 적용(onchange) + 닫힘. 고른 칩이 줄에서 밀리면 더보기 바로 앞으로 올려 보인다(CSS order).
	 */
	import { overflowFit } from '$lib/actions/overflowFit';
	import FilterChip from './FilterChip.svelte';
	import type { ChipItem } from './overflowChips';

	let {
		items,
		value,
		onchange,
		label,
		moreLabel,
		defaultId,
		onreset,
		fallback = 'clip',
		form,
		name
	}: {
		/** 첫 항목 = 기본값(예: 전체). 순서가 곧 표시 순서 */
		items: ChipItem[];
		value: string;
		/** 고르면 즉시 부른다(줄 위 칩·시트·팝오버 모두). e는 클릭 이벤트(GET 폼 칩의 기본 전송을 막을 때 쓴다) */
		onchange: (id: string, e?: MouseEvent) => void;
		/** 줄 role=group 이름 · 시트 제목 */
		label: string;
		/** 더보기 버튼 접근성 이름(기본 '필터 더보기') */
		moreLabel?: string;
		/** 이것과 다르면 '필터 초기화'를 보인다(기본 첫 항목) */
		defaultId?: string;
		/** 기본은 onchange(defaultId). 페이지가 다른 조건도 같이 풀 때만 */
		onreset?: () => void;
		/** 측정 전 모양: 'clip' = 첫 줄에 통째로 들어가는 칩만, 'scroll' = 가로로 밀어서(JS 없이도 눌러 쓰는 폼) */
		fallback?: 'clip' | 'scroll';
		/** GET 폼 submit 칩: 폼 id · 필드 이름 */
		form?: string;
		name?: string;
	} = $props();
</script>

<div class="oc" data-fallback={fallback}>
	<div
		class="oc-row"
		role="group"
		aria-label={label}
		use:overflowFit={{ items, value, defaultId, label, moreLabel, onchange, onreset, form, name }}
	>
		{#each items as it (it.id)}
			<FilterChip
				pressed={value === it.id}
				count={it.count}
				title={it.label}
				{form}
				{name}
				value={name ? it.id : undefined}
				onclick={(e) => onchange(it.id, e)}>{it.label}</FilterChip
			>
		{/each}
	</div>
</div>

<style>
	.oc {
		min-width: 0;
	}
	.oc-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		max-height: 40px;
		overflow: hidden;
	}
	/* 저널 GET 폼: JS 전에도 끝까지 닿게 가로 밀기(스크롤바 숨김).
	   L-1: 폭 측정 청크가 끝내 안 오면(data-fit-failed, 액션이 붙임) 같은 모양으로 모든 칩에 닿게 한다 */
	.oc[data-fallback='scroll'] .oc-row,
	.oc :global(.oc-row[data-fit-failed]) {
		flex-wrap: nowrap;
		overflow-x: auto;
		max-height: none;
		scrollbar-width: none;
	}
</style>
