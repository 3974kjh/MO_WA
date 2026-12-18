<script lang="ts">
	/**
	 * §35-3-2 핵심 요약 카드: 필요 연수익률 · 달성 가능성 · 판정 한 줄 · 하위 5% · 원 단위 정확값.
	 */
	import Card from '$lib/components/ui/Card.svelte';
	import type { GoalFormRaw } from '$lib/goal/form';
	import type { GoalView } from '$lib/goal/view';
	import { VERDICT_HOLD_REASON, VERDICT_LABEL, VERDICT_PENDING_TEXT } from './copy';

	let {
		view,
		form
	}: {
		view: GoalView;
		form: GoalFormRaw;
	} = $props();

	function fmtExact(raw: string): string {
		const cleaned = raw.replace(/[,\s]/g, '');
		if (!cleaned || !/^\d+$/.test(cleaned)) return '미입력';
		return Number(cleaned).toLocaleString('ko-KR') + '원';
	}

	const exactLine = $derived.by(() => {
		const parts: string[] = [];
		if (form.targetKind === 'amount') {
			parts.push('목표 ' + fmtExact(form.targetValue));
		} else if (form.targetValue.trim()) {
			parts.push(
				(form.targetKind === 'annualReturn' ? '목표 연 ' : '목표 총 ') +
					form.targetValue.trim() +
					'%'
			);
		}
		parts.push('시작 ' + fmtExact(form.start));
		parts.push('월 ' + fmtExact(form.monthly));
		if (form.targetDate) parts.push('목표일 ' + form.targetDate);
		return parts.join(' · ');
	});

	const hasCalc = $derived(view.status === 'ok');
	const verdictText = $derived.by(() => {
		const v = view.verdict;
		if (!v || v.kind === 'pending') return VERDICT_PENDING_TEXT;
		if (v.kind === 'hold') {
			const r =
				v.reasons.map((x) => VERDICT_HOLD_REASON[x] ?? null).filter(Boolean)[0] ??
				'과거 데이터 조건을 채우지 못했어요';
			return '판단 보류 · ' + r;
		}
		return VERDICT_LABEL[v.kind];
	});
</script>

<Card>
	<div class="sum" data-testid="goal-summary-card">
		<div class="sum-kpis">
			<div class="sum-cell" data-testid="goal-kpi-required">
				<span class="sum-label">필요 연수익률</span>
				<strong class="sum-val" data-testid="goal-kpi-value">
					{hasCalc ? view.kpi.required.text : '—'}
				</strong>
				{#if hasCalc && view.kpi.required.foot}
					<span class="sum-foot">{view.kpi.required.foot}</span>
				{/if}
			</div>
			<div class="sum-cell" data-testid="goal-kpi-probability">
				<span class="sum-label">달성 가능성</span>
				<strong class="sum-val" data-testid="goal-kpi-value">
					{hasCalc ? view.kpi.probability.text : '—'}
				</strong>
			</div>
		</div>

		{#if hasCalc && view.verdict}
			<p class="sum-verdict" data-testid="goal-verdict-line">{verdictText}</p>
			<p class="sum-sub" data-testid="goal-kpi-worst">
				하위 5% 경로 <span data-testid="goal-kpi-value">{view.kpi.worst.text}</span> · {view.kpi
					.worst.foot || '과거 데이터 기준'}
			</p>
		{:else}
			<p class="sum-empty">목표 금액과 기간을 넣으면 계산해요.</p>
		{/if}

		<p class="sum-exact" data-testid="goal-summary-exact">{exactLine}</p>
	</div>
</Card>

<style>
	.sum {
		display: grid;
		gap: 10px;
	}
	.sum-kpis {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	.sum-cell {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.sum-label {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sum-val {
		font-size: var(--text-2xl);
		font-weight: 700;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
		word-break: keep-all;
	}
	.sum-verdict {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--color-text);
		word-break: keep-all;
	}
	.sum-foot {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sum-sub {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
		word-break: keep-all;
	}
	.sum-empty {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-muted);
	}
	.sum-exact {
		margin: 0;
		padding-top: 8px;
		border-top: 1px solid var(--color-line);
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
</style>
