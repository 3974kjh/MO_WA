<script lang="ts" generics="V extends string">
	import { slideIndicator } from '$lib/actions/slideIndicator';
	let {
		options,
		value,
		onchange,
		ariaLabel,
		name
	}: {
		options: { value: V; label: string }[];
		value: V;
		onchange: (v: V) => void;
		ariaLabel: string;
		/** 선택: GET 폼 안의 submit 버튼으로(하이드레이션 전 탭도 `?name=value`로 이동). 뒤에는 클라이언트 이동만. */
		name?: string;
	} = $props();

	function pick(e: MouseEvent, v: V) {
		if (name) e.preventDefault();
		onchange(v);
	}
</script>

<div class="seg" role="group" aria-label={ariaLabel} use:slideIndicator={'pill'}>
	{#each options as o (o.value)}
		<button
			type={name ? 'submit' : 'button'}
			{name}
			value={name ? o.value : undefined}
			aria-pressed={o.value === value}
			onclick={(e) => pick(e, o.value)}>{o.label}</button
		>
	{/each}
</div>

<style>
	.seg {
		display: inline-flex;
		/* §29: 좁은 칸에서 버튼이 줄어 글자가 쪼개지지 않게 — 버튼은 제 폭, 넘치면 안쪽 가로 스크롤(스크롤바 숨김) */
		max-width: 100%;
		overflow-x: auto;
		scrollbar-width: none;
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
		padding: 3px;
		gap: 2px;
	}
	.seg::-webkit-scrollbar {
		display: none;
	}
	button {
		flex: none;
		white-space: nowrap;
		border: 0;
		background: transparent;
		min-height: var(--size-touch);
		padding: 0 14px;
		border-radius: calc(var(--radius-sm) - 1px);
		color: var(--color-muted);
		font-weight: 500;
		font-size: var(--text-sm);
	}
	button[aria-pressed='true'] {
		background: var(--color-surface);
		color: var(--color-accent);
		font-weight: 700;
		box-shadow: var(--shadow-card);
	}
	button:focus-visible {
		outline-offset: -2px; /* 가로 스크롤 상자가 바깥 고리를 자르지 않게 안쪽으로 */
	}
	button:not([aria-pressed='true']):hover {
		color: var(--color-text);
	}
	@media (pointer: coarse) {
		button {
			min-height: var(--size-touch);
		}
	}
</style>
