<script lang="ts">
	/**
	 * §35-4 쌓인 기록(점검 기록 · 저장·변경 이력).
	 * 상세를 열 때 GET /goal/history/<planId>로 해당 목표의 기록만 조회한다.
	 */
	import type {
		GoalCheckHistoryItem,
		GoalHistoryPayload,
		GoalRevisionHistoryItem
	} from '$lib/goal/history';
	import type { ThesisItem } from '$lib/goal/thesis';

	let {
		planId,
		refreshKey = 0,
		onthesisloaded
	}: {
		planId: string;
		refreshKey?: number;
		onthesisloaded?: (planId: string, items: ThesisItem[]) => void;
	} = $props();

	let loadState = $state<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
	let checks = $state<GoalCheckHistoryItem[]>([]);
	let checksTotal = $state(0);
	let checksHasMore = $state(false);
	let revisions = $state<GoalRevisionHistoryItem[]>([]);
	let revisionsTotal = $state(0);
	let revisionsHasMore = $state(false);
	let loadingMoreChecks = $state(false);
	let loadingMoreRevs = $state(false);

	let seq = 0;

	async function loadInitial(targetId: string) {
		const req = ++seq;
		loadState = 'loading';
		try {
			const res = await fetch('/goal/history/' + encodeURIComponent(targetId), {
				headers: { accept: 'application/json' }
			});
			if (req !== seq) return;
			if (!res.ok) {
				loadState = 'error';
				return;
			}
			const data = (await res.json()) as GoalHistoryPayload;
			if (req !== seq) return;
			if (data.status === 'unavailable') {
				loadState = 'unavailable';
				return;
			}
			checks = data.checks.items;
			checksTotal = data.checks.total;
			checksHasMore = data.checks.hasMore;
			revisions = data.revisions.items;
			revisionsTotal = data.revisions.total;
			revisionsHasMore = data.revisions.hasMore;
			loadState = 'ready';
			if (onthesisloaded && Array.isArray(data.thesisItems)) {
				onthesisloaded(targetId, data.thesisItems);
			}
		} catch {
			if (req === seq) loadState = 'error';
		}
	}

	async function loadMoreChecks() {
		if (loadingMoreChecks || !checksHasMore) return;
		loadingMoreChecks = true;
		try {
			const res = await fetch(
				'/goal/history/' +
					encodeURIComponent(planId) +
					'?checksOffset=' +
					checks.length +
					'&revisionsLimit=1',
				{ headers: { accept: 'application/json' } }
			);
			if (!res.ok) return;
			const data = (await res.json()) as GoalHistoryPayload;
			if (data.status === 'ready') {
				const seen = new Set(checks.map((c) => c.id));
				checks = [...checks, ...data.checks.items.filter((c) => !seen.has(c.id))];
				checksTotal = data.checks.total;
				checksHasMore = data.checks.hasMore;
			}
		} finally {
			loadingMoreChecks = false;
		}
	}

	async function loadMoreRevisions() {
		if (loadingMoreRevs || !revisionsHasMore) return;
		loadingMoreRevs = true;
		try {
			const res = await fetch(
				'/goal/history/' +
					encodeURIComponent(planId) +
					'?revisionsOffset=' +
					revisions.length +
					'&checksLimit=1',
				{ headers: { accept: 'application/json' } }
			);
			if (!res.ok) return;
			const data = (await res.json()) as GoalHistoryPayload;
			if (data.status === 'ready') {
				const seen = new Set(revisions.map((r) => r.id));
				revisions = [...revisions, ...data.revisions.items.filter((r) => !seen.has(r.id))];
				revisionsTotal = data.revisions.total;
				revisionsHasMore = data.revisions.hasMore;
			}
		} finally {
			loadingMoreRevs = false;
		}
	}

	$effect(() => {
		const id = planId;
		void refreshKey;
		if (id) loadInitial(id);
	});
</script>

