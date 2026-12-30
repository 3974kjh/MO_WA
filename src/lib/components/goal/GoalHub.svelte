<script lang="ts">
	/**
	 * §35-1 목표 전략 첫 화면: 카드 모아보기 허브(/goal).
	 * 첫 타일 = 점선 '+ 새 목표' 카드, 이어서 목표 카드(상단 요약 + 하단 정보 2단).
	 * 카드 열기 버튼은 카드 전체를 덮는 sibling 오버레이 버튼(중첩 버튼 없음) → 어디를 한 번 눌러도 상세로 이동.
	 * 좌상단 상태 아이콘 버튼(오버레이 위) → 허브에서 바로 상태 변경 메뉴.
	 */
	import {
		GOAL_STATUS_LABEL,
		GOAL_STATUS_ORDER,
		normalizePlanStatus,
		type GoalPlanStatus,
		type SavedPlan
	} from '$lib/goal/savedPlan';
	import { formatCardShortDate, formatKstDateTime } from '$lib/goal/history';
	import { formatKoreanWonShort, HUB_PRESETS, type HubPresetId } from '$lib/goal/uxPresets';

	let {
		plans,
		available,
		planError = null,
		missingNotice = null,
		today,
		onopen,
		onnew,
		onretry,
		onplans
	}: {
		plans: readonly SavedPlan[];
		available: boolean;
		planError?: string | null;
		missingNotice?: string | null;
		today: string;
		onopen: (plan: SavedPlan, triggerEl?: HTMLElement | null) => void;
		onnew: (preset?: HubPresetId, triggerEl?: HTMLElement | null) => void;
		onretry?: () => void;
		/** 허브에서 상태를 바꾼 뒤 갱신된 목록 */
		onplans?: (next: SavedPlan[]) => void;
	} = $props();

	type StatusAction = 'deactivate' | 'track' | 'untrack' | 'reactivate';

	/** 기존 setPlanStatus 전이 규칙과 같은 허용 액션만 */
	function statusActions(
		st: GoalPlanStatus
	): { action: StatusAction; label: string; desc: string }[] {
		if (st === 'reviewed')
			return [
				{ action: 'track', label: '추적중으로 전환', desc: '이 목표를 대표로 추적해요' },
				{ action: 'deactivate', label: '비활성화', desc: 'AI 추적·점검에서 빼요' }
			];
		if (st === 'tracking')
			return [
				{ action: 'untrack', label: '추적 해제', desc: 'AI 점검 완료 상태로 돌려요' },
				{ action: 'deactivate', label: '비활성화', desc: 'AI 추적·점검에서 빼요' }
			];
		if (st === 'inactive')
			return [{ action: 'reactivate', label: '다시 켜기', desc: 'AI 점검 대상으로 되돌려요' }];
		return [{ action: 'deactivate', label: '비활성화', desc: 'AI 추적·점검에서 빼요' }];
	}

	let statusPlanId = $state<string | null>(null);
	let statusDlgEl = $state<HTMLDialogElement | null>(null);
	let statusBusy = $state(false);
	let statusErr = $state<string | null>(null);
	let statusMsg = $state('');
	let statusOpener: HTMLButtonElement | null = null;
	const statusPlan = $derived(
		statusPlanId ? (plans.find((p) => p.id === statusPlanId) ?? null) : null
	);
	const statusPlanSt = $derived<GoalPlanStatus>(
		statusPlan ? normalizePlanStatus(statusPlan.status) : 'pending_review'
	);

	function openStatus(p: SavedPlan, e: MouseEvent) {
		e.stopPropagation();
		statusOpener = e.currentTarget as HTMLButtonElement;
		statusErr = null;
		statusPlanId = p.id;
		if (statusDlgEl && !statusDlgEl.open) statusDlgEl.showModal();
	}

	function closeStatus() {
		if (statusBusy) return;
		if (statusDlgEl?.open) statusDlgEl.close();
		statusPlanId = null;
		const back = statusOpener;
		statusOpener = null;
		if (back && back.isConnected) back.focus();
	}

	function sortPlans(list: SavedPlan[]): SavedPlan[] {
		return [...list].sort((a, b) => {
			const oa = GOAL_STATUS_ORDER[normalizePlanStatus(a.status)];
			const ob = GOAL_STATUS_ORDER[normalizePlanStatus(b.status)];
			if (oa !== ob) return oa - ob;
			return b.updatedAt.localeCompare(a.updatedAt);
		});
	}

	async function changeStatus(p: SavedPlan, action: StatusAction) {
		if (statusBusy) return;
		statusBusy = true;
		statusErr = null;
		try {
			const { postPlanStatus } = await import('./planSave');
			const res = await postPlanStatus(p.id, action);
			if (res.type === 'success' && res.data && (res.data as { ok?: boolean }).ok) {
				const d = res.data as {
					id?: string;
					planId?: string;
					status: GoalPlanStatus;
					version?: number;
					aiReviewedVersion?: number | null;
					updatedAt?: string;
					savedPlans?: SavedPlan[];
				};
				const targetId = d.id ?? d.planId ?? p.id;
				const next = Array.isArray(d.savedPlans)
					? d.savedPlans
					: sortPlans(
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
				if (onplans) onplans(next);
				statusMsg =
					(p.title.trim() || '이름 없는 목표') +
					' 상태를 ' +
					GOAL_STATUS_LABEL[normalizePlanStatus(d.status)] +
					'(으)로 바꿨어요';
				statusBusy = false;
				closeStatus();
				return;
			}
			statusErr =
				res.type === 'failure'
					? ((res.data as { message?: string } | undefined)?.message ??
						'상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')
					: '상태를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
		} catch {
			statusErr = '네트워크 오류로 상태를 바꾸지 못했어요.';
		} finally {
			statusBusy = false;
		}
	}

	function updatedDate(p: SavedPlan): string {
		const k = formatKstDateTime(p.updatedAt);
		return k.slice(0, 10);
	}

	function parseNum(raw: string): number | null {
		const n = Number(raw.replace(/[,\s]/g, ''));
		return Number.isFinite(n) ? n : null;
	}

	function targetSummary(p: SavedPlan): { short: string; exact: string } {
		const ym = p.form.targetDate ? p.form.targetDate.slice(0, 7) : '';
		const until = ym ? ym + '까지' : '';
		if (p.form.targetKind === 'annualReturn') {
			const v = p.form.targetValue.trim();
			const t = v ? '연 ' + v + '%' : '목표 미입력';
			return { short: until ? t + ' · ' + until : t, exact: until ? t + ', ' + until : t };
		}
		if (p.form.targetKind === 'totalReturn') {
			const v = p.form.targetValue.trim();
			const t = v ? '총 ' + v + '%' : '목표 미입력';
			return { short: until ? t + ' · ' + until : t, exact: until ? t + ', ' + until : t };
		}
		const n = parseNum(p.form.targetValue);
		if (n === null) {
			return { short: until || '목표 미입력', exact: until || '목표 미입력' };
		}
		const shortAmt = formatKoreanWonShort(n);
		const exactAmt = '목표 ' + Math.round(n).toLocaleString('ko-KR') + '원';
		return {
			short: until ? shortAmt + ' · ' + until : shortAmt,
			exact: until ? exactAmt + ', ' + until : exactAmt
		};
	}

	function monthlySummary(p: SavedPlan): { short: string; exact: string } {
		const n = parseNum(p.form.monthly);
		if (n === null || n <= 0) return { short: '월 적립 없음', exact: '월 적립 없음' };
		return {
			short: '월 적립 ' + formatKoreanWonShort(n),
			exact: '월 ' + Math.round(n).toLocaleString('ko-KR') + '원'
		};
	}

	function checkSummaryText(p: SavedPlan): string {
		if (p.latestCheckAt) {
			const d = formatCardShortDate(p.latestCheckAt, today);
			if (typeof p.checkCount === 'number' && p.checkCount > 0) {
				return '점검 ' + p.checkCount + '건 · ' + d;
			}
			return '최근 점검 ' + d;
		}
		return '점검 대기 · 이력 ' + p.version + '건';
	}

	function cardAriaLabel(p: SavedPlan): string {
		const st = normalizePlanStatus(p.status);
		const title = p.title.trim() || '이름 없는 목표';
		const t = targetSummary(p);
		const m = monthlySummary(p);
		const chk =
			typeof p.checkCount === 'number' && p.checkCount > 0
				? '점검 ' + p.checkCount + '건'
				: p.latestCheckAt
					? '최근 점검 ' + p.latestCheckAt
					: '점검 대기';
		return [title, GOAL_STATUS_LABEL[st], t.exact, m.exact, chk].join(', ');
	}

	function needsReReview(p: SavedPlan, st: GoalPlanStatus): boolean {
		return (
			(st === 'reviewed' || st === 'tracking') &&
			typeof p.aiReviewedVersion === 'number' &&
			p.aiReviewedVersion < p.version
		);
	}
</script>

{#snippet statusIcon(st: GoalPlanStatus)}
	<svg
		class="gc-st-svg"
		viewBox="0 0 24 24"
		width="18"
		height="18"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{#if st === 'tracking'}
			<circle cx="12" cy="12" r="9" />
			<circle cx="12" cy="12" r="4.5" />
			<circle cx="12" cy="12" r="1.2" fill="currentColor" />
		{:else if st === 'reviewed'}
			<circle cx="12" cy="12" r="9" />
			<path d="M8 12.5l2.7 2.7L16.2 9.5" />
		{:else if st === 'inactive'}
			<circle cx="12" cy="12" r="9" />
			<path d="M10 8.8v6.4M14 8.8v6.4" />
		{:else}
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7.5V12l3 2" />
		{/if}
	</svg>
{/snippet}

<section class="hub" data-testid="goal-hub" aria-label="내 목표 목록">
	<header class="hub-head">
		<div class="hub-title-wrap">
			<h2 class="hub-title">내 목표</h2>
			{#if available && !planError}
				<span class="hub-count" data-testid="goal-hub-count">{plans.length}개</span>
			{/if}
		</div>
	</header>

	{#if missingNotice}
		<p class="hub-notice" role="status" data-testid="goal-missing-notice">{missingNotice}</p>
	{/if}
	<p class="sr-only" role="status" aria-live="polite">{statusMsg}</p>

	{#if planError}
		<div class="hub-box" data-testid="goal-hub-error">
			<p class="hub-box-msg">목표 목록을 불러오지 못했어요.</p>
			<button
				type="button"
				class="hub-retry-btn"
				onclick={() => (onretry ? onretry() : location.reload())}
			>
				다시 시도하기
			</button>
		</div>
	{:else if !available}
		<div class="hub-box" data-testid="goal-hub-unavailable">
			<p class="hub-box-msg">목표 저장은 준비 중이에요. 계산만 먼저 해 볼 수 있어요.</p>
			<button type="button" class="hub-retry-btn" onclick={(e) => onnew('blank', e.currentTarget)}>
				계산해 보기
			</button>
		</div>
	{:else}
		<div class="card-grid" data-testid="goal-card-grid">
			<button
				type="button"
				class="gcard-new"
				data-testid="goal-new-btn"
				onclick={(e) => onnew('blank', e.currentTarget)}
			>
				<span class="new-plus" aria-hidden="true">
					<svg
						viewBox="0 0 24 24"
						width="26"
						height="26"
						fill="none"
						stroke="currentColor"
						stroke-width="1.8"
						stroke-linecap="round"
					>
						<path d="M12 5v14M5 12h14" />
					</svg>
				</span>
				<span class="new-label">새 목표</span>
			</button>

			{#each plans as p (p.id)}
				{@const st = normalizePlanStatus(p.status)}
				{@const t = targetSummary(p)}
				{@const m = monthlySummary(p)}
				<article class="gcard" data-st={st} data-testid="goal-card-{p.id}">
					<button
						type="button"
						class="gc-hit"
						data-testid="goal-card-open-{p.id}"
						aria-label={cardAriaLabel(p)}
						onclick={(e) => onopen(p, e.currentTarget)}
					></button>
					<div class="gc-top">
						<button
							type="button"
							class="gc-st"
							data-st={st}
							data-testid="goal-card-status-{p.id}"
							aria-haspopup="dialog"
							aria-label={'상태: ' + GOAL_STATUS_LABEL[st] + ' — 눌러서 상태 바꾸기'}
							title={GOAL_STATUS_LABEL[st] + ' · 눌러서 상태 바꾸기'}
							onclick={(e) => openStatus(p, e)}
						>
							{@render statusIcon(st)}
							<span class="gc-st-label">{GOAL_STATUS_LABEL[st]}</span>
							<svg
								class="gc-st-caret"
								viewBox="0 0 24 24"
								width="12"
								height="12"
								fill="none"
								stroke="currentColor"
								stroke-width="2.4"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M6 9.5l6 6 6-6" />
							</svg>
						</button>
						<div class="gc-sum">
							<p class="gc-main">{t.short}</p>
							<p class="gc-sub">{m.short}</p>
						</div>
					</div>
					<div class="gc-bottom">
						<div class="gc-h-row">
							<h3 class="gc-h" title={p.title.trim() || '이름 없는 목표'}>
								{p.title.trim() || '이름 없는 목표'}
							</h3>
							{#if needsReReview(p, st)}
								<span class="gc-rerev" data-testid="goal-card-rereview-{p.id}"
									>수정 후 재점검 대기</span
								>
							{/if}
						</div>
						<p class="gc-date">{updatedDate(p)} · v{p.version}</p>
						<div class="gc-foot">
							<span class="gc-metric" title="점검 기록">
								<svg
									viewBox="0 0 24 24"
									width="15"
									height="15"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<rect x="5" y="4" width="14" height="17" rx="2" />
									<path d="M9 4.5h6v3H9zM8.5 13l2.2 2.2 4.3-4.4" />
								</svg>
								<span aria-hidden="true">{typeof p.checkCount === 'number' ? p.checkCount : 0}</span
								>
								<span class="sr-only">{checkSummaryText(p)}</span>
							</span>
							<span class="gc-metric" title="저장 버전">
								<svg
									viewBox="0 0 24 24"
									width="15"
									height="15"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8z" />
									<path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" />
								</svg>
								<span aria-hidden="true">v{p.version}</span>
								<span class="sr-only">저장 이력 {p.version}번째 버전</span>
							</span>
							<span class="gc-detail-ic" aria-hidden="true" title="상세 보기">
								<svg
									viewBox="0 0 24 24"
									width="16"
									height="16"
									fill="none"
									stroke="currentColor"
									stroke-width="1.8"
									stroke-linecap="round"
									stroke-linejoin="round"
								>
									<path d="M14 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
									<path d="M8.5 15.5l.6-2.6 6.6-6.6a1.4 1.4 0 0 1 2 2l-6.6 6.6z" />
								</svg>
							</span>
						</div>
					</div>
				</article>
			{/each}
		</div>

		{#if plans.length === 0}
			<div class="hub-empty" data-testid="goal-hub-empty">
				<h3 class="empty-title">목표를 저장하면 이렇게 쓰여요</h3>
				<ul class="empty-guide">
					<li><strong>저장하면</strong> 목표 금액·기간·월 적립액이 버전별로 쌓여요.</li>
					<li>
						<strong>AI 점검</strong>은 저장한 목표를 기준으로 달성 가능성을 확인하고 결과를 남겨요.
					</li>
					<li>
						<strong>고칠 때마다</strong> 변경 이력과 점검 기록이 남아 전략이 맞는지 비교할 수 있어요.
					</li>
				</ul>
				<div class="preset-grid" data-testid="goal-hub-presets">
					{#each HUB_PRESETS as pr (pr.id)}
						<button
							type="button"
							class="preset-btn"
							data-testid="goal-preset-{pr.id}"
							onclick={(e) => onnew(pr.id, e.currentTarget)}
						>
							<span class="preset-name">{pr.label}</span>
							<span class="preset-desc">{pr.desc}</span>
						</button>
					{/each}
				</div>
			</div>
		{/if}
	{/if}

	<dialog
		class="st-dlg"
		aria-labelledby="goal-status-dlg-title"
		bind:this={statusDlgEl}
		data-testid="goal-card-status-dialog"
		oncancel={(e) => {
			e.preventDefault();
			closeStatus();
		}}
		onclick={(e) => {
			if (e.target === statusDlgEl) closeStatus();
		}}
	>
		{#if statusPlan}
			<div class="st-head">
				<span class="gc-st st-head-ic" data-st={statusPlanSt} aria-hidden="true">
					{@render statusIcon(statusPlanSt)}
				</span>
				<div class="st-head-main">
					<h3 id="goal-status-dlg-title" class="st-title">상태 바꾸기</h3>
					<p class="st-sub">
						<strong>{statusPlan.title.trim() || '이름 없는 목표'}</strong> · 지금
						{GOAL_STATUS_LABEL[statusPlanSt]}
					</p>
				</div>
			</div>
			{#if statusPlanSt === 'pending_review'}
				<p class="st-note">AI 점검이 끝나면 추적중으로 바꿀 수 있어요.</p>
			{/if}
			<div class="st-acts">
				{#each statusActions(statusPlanSt) as a (a.action)}
					<button
						type="button"
						class="st-act"
						disabled={statusBusy}
						data-testid="goal-card-status-action-{a.action}"
						onclick={() => statusPlan && changeStatus(statusPlan, a.action)}
					>
						<span class="st-act-label">{a.label}</span>
						<span class="st-act-desc">{a.desc}</span>
					</button>
				{/each}
			</div>
			{#if statusErr}
				<p class="st-err" role="alert" data-testid="goal-card-status-error">{statusErr}</p>
			{/if}
			<div class="st-foot">
				<button
					type="button"
					class="st-cancel"
					data-testid="goal-card-status-cancel"
					onclick={closeStatus}
				>
					닫기
				</button>
			</div>
		{/if}
	</dialog>
</section>

<style>
	.hub {
		display: grid;
		gap: 14px;
		min-width: 0;
	}
	.hub-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.hub-title-wrap {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}
	.hub-title {
		margin: 0;
		font-size: var(--text-xl);
		font-weight: 700;
		color: var(--color-text);
		line-height: 1.3;
	}
	.hub-count {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.hub-notice {
		margin: 0;
		padding: 10px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		border: 1px solid var(--color-line);
		font-size: var(--text-base);
		color: var(--color-text);
	}
	.hub-box {
		display: grid;
		gap: 12px;
		justify-items: start;
		padding: 20px;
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
	.hub-box-msg {
		margin: 0;
		font-size: var(--text-md);
		color: var(--color-text);
	}
	.hub-retry-btn {
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	.hub-retry-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.hub-empty {
		display: grid;
		gap: 16px;
		padding: 20px;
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
	@media (min-width: 768px) {
		.hub-empty {
			padding: 24px;
		}
	}
	.empty-title {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--color-text);
	}
	.empty-guide {
		margin: 0;
		padding-left: 18px;
		display: grid;
		gap: 8px;
		font-size: var(--text-md);
		line-height: 1.6;
		color: var(--color-text);
		word-break: keep-all;
	}
	.preset-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 10px;
	}
	@media (min-width: 768px) {
		.preset-grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.preset-btn {
		display: grid;
		gap: 4px;
		align-content: center;
		text-align: left;
		min-height: 64px;
		padding: 12px 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		cursor: pointer;
		word-break: keep-all;
	}
	.preset-btn:hover {
		border-color: var(--color-accent);
	}
	.preset-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.preset-name {
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--color-text);
	}
	.preset-desc {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.card-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		min-width: 0;
	}
	@media (min-width: 768px) {
		.card-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 16px;
		}
	}
	@media (min-width: 1024px) {
		.card-grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 16px;
		}
	}
	.gcard-new {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 196px;
		padding: 20px;
		border: 1.5px dashed var(--color-line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-muted);
		cursor: pointer;
		touch-action: manipulation;
		transition: border-color 150ms var(--ease-out);
	}
	.gcard-new:hover {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.gcard-new:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.new-plus {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 56px;
		height: 56px;
		border: 1.5px solid currentColor;
		border-radius: var(--radius-full);
	}
	.new-label {
		font-size: var(--text-md);
		font-weight: 600;
	}
	.gcard {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 196px;
		overflow: hidden;
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		transition: box-shadow 150ms var(--ease-out);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.gcard[data-st='inactive'] {
		opacity: 0.82;
	}
	@media (hover: hover) {
		.gcard:hover {
			box-shadow: var(--shadow-pop);
		}
	}
	.gcard:has(.gc-hit:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.gc-hit {
		position: absolute;
		inset: 0;
		z-index: 1;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: inherit;
		background: transparent;
		cursor: pointer;
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
	}
	.gc-hit:focus-visible {
		outline: none;
	}
	.gc-top {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		flex: 1 1 auto;
		min-height: 112px;
		padding: 52px 14px 14px;
		background: var(--color-surface-2);
		text-align: center;
		pointer-events: none;
	}
	.gc-st {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 44px;
		min-width: 44px;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-muted);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
		touch-action: manipulation;
	}
	button.gc-st {
		position: absolute;
		top: 2px;
		left: 4px;
		z-index: 2;
		pointer-events: auto;
	}
	.gc-st:hover {
		background: var(--color-surface);
	}
	.gc-st:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 0;
	}
	.gc-st[data-st='reviewed'] {
		color: var(--color-text);
	}
	.gc-st[data-st='tracking'] {
		color: var(--color-accent);
	}
	.gc-st[data-st='inactive'] {
		color: var(--color-muted);
	}
	.gc-st-svg {
		flex: none;
	}
	.gc-st-label {
		white-space: nowrap;
	}
	.gc-st-caret {
		flex: none;
		opacity: 0.75;
	}
	.gc-sum {
		display: grid;
		gap: 2px;
		min-width: 0;
		max-width: 100%;
	}
	.gc-main {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
	.gc-sub {
		margin: 0;
		font-size: var(--text-base);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
	.gc-bottom {
		display: grid;
		gap: 2px;
		padding: 12px 14px 12px;
		min-width: 0;
		pointer-events: none;
	}
	.gc-h-row {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}
	.gc-h {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
		line-height: 1.35;
		color: var(--color-text);
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.gc-rerev {
		margin: 0;
		flex: 0 0 auto;
		white-space: nowrap;
		font-size: var(--text-sm);
		/* 본문 line-height(24px)를 물려받으면 제목 줄(21.6px)보다 행이 2.4px 높아져 같은 행 카드의 경계가 어긋난다 → 제목과 같은 줄 높이 */
		line-height: 1.35;
		font-weight: 600;
		color: var(--color-warn);
	}
	.gc-date {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.gc-foot {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 6px;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.gc-metric {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.gc-detail-ic {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		color: var(--color-muted);
		opacity: 0.8;
	}
	.st-dlg {
		width: min(380px, calc(100vw - 32px));
		margin: auto;
		padding: 18px;
		border: 1px solid transparent;
		border-radius: var(--radius-lg);
		background: var(--mw-card-bg);
		color: var(--color-text);
		box-shadow: var(--mw-card-in), var(--shadow-pop);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.st-dlg::backdrop {
		background: var(--color-scrim);
	}
	.st-head {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 12px;
	}
	.st-head-ic {
		padding: 0;
		min-width: 32px;
		justify-content: center;
		cursor: default;
	}
	.st-head-main {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.st-title {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
	}
	.st-sub {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.st-note {
		margin: 0 0 10px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.st-acts {
		display: grid;
		gap: 8px;
	}
	.st-act {
		display: grid;
		gap: 2px;
		text-align: left;
		min-height: 52px;
		padding: 8px 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		cursor: pointer;
	}
	.st-act:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.st-act-label {
		font-size: var(--text-base);
		font-weight: 700;
	}
	.st-act-desc {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.st-err {
		margin: 10px 0 0;
		font-size: var(--text-sm);
		color: var(--color-warn);
	}
	.st-foot {
		display: flex;
		justify-content: flex-end;
		margin-top: 12px;
	}
	.st-cancel {
		min-height: 44px;
		min-width: 64px;
		padding: 0 16px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	@media (prefers-reduced-motion: reduce) {
		.gcard,
		.gcard-new {
			transition: none;
		}
	}
</style>
