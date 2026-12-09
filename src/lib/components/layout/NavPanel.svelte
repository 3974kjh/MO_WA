<script lang="ts">
	/**
	 * 이동 로딩 표시 한 벌(t527). NavStage가 화면이 한가할 때 한 번에 받는다 — 카드·오버레이·scrim이 첫 화면 번들에 들어가지 않는다.
	 * kind: 'overlay' = 다른 메뉴로 이동(오래 걸릴 때 쓰던 오버레이만), 'card' = 같은 메뉴 안(짧을 때 쓰던 카드만).
	 * 둘 다 같은 scrim(본문 sticky 층까지 흐리게) 위에 뜨고, 한 번에 하나만 그려진다.
	 */
	import NavLoading from './NavLoading.svelte';
	import NavOverlay from './NavOverlay.svelte';

	let {
		kind,
		name,
		step,
		percent,
		bars,
		done = false,
		leaving = false
	}: {
		kind: 'overlay' | 'card';
		name: string;
		step: string;
		percent: number;
		bars: number;
		done?: boolean;
		leaving?: boolean;
	} = $props();
</script>

<div class="scrim" class:leaving={leaving || (kind === 'card' && done)} aria-hidden="true"></div>
{#if kind === 'overlay'}
	<NavOverlay {name} {step} {bars} {done} {leaving} />
{:else}
	<NavLoading {name} {step} {percent} {done} />
{/if}

<style>
	/* t514: 보이는 본문 영역만 덮는다(오버레이와 같은 자리). 상단바·사이드바·하단 탭은 덮지 않아 계속 눌린다 */
	.scrim {
		position: fixed;
		top: calc(var(--size-topbar) + var(--safe-top));
		left: var(--size-sidebar);
		right: 0;
		bottom: 0;
		/* t514: 본문 sticky 층(탭 줄·조건 칩·목차·고정 열)까지 덮는다(카드·오버레이 47 바로 아래) */
		z-index: 46;
		background: color-mix(in srgb, var(--color-canvas) 64%, transparent);
		animation: nv-dim 200ms var(--ease-out) both;
	}
	.scrim.leaving {
		pointer-events: none;
		animation: nv-undim 180ms var(--ease-out) forwards;
	}
	@keyframes nv-dim {
		from {
			opacity: 0;
		}
	}
	@keyframes nv-undim {
		to {
			opacity: 0;
		}
	}
	@media (max-width: 1023px) {
		.scrim {
			left: var(--size-sidebar-rail);
		}
	}
	@media (max-width: 639px) {
		.scrim {
			top: calc(var(--size-topbar-m) + var(--safe-top));
			left: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.scrim,
		.scrim.leaving {
			animation-duration: 0.01ms;
		}
	}
</style>
