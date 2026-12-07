<script lang="ts">
	/**
	 * 메뉴 이동 로딩 오버레이 (t506). 시작 화면(app.html 스플래시)의 아이콘 + 막대 4개를 줄여 쓴다.
	 * 퍼센트가 아니라 실제 단계: 막대는 단계가 끝날 때마다 하나씩 통통 솟는다(마지막 막대만 accent).
	 * 본문만 덮는다(NavStage가 scrim으로 흐리게). 상단바·사이드바는 그대로 눌린다. 보이는 본문 영역 가운데에 고정(t507).
	 * 동작 줄이기: 튀는 움직임·나타남 없이 막대가 정적으로 채워진다.
	 */
	import { OVERLAY_BARS } from '$lib/nav/navProgress';

	let {
		name,
		step,
		bars,
		done = false,
		leaving = false
	}: {
		/** 목적지 화면 이름 */
		name: string;
		/** 지금 단계 문구 */
		step: string;
		/** 채워진 단계 수 0~4 (4는 완료) */
		bars: number;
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
		<div
			class="bars"
			role="progressbar"
			aria-label="{name} 화면 준비"
			aria-valuemin={0}
			aria-valuemax={OVERLAY_BARS}
			aria-valuenow={bars}
			aria-valuetext="{name} 화면 준비 {bars}/{OVERLAY_BARS}단계"
		>
			{#each [1, 2, 3, 4] as n (n)}
				<span class="bar b{n}" class:on={bars >= n} data-on={bars >= n ? '1' : '0'}></span>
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
	.bar {
		display: block;
		width: 14px;
		border-radius: 5px;
		transform-origin: 50% 100%;
		transform: scaleY(0.16);
		opacity: 0.5;
		background: color-mix(in srgb, var(--color-muted) 34%, transparent);
	}
	.b1 {
		height: 20px;
	}
	.b2 {
		height: 30px;
		background: color-mix(in srgb, var(--color-muted) 52%, transparent);
	}
	.b3 {
		height: 26px;
	}
	.b4 {
		height: 40px;
		background: var(--color-accent);
	}
	.bar.on {
		transform: none;
		opacity: 1;
		animation: ov-bar 520ms cubic-bezier(0.34, 1.8, 0.6, 1) both;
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
	/* 완료: 막대 묶음이 한 번 튀고 아이콘이 살짝 눌렸다 올라온다 */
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
	@keyframes ov-bar {
		from {
			transform: scaleY(0.16);
			opacity: 0.5;
		}
	}
	@keyframes ov-pop {
		0% {
			transform: scale(1);
		}
		50% {
			transform: scale(1.14);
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
		.ov,
		.ic,
		.bar.on,
		.done .bars,
		.done .ic {
			animation: none;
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
