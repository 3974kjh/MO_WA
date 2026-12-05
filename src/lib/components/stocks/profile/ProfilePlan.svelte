<script lang="ts">
	/** B-4 매수계획: 필드 목록 + 분할 단계 가로 막대(체결 chart-1 / 남은 칸 surface-2) + 트리거. 없으면 작은 빈 상태(버튼 없음). */
	import { type StockProfilePayload } from '$lib/stocks/profile';
	import { unitPrice } from '$lib/stocks/view';
	import { diagram } from '$lib/diagram/action';

	let { plan, currency }: { plan: StockProfilePayload['plan']; currency: 'KRW' | 'USD' } = $props();
	let next = $derived(plan?.steps.find((s) => !s.filled) ?? null);
	/** 분할 단계 흐름도(t479): 단계 → 다음 단계, 설명 = 체결 또는 집행 조건. 강조 = 다음에 살 단계 */
	let flow = $derived(
		plan && plan.steps.length >= 2
			? {
					kind: 'chain' as const,
					title: '분할 매수 단계 흐름',
					items: plan.steps.map((s) => ({
						title: `${s.label} ${s.ratio_pct}%`,
						sub: s.filled ? '체결' : (s.condition ?? '조건 미정')
					})),
					accent: next ? plan.steps.indexOf(next) : -1
				}
			: null
	);
</script>

{#if !plan}
	<div class="empty">
		<p class="text-sm"><b>매수 계획이 없어요</b></p>
		<p class="hint">봇에게 매수 계획을 요청하면 여기에 보여요</p>
	</div>
{:else}
	<p class="st text-sm">
		<b>{plan.status}</b>{#if plan.alignment}<span class="pchip text-xs">{plan.alignment}</span>{/if}
	</p>
	{#if plan.align_reason}<p class="hint">{plan.align_reason}</p>{/if}
	{#if plan.fields.length}
		<dl class="kv text-sm">
			{#each plan.fields as f, i (i)}<div>
					<dt>{f.label}</dt>
					<dd>{f.value}</dd>
				</div>{/each}
		</dl>
	{/if}
	{#if plan.steps.length}
		<div
			class="steps"
			role="img"
			aria-label="분할 단계 {plan.steps
				.map((s) => `${s.label} ${s.ratio_pct}% ${s.filled ? '체결' : '남음'}`)
				.join(', ')}"
		>
			{#each plan.steps as s, i (i)}
				<span class="step" class:filled={s.filled} style:flex-grow={Math.max(1, s.ratio_pct)}
					>{s.label}</span
				>
			{/each}
		</div>
		{#if next?.condition}<p class="hint">다음 {next.label}: {next.condition}</p>{/if}
		{#if flow}<figure class="dg-fig pflow" use:diagram={flow}></figure>{/if}
	{/if}
	{#if plan.triggers.length}
		<ul class="tg text-sm">
			{#each plan.triggers as t, i (i)}
				<li>
					{t.label} <b class="num">{unitPrice(t.price, currency)}</b>
					{t.direction === 'below' ? '이하' : '이상'}
				</li>
			{/each}
		</ul>
	{/if}
{/if}

<style>
	.pflow {
		margin: 10px 0 0;
	}
	.st {
		display: flex;
		gap: 6px;
		align-items: center;
		margin: 0;
	}
	.pchip {
		padding: 1px 8px;
		border-radius: 6px;
		background: var(--color-surface-2);
		color: var(--color-muted);
	}
	.hint {
		margin: 4px 0 0;
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.kv {
		margin: 8px 0 0;
	}
	.kv div {
		display: flex;
		gap: 8px;
		padding: 6px 0;
		border-top: 1px solid var(--color-line);
	}
	.kv dt {
		flex: 0 0 72px;
		color: var(--color-muted);
	}
	.kv dd {
		margin: 0;
	}
	.steps {
		display: flex;
		gap: 2px;
		margin-top: 10px;
		overflow: hidden;
		border-radius: 6px;
	}
	.step {
		flex-basis: 0;
		padding: 4px 6px;
		background: var(--color-surface-2);
		color: var(--color-muted);
		font-size: var(--text-xs);
		text-align: center;
		white-space: nowrap;
	}
	.step.filled {
		background: var(--color-chart-1);
		color: var(--color-on-accent);
	}
	.tg {
		margin: 8px 0 0;
		padding-left: 0;
	}
	.empty p {
		margin: 0;
	}
</style>
