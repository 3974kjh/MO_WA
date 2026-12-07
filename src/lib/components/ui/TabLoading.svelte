<script lang="ts">
	/**
	 * t484 탭 패널 진행 표시: 탭을 누르면 바로 이 진행 표시가 패널 자리에 나오고, 자료가 오면 내용으로 바뀐다.
	 * t506: 원형 → 가는 둥근 막대가 좌우로 쓸고 가는 모양(accent), 아래에 내용 자리 스켈레톤. 메뉴 이동 카드·오버레이와 같은 결.
	 * - role=status + aria-busy, 글자 '불러오는 중'을 함께 둔다(색·움직임만으로 알리지 않음).
	 * - 동작 줄이기: 쓸고 가는 움직임·스켈레톤 광택이 멈추고 막대만 보인다. 100ms 뒤에 나타나 빠른 응답에서 깜빡이지 않는다.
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
	<span class="t">{label}</span>
	<div class="bar" aria-hidden="true"><i></i></div>
	<div class="sk" aria-hidden="true">
		<span style="width: 70%"></span><span style="width: 92%"></span><span style="width: 56%"></span>
	</div>
</div>

<style>
	.tl {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 10px;
		padding: 16px 0;
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 600;
		animation: tl-in var(--mw-dur-2) var(--mw-ease-out) 100ms both;
	}
	.bar {
		position: relative;
		width: min(220px, 60%);
		height: 4px;
		border-radius: var(--radius-full);
		background: color-mix(in srgb, var(--color-muted) 22%, transparent);
		overflow: hidden;
	}
	.bar i {
		position: absolute;
		inset: 0 auto 0 0;
		width: 38%;
		border-radius: var(--radius-full);
		background: linear-gradient(
			90deg,
			color-mix(in srgb, var(--color-accent) 35%, transparent),
			var(--color-accent) 60%,
			color-mix(in srgb, var(--color-accent) 70%, var(--color-on-accent))
		);
		animation: tl-sweep 1.3s cubic-bezier(0.45, 0, 0.35, 1) infinite;
	}
	.sk {
		width: min(260px, 70%);
		display: flex;
		flex-direction: column;
		gap: 7px;
		margin-top: 6px;
	}
	.sk span {
		display: block;
		height: 8px;
		border-radius: var(--radius-full);
		background: linear-gradient(
			90deg,
			color-mix(in srgb, var(--color-muted) 14%, transparent) 30%,
			color-mix(in srgb, var(--color-muted) 26%, transparent) 50%,
			color-mix(in srgb, var(--color-muted) 14%, transparent) 70%
		);
		background-size: 300% 100%;
		animation: tl-sk 1.6s ease-in-out infinite;
	}
	.sk span:nth-child(2) {
		animation-delay: 120ms;
	}
	.sk span:nth-child(3) {
		animation-delay: 240ms;
	}
	@keyframes tl-sweep {
		from {
			transform: translateX(-105%);
		}
		to {
			transform: translateX(270%);
		}
	}
	@keyframes tl-sk {
		from {
			background-position: 100% 0;
		}
		to {
			background-position: 0 0;
		}
	}
	@keyframes tl-in {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bar i {
			animation: none;
			width: 100%;
			opacity: 0.6;
		}
		.sk span {
			animation: none;
		}
		.tl {
			animation: none;
		}
	}
</style>
