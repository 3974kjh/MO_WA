<script lang="ts">
	/** t486 공통 내부 스크롤 상자(옵트인) — 표·목록을 컴포넌트 안에서만 스크롤(styles/scroll.css · actions/vscroll) */
	import type { Snippet } from 'svelte';
	import { vscroll } from '$lib/actions/vscroll';
	// t488: 내부 스크롤은 시세 동향 표에만 남아 전역이 아니라 이 상자를 쓰는 화면에서만 받는다
	import '$lib/styles/scroll.css';

	let {
		label,
		max,
		bg,
		class: cls = '',
		testid,
		children
	}: {
		/** 스크린리더용 영역 이름(예: '보유 종목 표') */
		label: string;
		/** 최대 높이 덮어쓰기(CSS 길이). 기본은 화면 높이 기준 --mw-sbx-max */
		max?: string;
		/** 페이드 색(기본 surface). 캔버스 위 목록이면 var(--color-canvas) */
		bg?: string;
		class?: string;
		testid?: string;
		children: Snippet;
	} = $props();
</script>

<div class="mw-sbx {cls}" style:--sbx-max={max} style:--sbx-bg={bg}>
	<div class="mw-sbx-in" use:vscroll={label} data-testid={testid}>
		{@render children()}
	</div>
	<span class="mw-sbx-f t" aria-hidden="true"></span>
	<span class="mw-sbx-f b" aria-hidden="true"></span>
	<!-- §30 P0-4: 가로 넘침 단서(오른쪽·왼쪽 24px 페이드) -->
	<span class="mw-sbx-f l" aria-hidden="true"></span>
	<span class="mw-sbx-f r" aria-hidden="true"></span>
</div>
