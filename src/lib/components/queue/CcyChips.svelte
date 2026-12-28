<script lang="ts">
	/** PPMB-52 통화 고르기(원·달러 두 개라 칩 radiogroup). 네이티브 select 대신. 값 이름·저장 형식은 그대로('KRW'|'USD'). */
	let {
		value = $bindable(''),
		id,
		label,
		disabled = false,
		invalid = false
	}: { value: string; id: string; label: string; disabled?: boolean; invalid?: boolean } = $props();
	const LIST = ['KRW', 'USD'] as const;
	const TEXT = { KRW: '원 (KRW)', USD: '달러 (USD)' };
	function key(e: KeyboardEvent, i: number) {
		const j =
			e.key === 'ArrowRight' || e.key === 'ArrowDown'
				? (i + 1) % 2
				: e.key === 'ArrowLeft' || e.key === 'ArrowUp'
					? (i + 1) % 2
					: -1;
		if (j < 0 || disabled) return;
		e.preventDefault();
		value = LIST[j];
		const g = (e.currentTarget as HTMLElement).parentElement;
		requestAnimationFrame(() => g?.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus());
	}
</script>

<div
	{id}
	class="ccy"
	role="radiogroup"
	aria-label={label}
	aria-disabled={disabled ? 'true' : undefined}
	data-invalid={invalid ? 'true' : undefined}
	tabindex="-1"
>
	{#each LIST as c, i (c)}
		<button
			type="button"
			role="radio"
			class="chip"
			aria-checked={value === c}
			tabindex={value === c || (!LIST.includes(value as 'KRW') && i === 0) ? 0 : -1}
			data-value={c}
			{disabled}
			onclick={() => (value = c)}
			onkeydown={(e) => key(e, i)}>{TEXT[c]}</button
		>
	{/each}
</div>

<style>
	.ccy {
		display: flex;
		gap: 8px;
	}
	.chip {
		flex: 1 1 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 500;
		line-height: 1.2;
		cursor: pointer;
	}
	.chip:hover:not(:disabled) {
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.chip[aria-checked='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip[aria-checked='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.chip:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.chip:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	[data-invalid='true'] .chip {
		border-color: var(--color-up);
	}
</style>
