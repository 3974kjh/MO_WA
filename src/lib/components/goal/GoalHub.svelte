<script lang="ts">
	/**
	 * §35-1 목표 전략 첫 화면: 카드 모아보기 허브(/goal).
	 * 저장된 목표 카드 영역만 노출. 카드 내 중첩 버튼 없음(제목 버튼 ::after로 카드 전체 클릭).
	 */
	import {
		GOAL_STATUS_LABEL,
		normalizePlanStatus,
		type GoalPlanStatus,
		type SavedPlan
	} from '$lib/goal/savedPlan';
	import { formatCardShortDate } from '$lib/goal/history';
	import { formatKoreanWonShort, HUB_PRESETS, type HubPresetId } from '$lib/goal/uxPresets';

	let {
		plans,
		available,
		planError = null,
		missingNotice = null,
		today,
		onopen,
		onnew,
		onretry
	}: {
		plans: readonly SavedPlan[];
		available: boolean;
		planError?: string | null;
		missingNotice?: string | null;
		today: string;
		onopen: (plan: SavedPlan, triggerEl?: HTMLElement | null) => void;
		onnew: (preset?: HubPresetId, triggerEl?: HTMLElement | null) => void;
		onretry?: () => void;
	} = $props();

	function statusSymbol(st: GoalPlanStatus): string {
		if (st === 'tracking') return '●';
		if (st === 'reviewed') return '✓';
		if (st === 'inactive') return '–';
		return '○';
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

<section class="hub" data-testid="goal-hub" aria-label="내 목표 목록">
	<header class="hub-head">
		<div class="hub-title-wrap">
			<h2 class="hub-title">내 목표</h2>
			{#if plans.length > 0}
				<span class="hub-count" data-testid="goal-hub-count">{plans.length}개</span>
			{/if}
		</div>
		<button
			type="button"
			class="hub-new-btn"
			data-testid="goal-new-btn"
			onclick={(e) => onnew('blank', e.currentTarget)}
		>
			+ 새 목표
		</button>
	</header>

	{#if missingNotice}
		<p class="hub-notice" role="status" data-testid="goal-missing-notice">{missingNotice}</p>
	{/if}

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
	{:else if plans.length === 0}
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
	{:else}
		<div class="card-grid" data-testid="goal-card-grid">
			{#each plans as p (p.id)}
				{@const st = normalizePlanStatus(p.status)}
				{@const t = targetSummary(p)}
				{@const m = monthlySummary(p)}
				<article class="gcard" data-st={st} data-testid="goal-card-{p.id}">
					<div class="gc-top">
						<div class="gc-badges">
							<span class="gc-s" data-st={st}>
								<span aria-hidden="true">{statusSymbol(st)}</span>
								{GOAL_STATUS_LABEL[st]}
							</span>
							{#if needsReReview(p, st)}
								<span class="gc-rerev" data-testid="goal-card-rereview-{p.id}"
									>수정 후 재점검 대기</span
								>
							{/if}
						</div>
						<span class="gc-chk">{checkSummaryText(p)}</span>
					</div>
					<h3 class="gc-h">
						<button
							type="button"
							class="gc-open"
							data-testid="goal-card-open-{p.id}"
							aria-label={cardAriaLabel(p)}
							onclick={(e) => onopen(p, e.currentTarget)}
						>
							{p.title.trim() || '이름 없는 목표'}
						</button>
					</h3>
					<p class="gc-main">{t.short}</p>
					<p class="gc-sub">{m.short}</p>
					<div class="gc-foot">
						<span>v{p.version} · 수정 {formatCardShortDate(p.updatedAt, today)}</span>
						<span class="gc-chev" aria-hidden="true">›</span>
					</div>
				</article>
			{/each}
		</div>
	{/if}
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
	.hub-new-btn {
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.hub-new-btn:hover {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.hub-new-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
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
		background: var(--color-surface);
		border: 1px solid var(--color-card-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-card);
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
		background: var(--color-surface);
		border: 1px solid var(--color-card-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-card);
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
	@media (min-width: 640px) {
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
	.gcard {
		position: relative;
		display: grid;
		gap: 6px;
		min-width: 0;
		padding: 16px;
		background: var(--color-surface);
		border: 1px solid var(--color-card-line);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-card);
		transition:
			transform 150ms var(--ease-out),
			box-shadow 150ms var(--ease-out);
	}
	.gcard[data-st='inactive'] {
		background: var(--color-surface-2);
	}
	@media (hover: hover) {
		.gcard:hover {
			box-shadow: var(--shadow-pop);
			transform: translateY(-1px);
		}
	}
	.gcard:has(.gc-open:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.gc-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 6px 8px;
		min-width: 0;
	}
	.gc-badges {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}
	.gc-s {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 9px;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
		line-height: 1.4;
	}
	.gc-s[data-st='reviewed'] {
		color: var(--color-text);
	}
	.gc-s[data-st='tracking'] {
		color: var(--color-accent);
		border-color: var(--color-accent);
	}
	.gc-rerev {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-warn);
	}
	.gc-chk {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.gc-h {
		margin: 2px 0 0;
		font-size: var(--text-lg);
		font-weight: 700;
		line-height: 1.35;
		min-width: 0;
	}
	.gc-open {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		width: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font: inherit;
		text-align: left;
		cursor: pointer;
		overflow-wrap: anywhere;
		word-break: keep-all;
	}
	.gc-open:focus-visible {
		outline: none;
	}
	.gc-open::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
	}
	.gc-main {
		margin: 2px 0 0;
		font-size: var(--text-md);
		font-weight: 700;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.gc-sub {
		margin: 0;
		font-size: var(--text-md);
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.gc-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-top: 4px;
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-variant-numeric: tabular-nums;
	}
	.gc-chev {
		font-size: var(--text-lg);
		line-height: 1;
	}
	@media (prefers-reduced-motion: reduce) {
		.gcard {
			transition: none;
		}
		.gcard:hover {
			transform: none;
		}
	}
</style>
