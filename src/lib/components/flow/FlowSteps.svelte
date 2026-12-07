<script lang="ts">
	/**
	 * t508 단계 흐름도(가벼운 HTML/CSS + 인라인 SVG 화살표). 넓은 칸(≥640, 컨테이너 기준)은 가로, 좁으면 세로.
	 * - 단계: 번호 동그라미 + 짧은 제목 + 한 줄 설명(길면 줄바꿈). 화살표는 회색 한 가지(색 배지·이모지 없음)
	 * - vertical: 넓어도 세로(옆 패널처럼 좁고 긴 자리)
	 * - 움직임: 단계가 차례로 살짝 떠오른다(움직임 줄이기 설정이면 없음)
	 */
	export interface FlowStep {
		t: string;
		d?: string;
	}
	let {
		steps,
		label,
		vertical = false,
		testid = 'flow-steps'
	}: { steps: FlowStep[]; label: string; vertical?: boolean; testid?: string } = $props();
</script>

<div class="fs-box" class:v={vertical}>
	<ol class="fs" aria-label={label} data-testid={testid}>
		{#each steps as s, i (i)}
			<li style:--i={i}>
				<span class="no num" aria-hidden="true">{i + 1}</span>
				<span class="tx">
					<b>{s.t}</b>
					{#if s.d}<span class="d">{s.d}</span>{/if}
				</span>
				{#if i < steps.length - 1}
					<svg class="ar" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
						><path
							d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
						/></svg
					>
				{/if}
			</li>
		{/each}
	</ol>
</div>

<style>
	.fs-box {
		container-type: inline-size;
	}
	.fs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	li {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 10px;
		min-width: 0;
		padding: 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
	}
	.no {
		flex: none;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: var(--color-surface);
		border: 1px solid var(--color-line-strong);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 700;
	}
	li:first-child .no {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-on-accent, #fff);
	}
	.tx {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	b {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
	}
	.d {
		font-size: var(--text-xs);
		line-height: 1.45;
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	/* 세로: 화살표는 다음 칸 사이 가운데 아래쪽 */
	.ar {
		position: absolute;
		left: 50%;
		bottom: -13px;
		z-index: 1;
		transform: translateX(-50%) rotate(90deg);
		color: var(--color-subtle);
		background: var(--color-surface);
		border-radius: 50%;
	}
	@container (min-width: 640px) {
		.fs-box:not(.v) .fs {
			grid-auto-flow: column;
			grid-auto-columns: minmax(0, 1fr);
			gap: 14px;
		}
		.fs-box:not(.v) li {
			flex-direction: column;
		}
		.fs-box:not(.v) .ar {
			left: auto;
			right: -15px;
			bottom: auto;
			top: 50%;
			transform: translateY(-50%);
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		li {
			animation: fs-in var(--mw-dur-3, 0.28s) var(--mw-ease-out, ease-out) both;
			animation-delay: calc(var(--i) * 60ms);
		}
	}
	@keyframes fs-in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
</style>
