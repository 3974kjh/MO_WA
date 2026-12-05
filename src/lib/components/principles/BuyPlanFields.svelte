<script lang="ts">
	/**
	 * 계획서 필수 항목 블록 (handoff §27-5 · §26 D-3 재사용).
	 * - mode='rule': 원칙의 기준·예시값(PRINCIPLE_PLAN_FIELDS). 'plan': 계획서 meta를 planViewFromMeta로 바꾼 값(Q-33 후 계획서 상세).
	 * - 색: 회차 막대는 accent 한 색. ▲▼ 색은 부호 붙은 T·손절선 값에만. 화면 표시만(저장·계산값 저장 없음).
	 */
	import Icon from '$lib/components/ui/Icon.svelte';
	import Info from '@lucide/svelte/icons/info';
	import { PRINCIPLE_PLAN_FLOWS, type PlanFieldsView } from '$lib/principles/planFields';
	import { diagram } from '$lib/diagram/action';
	import RichText from './RichText.svelte';

	let {
		view,
		mode = 'rule',
		basisNote = null,
		headingId = 'plan-fields-title',
		id = undefined
	}: {
		view: PlanFieldsView;
		mode?: 'rule' | 'plan';
		/** 정리 기준 판이 현행과 다를 때 한 줄 */
		basisNote?: string | null;
		headingId?: string;
		/** 앵커(원칙 화면에서 'sec-8-plan') */
		id?: string;
	} = $props();

	let maxW = $derived(Math.max(1, ...(view.tranche?.weights ?? [1])));
	const arrow = (s?: 'up' | 'down') => (s === 'up' ? '▲' : s === 'down' ? '▼' : '');
</script>