<section class="hist" data-testid="goal-history" aria-label="쌓인 기록">
	<h2 class="hist-h">쌓인 기록</h2>
	<p class="hist-desc">
		목표를 수정할 때마다 변경 이력이 쌓이고, AI·직접 점검 결과가 시간순으로 남아요. 전략이 잘 맞는지
		비교해 볼 수 있어요.
	</p>

	{#if loadState === 'loading'}
		<div class="hist-grid">
			<div class="hist-box hist-skel" aria-busy="true">불러오는 중…</div>
			<div class="hist-box hist-skel" aria-busy="true">불러오는 중…</div>
		</div>
	{:else if loadState === 'unavailable'}
		<div class="hist-box">
			<p class="hist-empty">기록 기능은 준비 중이에요.</p>
		</div>
	{:else if loadState === 'error'}
		<div class="hist-box">
			<p class="hist-empty">기록을 불러오지 못했어요.</p>
			<button type="button" class="hist-btn" onclick={() => loadInitial(planId)}>
				다시 시도하기
			</button>
		</div>
	{:else}
		<div class="hist-grid">
			<div class="hist-box" data-testid="goal-history-checks">
				<div class="hist-subhead">
					<h3 class="hist-sub">점검 기록</h3>
					<span class="hist-cnt">{checksTotal}건</span>
				</div>
				{#if checks.length === 0}
					<p class="hist-empty">
						아직 점검 기록이 없어요. 저장한 목표는 다음 AI 점검부터 자동으로 쌓여요.
					</p>
				{:else}
					<ul class="hist-list">
						{#each checks as c (c.id)}
							<li class="hist-item" data-testid="goal-check-item">
								<div class="hist-meta">
									<span class="hist-date">{c.asOf}</span>
									<span class="hist-badge">{c.sourceLabel}</span>
									<span>{c.kindLabel}</span>
									<span>v{c.planVersion} 기준</span>
								</div>
								<p class="hist-sum">{c.summary}</p>
								{#if c.note && c.note !== c.summary}
									<p class="hist-note">{c.note}</p>
								{/if}
							</li>
						{/each}
					</ul>
					{#if checksHasMore}
						<button
							type="button"
							class="hist-btn"
							disabled={loadingMoreChecks}
							onclick={loadMoreChecks}
						>
							이전 기록 더 보기
						</button>
					{/if}
				{/if}
			</div>

			<div class="hist-box" data-testid="goal-history-revisions">
				<div class="hist-subhead">
					<h3 class="hist-sub">저장·변경 이력</h3>
					<span class="hist-cnt">{revisionsTotal}건</span>
				</div>
				{#if revisions.length === 0}
					<p class="hist-empty">아직 저장된 이력이 없어요.</p>
				{:else}
					<ul class="hist-list">
						{#each revisions as r (r.id)}
							<li class="hist-item" data-testid="goal-revision-item">
								<div class="hist-meta">
									<strong class="hist-ver">v{r.version}</strong>
									<span class="hist-date">{r.createdAtKst}</span>
								</div>
								{#if r.summary}
									<p class="hist-diff">{r.summary}</p>
								{/if}
								{#if r.reason}
									<p class="hist-subnote">이유: {r.reason}</p>
								{/if}
								{#if r.hasJournalEntry}
									<p class="hist-subnote">매매일지에 기록됨</p>
								{/if}
							</li>
						{/each}
					</ul>
					{#if revisionsHasMore}
						<button
							type="button"
							class="hist-btn"
							disabled={loadingMoreRevs}
							onclick={loadMoreRevisions}
						>
							이전 이력 더 보기
						</button>
					{/if}
				{/if}
			</div>
		</div>
	{/if}
</section>

<style>
	.hist {
		display: grid;
		gap: 10px;
		min-width: 0;
	}
	.hist-h {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--color-text);
	}
	.hist-desc {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-muted);
		line-height: 1.55;
		word-break: keep-all;
	}
	.hist-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	@media (min-width: 768px) {
		.hist-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 16px;
		}
	}
	.hist-box {
		display: grid;
		gap: 10px;
		align-content: start;
		min-width: 0;
		padding: 16px;
		background: var(--color-surface);
		border: 1px solid var(--color-card-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-card);
	}
	.hist-skel {
		min-height: 120px;
		align-content: center;
		justify-items: center;
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.hist-subhead {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	.hist-sub {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
		color: var(--color-text);
	}
	.hist-cnt {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.hist-empty {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-muted);
		line-height: 1.55;
		word-break: keep-all;
	}
	.hist-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.hist-item {
		padding: 10px 0;
		border-top: 1px solid var(--color-line);
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.hist-item:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.hist-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.hist-date {
		font-variant-numeric: tabular-nums;
	}
	.hist-ver {
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.hist-badge {
		padding: 1px 7px;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.hist-sum {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-text);
		line-height: 1.5;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.hist-note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		line-height: 1.5;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.hist-diff {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-text);
		line-height: 1.5;
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
	.hist-subnote {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.hist-btn {
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
		justify-self: start;
	}
	.hist-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
