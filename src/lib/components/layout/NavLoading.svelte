<script lang="ts">
	/**
	 * 같은 메뉴 안 이동 로딩 카드. 본문 영역(사이드바·상단바는 그대로)에 뜬다.
	 * B9: 퍼센트·채움 게이지를 없앴다. 얼마나 됐는지 대신, 막대 안을 accent 띠가 끝날 때까지 부드럽게 오가며 쓸고 간다
	 * (CSS keyframes 반복, transform만 → 레이아웃 없음). 끝나면(done) 띠가 멈추고 막대가 한 번 차오르며 카드가 흐려진다.
	 * 색은 기존 토큰만 쓰고 면·테두리·그림자는 전역 .card를 재사용한다. 동작 줄이기: 반복을 끄고 띠는 가운데에 멈춘다.
	 */
	let {
		name,
		step,
		done = false
	}: {
		/** 목적지 화면 이름 */
		name: string;
		/** 지금 단계 문구 */
		step: string;
		/** 완료 연출(막대가 차오른 뒤 서서히 사라짐) */
		done?: boolean;
	} = $props();
</script>

<div class="wrap" class:done data-testid="nav-loading">
	<section class="panel card">
		<p class="name">{name}</p>
		<p class="step" aria-live="polite" aria-atomic="true">{step}</p>
		<!-- 값 없는(indeterminate) progressbar -->
		<div class="track" role="progressbar" aria-label="{name} 화면 준비" aria-valuetext={step}>
			<div class="glide"></div>
		</div>
		<!-- 내용 자리 표시(스켈레톤): 장식, 읽히지 않는다 -->
		<div class="sk" aria-hidden="true">
			<span style="width: 72%"></span><span style="width: 94%"></span><span style="width: 58%"
			></span>
		</div>
	</section>
</div>

<style>
	/* t507: 스크롤과 상관없이 보이는 본문 영역 가운데에 고정(오버레이와 같은 자리라 카드 → 오버레이로 바뀔 때 튀지 않는다) */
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
		animation: nl-fade 200ms var(--ease-out) both;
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
	.panel {
		width: min(100%, 440px);
		padding: 20px;
		border-radius: var(--radius-md);
	}
	.name {
		margin: 0 0 4px;
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--color-muted);
	}
	.step {
		margin: 0 0 12px;
		font-size: var(--text-md);
		font-weight: 600;
	}
	/* t506: 가늘고(5px) 둥근 막대. B9: 안에서 accent 띠(폭 36%)가 1.4초 주기로 왼쪽 밖 → 오른쪽 밖을 반복해 쓸고 간다 */
	.track {
		position: relative;
		height: 5px;
		border-radius: var(--radius-full);
		background: color-mix(in srgb, var(--color-muted) 22%, transparent);
		overflow: hidden;
	}
	.glide {
		position: absolute;
		inset: 0 auto 0 0;
		width: 36%;
		border-radius: var(--radius-full);
		background: var(--color-accent);
		transform: translateX(-100%);
		animation: nl-sweep 1400ms cubic-bezier(0.45, 0, 0.55, 1) infinite;
	}
	.sk {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-top: 16px;
	}
	.sk span {
		display: block;
		height: 9px;
		border-radius: var(--radius-full);
		background: linear-gradient(
			90deg,
			color-mix(in srgb, var(--color-muted) 14%, transparent) 30%,
			color-mix(in srgb, var(--color-muted) 28%, transparent) 50%,
			color-mix(in srgb, var(--color-muted) 14%, transparent) 70%
		);
		background-size: 300% 100%;
		animation: nl-sk 1.6s ease-in-out infinite;
	}
	.sk span:nth-child(2) {
		animation-delay: 120ms;
	}
	.sk span:nth-child(3) {
		animation-delay: 240ms;
	}
	@keyframes nl-sk {
		from {
			background-position: 100% 0;
		}
		to {
			background-position: 0 0;
		}
	}
	/* 완료: 띠 반복을 멈추고 막대 전체가 120ms에 차오른다 → 120ms 두었다가 120ms 페이드(FINISH_HOLD_MS 250 안) */
	.done .sk span {
		animation-play-state: paused;
	}
	.done {
		animation: nl-out 120ms var(--ease-out) 120ms forwards;
	}
	.done .glide {
		width: 100%;
		transform: none;
		transform-origin: 0 50%;
		animation: nl-fill 120ms var(--ease-out) both;
	}
	@keyframes nl-fade {
		from {
			opacity: 0;
		}
	}
	@keyframes nl-out {
		to {
			opacity: 0;
		}
	}
	@keyframes nl-sweep {
		to {
			transform: translateX(280%);
		}
	}
	@keyframes nl-fill {
		from {
			transform: scaleX(0.36);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		/* 전역 규칙(tokens.css)이 길이를 0.01ms로 줄이므로 반복은 끄고 띠를 가운데에 멈춘다 */
		.glide {
			animation: none;
			transform: translateX(89%);
		}
		.sk span {
			animation: none;
		}
	}
</style>