<div class="plan" {id} aria-labelledby={headingId}>
	<div class="plan-head">
		<h3 id={headingId}>계획서 필수 항목</h3>
		{#if mode === 'rule'}
			<p class="plan-sub">
				종목별 매수 계획서에 적는 값이에요. 숫자는 이 판에 적힌 <strong>기준·예시</strong>이고, 실제
				값은 계획서마다 달라요.
			</p>
		{/if}
		{#if basisNote}<p class="plan-sub">{basisNote}</p>{/if}
	</div>

	<dl class="kpis">
		{#each view.kpis as k (k.label)}
			<div class="kpi">
				<dt class="k-l">{k.label}</dt>
				<dd class="k-v num" class:up={k.sign === 'up'} class:down={k.sign === 'down'}>
					{#if k.sign}<span aria-hidden="true">{arrow(k.sign)}</span><span class="sr-only"
							>{k.sign === 'up' ? '상승 기준' : '하락 기준'}</span
						>{/if}{k.value}
				</dd>
				{#if k.sub}<dd class="k-s">{k.sub}</dd>{/if}
			</div>
		{/each}
	</dl>

	{#if view.tranche && view.tranche.weights.length}
		{@const t = view.tranche}
		<div class="tr-box">
			<div class="tr-h">
				<span>{t.title}</span>
				{#if t.note}<span class="tr-note">{t.note}</span>{/if}
			</div>
			<ol
				class="tranche"
				role="img"
				aria-label="{t.title}: {t.weights.map((w, i) => `${i + 1}회차 ${w}%`).join(', ')}"
			>
				{#each t.weights as w, i (i)}
					<li>
						<span class="pct num">{w}%</span>
						<span class="bar" style="--h:{Math.max(0, w) / maxW}"></span>
						<span class="tn">{i + 1}회차</span>
					</li>
				{/each}
			</ol>
		</div>
	{/if}

	{#if mode === 'rule'}
		<!-- 9·10절 규칙 흐름도(t479). 그림은 마운트 뒤 브라우저에서만 그린다(아래 표의 같은 규칙을 그림으로) -->
		<div class="flows">
			{#each PRINCIPLE_PLAN_FLOWS as f (f.title)}
				<figure
					class="dg-fig flow-fig"
					use:diagram={{ kind: 'flow', items: f.items, title: f.title }}
				>
					<figcaption class="dg-cap">{f.title}</figcaption>
				</figure>
			{/each}
		</div>
	{/if}

	<dl class="plan-dl">
		{#each view.rows as r (r.label)}
			<div>
				<dt>{r.label}</dt>
				<dd>
					<RichText text={r.value} />{#if r.since}<span class="since">{r.since}</span>{/if}
				</dd>
			</div>
		{/each}
	</dl>

	<p class="plan-foot">
		<Icon icon={Info} size={14} />매수 계획서 점검 기준이며 매수 신호가 아니에요.
	</p>
</div>

<style>
	.plan {
		container-type: inline-size;
		margin-top: 20px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		scroll-margin-top: 108px;
	}
	@media (min-width: 640px) {
		.plan {
			scroll-margin-top: 76px;
		}
	}
	.plan-head h3 {
		margin: 0 0 2px;
		font-size: var(--text-lg);
		font-weight: 700;
	}
	.plan-sub {
		margin: 0;
		color: var(--color-muted);
		font-size: var(--text-base);
		line-height: 1.5;
	}
	.flows {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
	}
	@container (min-width: 720px) {
		.flows {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.flow-fig {
		margin: 0;
		min-width: 0;
	}
	.kpis {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
		margin: 0;
	}
	@container (min-width: 560px) {
		.kpis {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	.kpi {
		background: var(--color-surface-2);
		border-radius: 10px;
		padding: 12px 14px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.kpi dd {
		margin: 0;
	}
	.k-l {
		font-size: var(--text-sm);
		color: var(--color-muted);
		line-height: 1.25rem;
	}
	.k-v {
		font-size: 20px;
		line-height: 28px;
		font-weight: 700;
	}
	.k-v.up {
		color: var(--color-up);
	}
	.k-v.down {
		color: var(--color-down);
	}
	.k-v span[aria-hidden] {
		font-size: 13px;
		margin-right: 2px;
		vertical-align: 2px;
	}
	.k-s {
		font-size: var(--text-sm);
		color: var(--color-muted);
		line-height: 1.25rem;
	}
	.num {
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
	}
	.tr-box {
		border: 1px solid var(--color-line);
		border-radius: 10px;
		padding: 12px 14px;
		overflow-x: auto;
	}
	.tr-h {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px 12px;
		font-size: var(--text-base);
		font-weight: 600;
		margin-bottom: 10px;
	}
	.tr-note {
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--color-muted);
	}
	.tranche {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		gap: 8px;
		align-items: flex-end;
		min-width: 280px;
	}
	.tranche li {
		flex: 1;
		min-width: 48px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		margin: 0;
	}
	.pct {
		font-size: var(--text-base);
		font-weight: 700;
		line-height: 1.25rem;
	}
	.bar {
		display: block;
		width: 100%;
		max-width: 64px;
		height: max(6px, calc(var(--h) * 80px));
		background: var(--color-accent);
		border-radius: 4px 4px 0 0;
	}
	@media (min-width: 640px) {
		.bar {
			height: max(6px, calc(var(--h) * 96px));
		}
	}
	.tn {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
	}
	.plan-dl {
		margin: 0;
		border-top: 1px solid var(--color-line);
	}
	.plan-dl > div {
		display: grid;
		grid-template-columns: 1fr;
		gap: 2px;
		padding: 10px 0;
		border-bottom: 1px solid var(--color-line);
	}
	@container (min-width: 480px) {
		.plan-dl > div {
			grid-template-columns: 150px minmax(0, 1fr);
			gap: 16px;
		}
	}
	.plan-dl dt {
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--color-muted);
		line-height: 1.65rem;
	}
	.plan-dl dd {
		margin: 0;
		font-size: var(--text-md);
		line-height: 1.65;
	}
	.since {
		font-size: var(--text-sm);
		color: var(--color-muted);
		white-space: nowrap;
	}
	.since::before {
		content: ' · ';
	}
	.plan-foot {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
