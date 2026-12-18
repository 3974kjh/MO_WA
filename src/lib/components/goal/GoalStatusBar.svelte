<script lang="ts">
	/**
	 * §35-4-4 상세 화면 목표 상태 줄(기존 목표만).
	 * 추적 시작/해제 · 비활성화/다시 켜기를 허브 카드에서 상세로 이동.
	 */
	import {
		GOAL_STATUS_ORDER,
		normalizePlanStatus,
		type GoalPlanStatus,
		type SavedPlan
	} from '$lib/goal/savedPlan';

	let {
		plan,
		plans,
		available = true,
		onplans,
		onannounce
	}: {
		plan: SavedPlan;
		plans: readonly SavedPlan[];
		available?: boolean;
		onplans: (next: SavedPlan[]) => void;
		onannounce?: (msg: string) => void;
	} = $props();

	let busy = $state(false);
	let err = $state<string | null>(null);

	const st = $derived<GoalPlanStatus>(normalizePlanStatus(plan.status));
	const desc = $derived(
		st === 'tracking'
			? '추적중인 목표예요'
			: st === 'reviewed'
				? 'AI 점검이 끝났어요'
				: st === 'inactive'
					? 'AI 추적·점검 제외'
					: 'AI 점검 완료 후 추적 가능'
	);

	function sortPlans(list: SavedPlan[]): SavedPlan[] {
		return [...list].sort((a, b) => {
			const oa = GOAL_STATUS_ORDER[normalizePlanStatus(a.status)];
			const ob = GOAL_STATUS_ORDER[normalizePlanStatus(b.status)];
			if (oa !== ob) return oa - ob;
			return b.updatedAt.localeCompare(a.updatedAt);
		});
	}

	async function run(action: 'deactivate' | 'track' | 'untrack' | 'reactivate') {
		if (busy || !available) return;
		busy = true;
		err = null;
		try {
			const { postPlanStatus } = await import('./planSave');
			const res = await postPlanStatus(plan.id, action);
			if (res.type === 'success' && res.data && (res.data as { ok?: boolean }).ok) {
				const d = res.data as {
					id?: string;
					planId?: string;
					status: GoalPlanStatus;
					version?: number;
					aiReviewedVersion?: number | null;
					updatedAt?: string;
				};
				const targetId = d.id ?? d.planId ?? plan.id;
				const next = sortPlans(
					plans.map((x) => {
						if (x.id === targetId) {
							return {
								...x,
								status: d.status,
								version: d.version ?? x.version,
								aiReviewedVersion:
									d.aiReviewedVersion !== undefined ? d.aiReviewedVersion : x.aiReviewedVersion,
								updatedAt: d.updatedAt ?? x.updatedAt
							};
						}
						if (d.status === 'tracking' && normalizePlanStatus(x.status) === 'tracking') {
							return { ...x, status: 'reviewed' as GoalPlanStatus };
						}
						return x;
					})
				);
				onplans(next);
				if (onannounce) onannounce('상태를 바꿨어요');
			} else if (res.type === 'failure') {
				err =
					(res.data as { message?: string } | undefined)?.message ??
					'상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
			} else {
				err = '상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
			}
		} catch {
			err = '네트워크 오류로 상태를 바꾸지 못했어요.';
		} finally {
			busy = false;
		}
	}
</script>

<div class="sbar" data-testid="goal-status-bar">
	<span class="sbar-desc">{desc}</span>
	{#if available}
		<div class="sbar-acts">
			{#if st === 'reviewed'}
				<button
					type="button"
					class="sbar-btn sbar-accent"
					disabled={busy}
					data-testid="goal-status-track"
					onclick={() => run('track')}
				>
					추적 시작
				</button>
			{:else if st === 'tracking'}
				<button
					type="button"
					class="sbar-btn"
					disabled={busy}
					data-testid="goal-status-untrack"
					onclick={() => run('untrack')}
				>
					추적 해제
				</button>
			{/if}
			{#if st === 'inactive'}
				<button
					type="button"
					class="sbar-btn"
					disabled={busy}
					data-testid="goal-status-reactivate"
					onclick={() => run('reactivate')}
				>
					다시 켜기
				</button>
			{:else}
				<button
					type="button"
					class="sbar-btn"
					disabled={busy}
					data-testid="goal-status-deactivate"
					onclick={() => run('deactivate')}
				>
					비활성화
				</button>
			{/if}
		</div>
	{/if}
</div>
{#if err}
	<p class="sbar-err" role="alert" data-testid="goal-status-err">{err}</p>
{/if}

<style>
	.sbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 12px;
		padding: 10px 14px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	.sbar-desc {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sbar-acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.sbar-btn {
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	.sbar-accent {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.sbar-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.sbar-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.sbar-err {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-warn);
	}
</style>
