<script lang="ts">
	/** B-4 핵심지표: 라벨/값 그리드(PC 4 · 태블릿 3 · 모바일 2열). 업종 평균이 있으면 값 아래 보조. 정의는 ⓘ 펼침. */
	import { plainNumber } from '$lib/charts/layout';
	import Money from '$lib/components/ui/Money.svelte';
	import type { StockProfilePayload } from '$lib/stocks/profile';

	let { metrics }: { metrics: StockProfilePayload['metrics'] } = $props();
	const SUFFIX: Record<string, string> = {
		'%': '%',
		x: '배',
		pp: '%p',
		shares: '주',
		USD: '',
		KRW: '',
		'': ''
	};
	const num = (v: number, unit: string) =>
		`${plainNumber(v, Math.abs(v) >= 1000 ? 0 : unit === 'x' || unit === '%' || unit === 'pp' ? 2 : 2)}${SUFFIX[unit] ?? ''}`;
	let open = $state<string | null>(null);
</script>

<dl class="mg">
	{#each metrics as m (m.key)}
		<div class="cell">
			<dt class="text-sm">
				{m.label}
				{#if m.note}
					<button
						type="button"
						class="info"
						aria-expanded={open === m.key}
						aria-label="{m.label} 설명"
						onclick={() => (open = open === m.key ? null : m.key)}>ⓘ</button
					>
				{/if}
			</dt>
			<dd>
				<span class="v num">
					{#if m.value == null}—
					{:else if m.unit === 'KRW' || m.unit === 'USD'}<Money
							value={m.value}
							currency={m.unit}
							label={m.label}
						/>
					{:else}{num(m.value, m.unit)}{/if}
				</span>
				{#if m.sector_avg != null}<span class="sub">업종 {num(m.sector_avg, m.unit)}</span>{/if}
				{#if m.note && open === m.key}<span class="sub">{m.note}</span>{/if}
			</dd>
		</div>
	{/each}
</dl>

<style>
	.mg {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 12px;
		margin: 0;
	}
	@media (max-width: 1023px) {
		.mg {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (max-width: 639px) {
		.mg {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	dt {
		display: flex;
		align-items: center;
		gap: 2px;
		color: var(--color-muted);
	}
	dd {
		margin: 2px 0 0;
	}
	.v {
		display: block;
		font-size: var(--text-lg);
		font-weight: 600;
	}
	.sub {
		display: block;
		margin-top: 2px;
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.info {
		min-width: 40px;
		min-height: 40px;
		margin: -10px 0;
		background: none;
		border: 0;
		color: var(--color-muted);
	}
</style>
