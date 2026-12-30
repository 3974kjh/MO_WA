<script lang="ts">
	/**
	 * §35-4 쌓인 기록(점검 기록 · 저장·변경 이력).
	 * 상세를 열 때 GET /goal/history/<planId>로 해당 목표의 기록만 조회한다.
	 */
	import {
		describeCheckResult,
		type GoalCheckHistoryItem,
		type GoalHistoryPayload,
		type GoalRevisionHistoryItem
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

	// 점검 기록 전체 보기 <dialog>
	let selectedCheck = $state<GoalCheckHistoryItem | null>(null);
	let checkDialogEl = $state<HTMLDialogElement | null>(null);
	let checkCloseEl = $state<HTMLButtonElement | null>(null);
	let checkOpener: HTMLButtonElement | null = null;
	const selectedRows = $derived(selectedCheck ? describeCheckResult(selectedCheck.result) : []);

	function openCheck(c: GoalCheckHistoryItem, e: MouseEvent) {
		checkOpener = e.currentTarget as HTMLButtonElement;
		selectedCheck = c;
		if (checkDialogEl && !checkDialogEl.open) checkDialogEl.showModal();
		checkCloseEl?.focus();
	}

	function closeCheck() {
		// 목표가 바뀌면 열려 있던 전체 보기를 닫는다
		const dlg = checkDialogEl;
		if (dlg?.open) dlg.close();
		selectedCheck = null;
		const back = checkOpener;
		checkOpener = null;
		if (back && back.isConnected) back.focus();
	}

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
		// 목표가 바뀌면 열려 있던 전체 보기를 닫는다
		const dlg = checkDialogEl;
		if (dlg?.open) dlg.close();
		selectedCheck = null;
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
							<li class="hist-item hist-item-check" data-testid="goal-check-item">
								<button
									type="button"
									class="hist-check-btn"
									data-testid="goal-check-open"
									aria-haspopup="dialog"
									onclick={(e) => openCheck(c, e)}
								>
									<span class="hist-meta">
										<span class="hist-date">{c.asOf}</span>
										<span class="hist-badge">{c.sourceLabel}</span>
										<span>{c.kindLabel}</span>
										<span>v{c.planVersion} 기준</span>
									</span>
									<span class="hist-sum">{c.summary}</span>
									{#if c.note && c.note !== c.summary}
										<span class="hist-note">{c.note}</span>
									{/if}
									<span class="hist-more" aria-hidden="true"
										>전체 보기 <span class="hist-more-ic">›</span></span
									>
									<span class="sr-only">— 전체 작성본 보기</span>
								</button>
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
	<dialog
		class="chk-dlg"
		aria-labelledby="goal-check-dlg-title"
		bind:this={checkDialogEl}
		data-testid="goal-check-dialog"
		oncancel={(e) => {
			e.preventDefault();
			closeCheck();
		}}
		onclose={() => {
			if (selectedCheck) closeCheck();
		}}
		onclick={(e) => {
			if (e.target === checkDialogEl) closeCheck();
		}}
	>
		{#if selectedCheck}
			<div class="chk-head">
				<div class="chk-head-main">
					<h3 id="goal-check-dlg-title" class="chk-title">점검 기록 전체 보기</h3>
					<div class="hist-meta chk-meta">
						<span class="hist-date">{selectedCheck.asOf}</span>
						<span class="hist-badge">{selectedCheck.sourceLabel}</span>
						<span>{selectedCheck.kindLabel}</span>
						<span>v{selectedCheck.planVersion} 기준</span>
					</div>
					{#if selectedCheck.createdAtKst}
						<p class="chk-recorded">기록 시각 {selectedCheck.createdAtKst} (KST)</p>
					{/if}
				</div>
				<button
					type="button"
					class="chk-close"
					bind:this={checkCloseEl}
					data-testid="goal-check-close"
					aria-label="닫기"
					onclick={closeCheck}
				>
					✕
				</button>
			</div>
			<div class="chk-body" data-testid="goal-check-dialog-body">
				<section class="chk-sec">
					<h4 class="chk-sec-h">요약</h4>
					<p class="chk-text" data-testid="goal-check-full-summary">{selectedCheck.summary}</p>
				</section>
				{#if selectedCheck.note}
					<section class="chk-sec">
						<h4 class="chk-sec-h">전체 작성본</h4>
						<p class="chk-text" data-testid="goal-check-full-note">{selectedCheck.note}</p>
					</section>
				{/if}
				{#if selectedRows.length > 0}
					<section class="chk-sec">
						<h4 class="chk-sec-h">점검 상세</h4>
						<dl class="chk-dl" data-testid="goal-check-full-result">
							{#each selectedRows as row, i (i)}
								<div class="chk-row" data-depth={Math.min(row.depth, 4)}>
									<dt class="chk-dt">{row.label}</dt>
									{#if row.value}
										<dd class="chk-dd">{row.value}</dd>
									{/if}
								</div>
							{/each}
						</dl>
					</section>
				{/if}
				{#if !selectedCheck.note && selectedRows.length === 0}
					<p class="hist-empty">이 점검에는 요약 외에 추가로 작성된 내용이 없어요.</p>
				{/if}
			</div>
			<div class="chk-foot">
				<button type="button" class="hist-btn chk-foot-btn" onclick={closeCheck}>닫기</button>
			</div>
		{/if}
	</dialog>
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
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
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
	.hist-item-check {
		padding: 0;
	}
	.hist-check-btn {
		display: grid;
		gap: 4px;
		width: 100%;
		min-height: 44px;
		margin: 0;
		padding: 10px 4px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}
	.hist-item-check:first-child .hist-check-btn {
		padding-top: 2px;
	}
	.hist-check-btn:hover {
		background: var(--color-surface-2);
	}
	.hist-check-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.hist-check-btn .hist-sum,
	.hist-check-btn .hist-note {
		display: -webkit-box;
	}
	.hist-more {
		justify-self: end;
		display: inline-flex;
		align-items: center;
		gap: 2px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-accent);
	}
	.hist-more-ic {
		font-size: var(--text-md);
		line-height: 1;
	}
	.chk-dlg {
		width: min(640px, calc(100vw - 24px));
		max-height: calc(100dvh - 32px);
		margin: auto;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-lg);
		background: var(--mw-card-bg);
		color: var(--color-text);
		box-shadow: var(--mw-card-in), var(--shadow-pop);
		overflow: hidden;
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.chk-dlg[open] {
		display: flex;
		flex-direction: column;
	}
	.chk-dlg::backdrop {
		background: var(--color-scrim);
	}
	.chk-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
		padding: 14px 12px 12px 16px;
		border-bottom: 1px solid var(--color-line);
	}
	.chk-head-main {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.chk-title {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
		line-height: 1.4;
	}
	.chk-recorded {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.chk-close {
		flex: none;
		width: 44px;
		height: 44px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-md);
		cursor: pointer;
	}
	.chk-close:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.chk-body {
		flex: 1 1 auto;
		min-height: 0;
		display: grid;
		gap: 14px;
		align-content: start;
		padding: 14px 16px;
		overflow-y: auto;
		overflow-x: hidden;
		overscroll-behavior: contain;
	}
	.chk-sec {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.chk-sec-h {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
	}
	.chk-text {
		margin: 0;
		font-size: var(--text-base);
		line-height: 1.6;
		color: var(--color-text);
		white-space: pre-wrap;
		word-break: break-word;
		overflow-wrap: anywhere;
	}
	.chk-dl {
		margin: 0;
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.chk-row {
		display: grid;
		grid-template-columns: minmax(0, 34%) minmax(0, 1fr);
		gap: 4px 10px;
		min-width: 0;
	}
	.chk-row[data-depth='1'] {
		padding-left: 12px;
	}
	.chk-row[data-depth='2'] {
		padding-left: 24px;
	}
	.chk-row[data-depth='3'] {
		padding-left: 36px;
	}
	.chk-row[data-depth='4'] {
		padding-left: 48px;
	}
	.chk-dt {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
		line-height: 1.55;
		word-break: break-word;
		overflow-wrap: anywhere;
	}
	.chk-dd {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-text);
		line-height: 1.55;
		white-space: pre-wrap;
		word-break: break-word;
		overflow-wrap: anywhere;
	}
	@media (max-width: 420px) {
		.chk-row {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
		}
	}
	.chk-foot {
		display: flex;
		justify-content: flex-end;
		padding: 10px 16px 14px;
		border-top: 1px solid var(--color-line);
	}
	.chk-foot-btn {
		justify-self: end;
	}
</style>
