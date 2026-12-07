<script lang="ts">
	/**
	 * 메뉴 이동 로딩 패널. 본문 영역(사이드바·상단바는 그대로)에 뜬다.
	 * 문구는 바 위(aria-live), 퍼센트는 바 오른쪽 위. 게이지는 transform으로만 움직인다(레이아웃 없음).
	 * 색은 기존 토큰만 쓰고 면·테두리·그림자는 전역 .card를 재사용한다. 동작 줄이기: 전환·애니메이션은 tokens.css 전역 규칙이 끄고, 무한 광택만 여기서 숨긴다.
	 */
	let {
		name,
		step,
		percent,
		done = false
	}: {
		/** 목적지 화면 이름 */
		name: string;
		/** 지금 단계 문구 */
		step: string;
		/** 0~100 정수 */
		percent: number;
		/** 완료 연출(100%를 채운 뒤 서서히 사라짐) */
		done?: boolean;
	} = $props();
	// 스크린리더가 이동 한 번에 수십 번 읽지 않도록 보조기술 값은 10% 단위(완료 100%만 예외). 화면 숫자는 그대로 정확하다.
	let ariaPercent = $derived(percent >= 100 ? 100 : Math.floor(percent / 10) * 10);
</script>

<div class="wrap" class:done data-testid="nav-loading">
	<section class="panel card">
		<p class="name">{name}</p>
		<div class="row">
			<p class="step" aria-live="polite" aria-atomic="true">{step}</p>
			<span class="pct num" aria-hidden="true">{percent}%</span>
		</div>
		<div
			class="track"
			role="progressbar"
			aria-label="{name} 화면 준비"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={ariaPercent}
			aria-valuetext="{name} 화면 준비 {ariaPercent}%"
		>
			<div class="fill" style:transform="translateX({percent - 100}%)"></div>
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
	.row {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
		font-size: var(--text-md);
		font-weight: 600;
	}
	.step {
		margin: 0;
	}
	.pct {
		font-weight: 700;
		color: var(--color-accent);
	}
	/* t506: 더 가늘고(5px) 둥근 막대. 채움은 부드럽게 따라오고, 광택이 지나간다(오버레이와 같은 accent) */
	.track {
		height: 5px;
		border-radius: var(--radius-full);
		background: color-mix(in srgb, var(--color-muted) 22%, transparent);
		overflow: hidden;
	}
	.fill {
		height: 100%;
		border-radius: var(--radius-full);
		background: var(--color-accent);
		transition: transform 520ms cubic-bezier(0.22, 0.8, 0.24, 1);
		overflow: hidden;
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
	/* 은은한 광택: 게이지 안에서만 지나간다 */
	.fill::after {
		content: '';
		display: block;
		height: 100%;
		background: linear-gradient(
			90deg,
			transparent,
			color-mix(in srgb, var(--color-on-accent) 38%, transparent),
			transparent
		);
		transform: translateX(-100%);
		animation: nl-sheen 1.6s ease-in-out infinite;
	}
	/* 완료: 막대와 숫자가 같은 프레임에 100%(전환 없음) → 120ms 두었다가 120ms 페이드(FINISH_HOLD_MS 안). 본문은 그 뒤에 보인다 */
	.done .sk span {
		animation-play-state: paused;
	}
	.done {
		animation: nl-out 120ms var(--ease-out) 120ms forwards;
	}
	.done .fill {
		transition: none;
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
	@keyframes nl-sheen {
		to {
			transform: translateX(100%);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.fill::after {
			display: none;
		}
		.sk span {
			animation: none;
		}
	}
</style>
