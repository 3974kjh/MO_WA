<script lang="ts">
	/** G14b: 저장된 목표 카드 목록 + 4가지 상태 전환 */
	import {
		GOAL_STATUS_LABEL,
		normalizePlanStatus,
		type GoalPlanStatus,
		type SavedPlan
	} from '$lib/goal/savedPlan';

	let {
		plans,
		selectedId,
		available,
		onselect,
		onnew,
		onplans
	}: {
		plans: readonly SavedPlan[];
		selectedId: string | null;
		available: boolean;
		onselect: (p: SavedPlan) => void;
		onnew: () => void;
		onplans: (next: SavedPlan[]) => void;
	} = $props();

	let busy = $state(false);
	let err = $state<string | null>(null);
	const dis = $derived(!available || busy);

	const won = (raw: string) => {
		const n = Number(raw.replaceAll(',', '').trim());
		if (!Number.isFinite(n) || n <= 0) return '미입력';
		return n >= 1e8
			? (n / 1e8).toFixed(n % 1e8 === 0 ? 0 : 1) + '억'
			: n >= 1e4
				? Math.round(n / 1e4).toLocaleString('ko-KR') + '만'
				: n.toLocaleString('ko-KR') + '원';
	};

	const tgt = (p: SavedPlan) => {
		const v = p.form.targetValue.trim();
		if (!v) return '목표 미입력';
		return p.form.targetKind === 'amount'
			? won(v)
			: (p.form.targetKind === 'annualReturn' ? '연 ' : '누적 ') + v + '%';
	};

	async function act(p: SavedPlan, action: 'deactivate' | 'track' | 'untrack' | 'reactivate') {
		if (dis) return;
		busy = true;
		err = null;
		try {
			const { postPlanStatus } = await import('./planSave');
			const r = await postPlanStatus(p.id, action);
			if (r.type === 'success') {
				const d = r.data as { status?: GoalPlanStatus; savedPlans?: SavedPlan[] };
				if (Array.isArray(d.savedPlans)) onplans(d.savedPlans);
				else if (d.status) {
					const st = d.status;
					onplans(
						plans.map((x) =>
							x.id === p.id
								? { ...x, status: st }
								: st === 'tracking' && x.status === 'tracking'
									? { ...x, status: 'reviewed' }
									: x
						)
					);
				}
				return;
			}
			err =
				r.type === 'failure'
					? ((r.data as { message?: string } | undefined)?.message ?? '상태 변경 실패')
					: '상태 변경 실패';
		} catch {
			err = '연결 오류';
		} finally {
			busy = false;
		}
	}
</script>

<div class="gc" data-testid="goal-plan-cards">
	<div class="gc-r">
		<span class="gc-m">저장된 목표 {plans.length}개</span>
		<button
			type="button"
			class="gc-b"
			disabled={!available}
			onclick={onnew}
			data-testid="goal-new-card-btn">+ 새 목표 추가</button
		>
	</div>
	{#if err}<p class="gc-e" role="alert">{err}</p>{/if}
	<ul class="gc-u">
		{#each plans as p (p.id)}
			{@const st = normalizePlanStatus(p.status)}
			<li
				class="gc-c"
				data-st={st}
				data-sel={selectedId === p.id ? '1' : '0'}
				data-testid={'goal-card-' + p.id}
			>
				<div class="gc-r">
					<span class="gc-s" data-st={st} data-testid={'card-status-' + p.id}
						>{GOAL_STATUS_LABEL[st]}</span
					>
					{#if p.latestCheckAt}<span class="gc-m">최근 점검 {p.latestCheckAt}</span>{/if}
				</div>
				<button
					type="button"
					class="gc-t"
					onclick={() => onselect(p)}
					aria-pressed={selectedId === p.id}
					data-testid={'card-select-' + p.id}
				>
					<strong>{p.title || '이름 없는 목표'}</strong>
					<span class="gc-m"
						>{tgt(p)} · {p.form.targetDate || '날짜 미정'} · 월 {won(p.form.monthly)}</span
					>
				</button>
				<div class="gc-f">
					{#if st === 'pending_review'}<span class="gc-m gc-h">AI 점검 완료 후 추적 가능</span>{/if}
					{#if st === 'inactive'}<span class="gc-m gc-h">AI 추적·점검 제외</span>{/if}
					{#if st === 'reviewed'}
						<button
							type="button"
							class="gc-b gc-a"
							disabled={dis}
							onclick={() => act(p, 'track')}
							data-testid={'card-track-' + p.id}>추적 시작</button
						>
					{:else if st === 'tracking'}
						<button
							type="button"
							class="gc-b"
							disabled={dis}
							onclick={() => act(p, 'untrack')}
							data-testid={'card-untrack-' + p.id}>추적 해제</button
						>
					{/if}
					{#if st === 'inactive'}
						<button
							type="button"
							class="gc-b"
							disabled={dis}
							onclick={() => act(p, 'reactivate')}
							data-testid={'card-reactivate-' + p.id}>다시 켜기</button
						>
					{:else}
						<button
							type="button"
							class="gc-b"
							disabled={dis}
							onclick={() => act(p, 'deactivate')}
							data-testid={'card-deactivate-' + p.id}>비활성화</button
						>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
</div>

<style>
	.gc,
	.gc-u,
	.gc-c,
	.gc-t {
		display: grid;
		min-width: 0;
	}
	.gc {
		gap: 0.7rem;
	}
	.gc-u {
		list-style: none;
		margin: 0;
		padding: 0;
		gap: 0.6rem;
	}
	@media (min-width: 720px) {
		.gc-u {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.gc-r,
	.gc-f {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
		justify-content: space-between;
	}
	.gc-f {
		justify-content: flex-end;
		border-top: 1px solid var(--color-line);
		padding-top: 0.45rem;
	}
	.gc-c {
		gap: 0.45rem;
		padding: 0.8rem;
		border-radius: 12px;
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
	}
	.gc-c[data-sel='1'],
	.gc-s[data-st='tracking'],
	.gc-b.gc-a {
		border-color: var(--color-accent);
	}
	.gc-c[data-st='inactive'] {
		opacity: 0.62;
	}
	.gc-m {
		font-size: 0.78rem;
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.gc-h {
		margin-right: auto;
	}
	.gc-e {
		margin: 0;
		font-size: 0.8rem;
		color: var(--color-up);
	}
	.gc-s {
		font-size: 0.74rem;
		font-weight: 600;
		padding: 0.18rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		color: var(--color-muted);
	}
	.gc-s[data-st='tracking'],
	.gc-b.gc-a {
		color: var(--color-accent);
	}
	.gc-s[data-st='reviewed'] {
		color: var(--color-text);
	}
	.gc-t {
		gap: 0.2rem;
		text-align: left;
		background: none;
		border: 0;
		padding: 0.15rem 0;
		min-height: 44px;
		color: var(--color-text);
		cursor: pointer;
	}
	.gc-t strong {
		font-size: 0.96rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.gc-b {
		min-height: 44px;
		min-width: 44px;
		padding: 0 0.75rem;
		border-radius: 9px;
		border: 1px solid var(--color-line);
		background: none;
		color: var(--color-text);
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}
	.gc-b:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
</style>
