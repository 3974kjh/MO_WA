<script lang="ts">
	/**
	 * 메뉴 이동 로딩 오버레이 (t506). 시작 화면(app.html 스플래시)의 아이콘 + 막대 4개를 줄여 쓴다.
	 * B9: 막대는 진행 단계(완료 비율)를 나타내지 않는다. 이동하는 동안 왼쪽부터 차례로 부드럽게 솟았다 내려앉는
	 * 물결을 끝날 때까지 반복한다(CSS keyframes, JS 타이머 없음. 마지막 막대만 accent).
	 * 끝나면(done) 아이콘이 한 번 가볍게 튀고 막대 묶음이 살짝 부풀었다가, leaving에서 흐려지며 사라진다.
	 * 본문만 덮는다(NavStage가 scrim으로 흐리게). 상단바·사이드바는 그대로 눌린다. 보이는 본문 영역 가운데에 고정(t507).
	 * 동작 줄이기: 반복·튀는 움직임 없이 막대가 쉬는 높이로 멈춰 있고, 문구만 바뀐다. 사라질 때는 짧은 페이드.
	 */
	let {
		name,
		step,
		done = false,
		leaving = false
	}: {
		/** 목적지 화면 이름 */
		name: string;
		/** 지금 단계 문구 */
		step: string;
		done?: boolean;
		leaving?: boolean;
	} = $props();
</script>

<div class="wrap" class:leaving data-testid="nav-overlay">
	<section class="ov" class:done>
		<svg class="ic" viewBox="0 0 32 32" width="48" height="48" aria-hidden="true">
			<rect x="1" y="1" width="30" height="30" rx="7.5" />
			<path d="M7.5 13V7L16 13 24.5 7v6" />
			<path d="M7.5 19v6L16 19 24.5 25v-6" />
		</svg>
		<!-- 값 없는(indeterminate) progressbar: 얼마나 됐는지는 말하지 않는다 -->
		<div class="bars" role="progressbar" aria-label="{name} 화면 준비" aria-valuetext={step}>
			{#each [1, 2, 3, 4] as n (n)}
				<span class="bar b{n}"></span>
			{/each}
		</div>
		<p class="name">{name}</p>
		<p class="step" aria-live="polite" aria-atomic="true">{step}</p>
	</section>
</div>

<style>
	/* t507: 스크롤과 상관없이 보이는 본문 영역 가운데에 고정(짧은 로딩 카드와 같은 자리) */
	.wrap {
		position: fixed;
		top: calc(var(--size-topbar) + var(--safe-top));
		left: var(--size-sidebar);
		right: var(--safe-right);
		bottom: var(--safe-bottom);
		padding: 16px;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
		/* t514: 본문 안 sticky 층(탭 줄 6·고정 열 4·목차 40·조건 칩 45)보다 항상 위, 시트(60~)·하단 탭(50)·토스트보다는 아래 */
		z-index: 47;
	}
	/* 보이는 본문 영역(상단바 아래·사이드바 옆·하단 탭 위)의 가운데. 레일(640~1023)은 72, 모바일은 상단바 52 + 하단 탭 */
	@media (max-width: 1023px) {
		.wrap {
			left: var(--size-sidebar-rail);
		}
	}
	@media (max-width: 639px) {
		.wrap {
			top: calc(var(--size-topbar-m) + var(--safe-top));
			left: var(--safe-left);
			bottom: calc(var(--size-tabbar) + var(--inset-b));
		}
	}
	.wrap.leaving {
		animation: ov-out 180ms var(--ease-out) forwards;
	}
	.ov {
		width: 216px;
		padding: 20px 20px 18px;
		display: flex;
		flex-direction: column;
		align-items: center;
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		border: 1px solid var(--color-card-line, var(--color-line));
		box-shadow: var(--shadow-pop);
		animation: ov-in 200ms var(--ease-out) both;
	}
	.ic {
		display: block;
		transform-origin: 50% 100%;
		animation: ov-drop 560ms cubic-bezier(0.3, 0, 0.4, 1) both;
	}
	.ic rect {
		fill: var(--color-accent);
	}
	.ic path {
		fill: none;
		stroke: var(--color-on-accent);
		stroke-width: 3;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.bars {
		display: flex;
		align-items: flex-end;
		gap: 8px;
		height: 40px;
		margin: 14px 0 12px;
	}
	/* B9: 막대는 쉬는 높이(scaleY 0.38)에서 시작해 1.2초 주기로 차례로 솟았다 내려앉는다(140ms 간격의 물결) */
	.bar {
		display: block;
		width: 14px;
		border-radius: 5px;
		transform-origin: 50% 100%;
		transform: scaleY(0.38);
		background: color-mix(in srgb, var(--color-muted) 34%, transparent);
		animation: ov-wave 1200ms cubic-bezier(0.45, 0, 0.55, 1) infinite both;
	}
	.b1 {
		height: 20px;
	}
	.b2 {
		height: 30px;
		background: color-mix(in srgb, var(--color-muted) 52%, transparent);
		animation-delay: 140ms;
	}
	.b3 {
		height: 26px;
		animation-delay: 280ms;
	}
	.b4 {
		height: 40px;
		background: var(--color-accent);
		animation-delay: 420ms;
	}
	.name {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--color-muted);
	}
	.step {
		margin: 2px 0 0;
		font-size: var(--text-md);
		font-weight: 700;
		color: var(--color-text);
		text-align: center;
	}
	/* 완료: 물결은 그대로 둔 채(멈추며 튀지 않게) 막대 묶음이 한 번 살짝 부풀고 아이콘이 가볍게 올라온다 → leaving 페이드 */
	.done .bars {
		animation: ov-pop 260ms cubic-bezier(0.34, 1.8, 0.6, 1);
	}
	.done .ic {
		animation: ov-hop 260ms cubic-bezier(0.34, 1.6, 0.6, 1);
	}
	@keyframes ov-in {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.94);
		}
	}
	@keyframes ov-out {
		to {
			opacity: 0;
			transform: scale(1.04);
		}
	}
	@keyframes ov-drop {
		0% {
			transform: translateY(-24px) scale(0.9);
			opacity: 0;
		}
		35% {
			opacity: 1;
		}
		58% {
			transform: translateY(0) scale(1.1, 0.86);
		}
		78% {
			transform: translateY(-5px) scale(0.97, 1.04);
		}
		100% {
			transform: none;
		}
	}
	@keyframes ov-wave {
		0%,
		70%,
		100% {
			transform: scaleY(0.38);
			opacity: 0.6;
		}
		35% {
			transform: scaleY(1);
			opacity: 1;
		}
	}
	@keyframes ov-pop {
		0% {
			transform: scale(1);
		}
		50% {
			transform: scale(1.08);
		}
		100% {
			transform: scale(1);
		}
	}
	@keyframes ov-hop {
		0% {
			transform: none;
		}
		40% {
			transform: translateY(-7px) scale(0.96, 1.05);
		}
		100% {
			transform: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		/* 전역 규칙(tokens.css)이 길이를 0.01ms로 줄이므로 반복은 아예 끈다(깜빡임 방지). 막대는 쉬는 높이보다 조금 높게 정지 */
		.ov,
		.ic,
		.bar,
		.done .bars,
		.done .ic {
			animation: none;
		}
		.bar {
			transform: scaleY(0.6);
		}
		.wrap.leaving {
			animation: ov-out-rm 120ms linear forwards;
		}
		@keyframes ov-out-rm {
			to {
				opacity: 0;
			}
		}
	}
</style>
