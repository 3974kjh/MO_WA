<script lang="ts">
	/**
	 * PPMB-48 선택 창 꼬리: 왼쪽 = 고르는 중인 값(임시), 오른쪽 = 취소(X)·적용(체크) 아이콘 버튼.
	 * 적용 전에는 아무것도 바뀌지 않는다. 누름 영역 44(모바일 48).
	 */
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';

	let {
		summary,
		changed,
		oncancel,
		onapply
	}: {
		/** 고르는 중인 값 요약 */
		summary: string;
		/** 적용된 값과 다른지(적용 버튼 강조) */
		changed: boolean;
		oncancel: () => void;
		onapply: () => void;
	} = $props();
</script>

<div class="pf" data-testid="picker-foot">
	<p class="draft" aria-live="polite">
		<span class="k">{changed ? '바꿀 값' : '지금 값'}</span>
		<b class="v">{summary}</b>
	</p>
	<div class="acts">
		<button
			type="button"
			class="ib cancel"
			aria-label="취소"
			title="취소"
			data-testid="picker-cancel"
			onclick={oncancel}><X size={20} strokeWidth={2} aria-hidden="true" /></button
		>
		<button
			type="button"
			class="ib apply"
			class:on={changed}
			aria-label="적용"
			title="적용"
			data-testid="picker-apply"
			onclick={onapply}><Check size={20} strokeWidth={2.2} aria-hidden="true" /></button
		>
	</div>
</div>

<style>
	.pf {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
	}
	.draft {
		flex: 1;
		min-width: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		line-height: 1.3;
	}
	.k {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.v {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.acts {
		display: flex;
		gap: 10px;
		flex: none;
	}
	.ib {
		display: inline-grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
		transition:
			background-color var(--mw-dur-1) var(--mw-ease-std),
			border-color var(--mw-dur-1) var(--mw-ease-std),
			color var(--mw-dur-1) var(--mw-ease-std),
			transform var(--mw-dur-1) var(--mw-ease-std);
	}
	.ib:active {
		transform: scale(var(--mw-press-scale, 0.97));
	}
	.cancel:hover {
		background: var(--color-surface-2);
	}
	.apply {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.apply.on {
		background: var(--color-accent);
		color: var(--color-on-accent, #fff);
	}
	.apply:hover {
		filter: brightness(1.08);
	}
	.ib:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (max-width: 639px) {
		.ib {
			width: 48px;
			height: 48px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ib {
			transition: none;
		}
		.ib:active {
			transform: none;
		}
	}
</style>
