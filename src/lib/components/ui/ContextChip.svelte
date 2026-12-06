<script lang="ts" module>
	export type { ChipGroup, ChipOption } from './contextChip';
</script>

<script lang="ts">
	/**
	 * t487 컨텍스트 칩(지연 로드 껍데기). 화면 첫 로드 크기를 늘리지 않으려고 실제 칩(ContextChipView)은
	 * 페이지가 처음 스크롤될 때(또는 유휴 시간에) 따로 받는다. 속성은 그대로 넘긴다.
	 */
	import type { Component } from 'svelte';
	import type { ChipGroup as Groups } from './contextChip';

	let props: {
		watch: HTMLElement | undefined;
		groups: Groups[];
		label: string;
		note?: string;
		testid?: string;
	} = $props();

	let View = $state<Component<typeof props> | null>(null);
	$effect(() => {
		let done = false;
		const load = () => {
			if (done) return;
			done = true;
			window.removeEventListener('scroll', load);
			void import('./ContextChipView.svelte').then(
				(m) => (View = m.default as Component<typeof props>)
			);
		};
		window.addEventListener('scroll', load, { passive: true, once: true });
		const idle =
			window.requestIdleCallback?.(load, { timeout: 4000 }) ?? window.setTimeout(load, 2000);
		return () => {
			window.removeEventListener('scroll', load);
			if (window.cancelIdleCallback) window.cancelIdleCallback(idle as number);
			else clearTimeout(idle as number);
		};
	});
</script>

{#if View}<View {...props} />{/if}
