<script lang="ts">
	/**
	 * t484 탭 패널 진행 표시: 탭을 누르면 바로 이 원형 진행 표시가 패널 자리에 나오고, 자료가 오면 내용으로 바뀐다.
	 * - role=status + aria-busy, 글자 '불러오는 중'을 함께 둔다(색·움직임만으로 알리지 않음).
	 * - 동작 줄이기: 회전하지 않고 고리만 보인다. 100ms 뒤에 나타나 빠른 응답에서 깜빡이지 않는다.
	 */
	let { label = '불러오는 중', minHeight = '220px' }: { label?: string; minHeight?: string } =
		$props();
</script>

<div
	class="tl"
	role="status"
	aria-busy="true"
	aria-live="polite"
	style:min-height={minHeight}
	data-testid="tab-loading"
>
	<svg class="tl-ring" viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">
		<circle class="track" cx="20" cy="20" r="16" />
		<circle class="arc" cx="20" cy="20" r="16" />
	</svg>
	<span class="t">{label}</span>
</div>

<style>
	.tl {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 10px;
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 600;
		animation: tl-in var(--mw-dur-2) var(--mw-ease-out) 100ms both;
	}
	.tl-ring {
		animation: tl-spin 0.8s linear infinite;
	}
	.track,
	.arc {
		fill: none;
		stroke-width: 4;
	}
	.track {
		stroke: var(--color-line);
	}
	.arc {
		stroke: var(--color-accent);
		stroke-linecap: round;
		stroke-dasharray: 70 101;
	}
	@keyframes tl-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@keyframes tl-in {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.tl-ring {
			animation: none;
		}
		.tl {
			animation: none;
		}
	}
</style>
