<script lang="ts">
	/**
	 * 부동산 탭 맨 위 '매수 기준' 한 줄(R2). 자료는 page load 가 이미 읽은 값 — 이 컴포넌트는 글자만 만든다.
	 * 패널(CriteriaPanel)은 '바꾸기'를 눌렀을 때만 지연 청크로 불러온다. 이 파일만 부동산 라우트 첫 번들에 들어간다.
	 */
	import { summarizeCriteria, type Criteria } from '$lib/realestate/criteriaCore';

	let {
		value,
		isDefault,
		error = false,
		open = false,
		onopen,
		onhover
	}: {
		value: Criteria;
		isDefault: boolean;
		error?: boolean;
		open?: boolean;
		onopen: () => void;
		/** 버튼에 포인터를 올리거나 포커스하면 패널 청크를 미리 받는다 */
		onhover?: () => void;
	} = $props();
</script>

<section class="crit" aria-label="매수 기준" data-testid="criteria-summary">
	<p class="tx">
		<span class="k">매수 기준</span>
		{#if error}
			<span class="sum mute">불러오지 못했어요</span>
		{:else}
			<span class="sum">{summarizeCriteria(value)}</span>
			{#if isDefault}<small class="mute">기본값</small>{/if}
		{/if}
	</p>
	<button
		type="button"
		class="chg"
		aria-haspopup="dialog"
		aria-expanded={open}
		onclick={onopen}
		onpointerenter={onhover}
		onfocus={onhover}>바꾸기</button
	>
</section>

<style>
	.crit {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
		margin-bottom: 8px;
		padding: 4px 4px 4px 12px;
		min-height: 52px;
		border: 1px solid transparent;
		border-radius: var(--radius-md, 12px);
		background: var(--mw-card-bg);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.tx {
		margin: 0;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 8px;
		font-size: var(--text-sm);
	}
	.k {
		color: var(--color-subtle);
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.sum {
		color: var(--color-text);
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	.mute {
		color: var(--color-muted);
		font-weight: 500;
	}
	.chg {
		flex: none;
		min-height: 44px;
		min-width: 64px;
		padding: 0 14px;
		border: 0;
		border-radius: var(--radius-sm, 8px);
		background: transparent;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 700;
		cursor: pointer;
	}
	.chg:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
	}
</style>
