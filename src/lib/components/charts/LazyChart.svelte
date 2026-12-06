<script lang="ts">
	/**
	 * 선·막대 차트 지연 로드 자리. 로드 전에는 연한 자리(aria-busy), 실패하면 같은 칸 안에서
	 * '불러오지 못했어요' + 새로고침(밀림 없음). load는 lazyImport().load 같은 재호출 가능한 로더.
	 * 옛 배포 청크 404는 lazyImport 쪽이 60초 가드 안에서 한 번만 새로고침으로 복구한다.
	 * kind='treemap': 트리맵 모양 그대로 자리를 잡는다(합계 줄 + 100:62 상자 + 상세 줄 + 범례 줄 수) — 로드 뒤 카드가 늘지 않게.
	 */
	import type { Component } from 'svelte';
	import ChartPending from './ChartPending.svelte';
	import { treemapRowShape } from '$lib/charts/treemapRows';

	let {
		load,
		height,
		props = {},
		onretry,
		kind = 'chart'
	}: {
		load: () => Promise<{ default: Component<any> }>; // eslint-disable-line @typescript-eslint/no-explicit-any
		height: 180 | 200 | 260;
		props?: Record<string, unknown>;
		onretry?: () => void;
		kind?: 'chart' | 'treemap';
	} = $props();

	let tm = $derived(
		kind === 'treemap'
			? treemapRowShape((props.items as readonly { value: number }[] | undefined) ?? [])
			: { rows: 0, grouped: false }
	);
	// 범례 한 줄 42px(누르기 쉬운 이름 버튼), '기타'의 묶인 이름 줄 +22px
	let legH = $derived(Math.max(1, tm.rows) * 42 + (tm.grouped ? 22 : 0));
</script>

{#snippet pending()}
	{#if kind === 'treemap'}
		<div class="tm-pend" aria-busy="true" data-testid="tm-pending">
			{#if props.total !== undefined}<div class="tp-total"></div>{/if}
			{#if tm.rows > 0}<div class="tp-box"></div>
				<div class="tp-detail"></div>{/if}
			<div class="tp-leg" style:height="{legH}px"></div>
		</div>
	{:else}
		<ChartPending {height} />
	{/if}
{/snippet}

{#await load()}
	{@render pending()}
{:then { default: Comp }}
	<Comp {...props} />
{:catch}
	<ChartPending {height} failed {onretry} />
{/await}

<style>
	.tm-pend {
		width: 100%;
	}
	.tp-total {
		height: 27px;
		margin-bottom: 10px;
	}
	.tp-box {
		width: 100%;
		aspect-ratio: 100 / 62;
		min-height: 180px;
		background: var(--color-surface-2);
		border-radius: var(--radius-md);
	}
	.tp-detail {
		height: calc(3.2em + 12px);
		font-size: var(--text-sm);
	}
</style>
