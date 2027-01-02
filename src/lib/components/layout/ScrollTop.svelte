<script lang="ts">
	/**
	 * 맨 위로 버튼. 전체 페이지는 window(문서)가 스크롤한다. 표·목록·시트의 내부 스크롤은 무시한다.
	 * 시트·대화상자·지도·하단 저장 바가 보이면 CSS(:has)로 숨긴다.
	 */
	import ChevronUp from '@lucide/svelte/icons/chevron-up';

	let { blocked = false }: { blocked?: boolean } = $props();
	let visible = $state(false);

	$effect(() => {
		let frame = 0;
		const update = () => {
			frame = 0;
			const root = document.documentElement;
			const path = location.pathname;
			visible =
				path !== '/login' &&
				!path.startsWith('/login/') &&
				window.scrollY >= 400 &&
				root.scrollHeight > root.clientHeight;
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		window.addEventListener('scroll', schedule, { passive: true });
		window.addEventListener('resize', schedule, { passive: true });
		window.addEventListener('pageshow', schedule, { passive: true });
		const main = document.getElementById('main');
		const observer = new ResizeObserver(schedule);
		if (main) observer.observe(main);
		return () => {
			window.removeEventListener('scroll', schedule);
			window.removeEventListener('resize', schedule);
			window.removeEventListener('pageshow', schedule);
			observer.disconnect();
			if (frame) cancelAnimationFrame(frame);
		};
	});

	function toTop() {
		const main = document.getElementById('main');
		window.scrollTo({
			top: 0,
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
		});
		main?.focus({ preventScroll: true });
	}
</script>

<button
	type="button"
	class="scroll-top"
	class:show={visible && !blocked}
	aria-label="맨 위로"
	aria-hidden={visible && !blocked ? undefined : 'true'}
	tabindex={visible && !blocked ? undefined : -1}
	data-testid="scroll-top"
	onclick={toTop}
>
	<ChevronUp size={24} strokeWidth={1.8} aria-hidden="true" focusable="false" />
</button>

<style>
	.scroll-top {
		position: fixed;
		z-index: 48;
		right: calc(
			max(0px, (100% - var(--size-sidebar) - var(--size-content)) / 2) + 28px + var(--safe-right)
		);
		bottom: calc(24px + var(--safe-bottom));
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 48px;
		height: 48px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--mw-stone);
		color: var(--mw-stone-ink);
		box-shadow: var(--mw-stone-sh);
		cursor: pointer;
		opacity: 0;
		transform: scale(0.85);
		visibility: hidden;
		pointer-events: none;
		transition:
			opacity var(--mw-dur-1) var(--mw-ease-in),
			transform var(--mw-dur-1) var(--mw-ease-in),
			visibility 0s var(--mw-dur-1);
	}
	.scroll-top.show {
		opacity: 1;
		transform: scale(1);
		visibility: visible;
		pointer-events: auto;
		transition:
			opacity var(--mw-dur-2) var(--mw-ease-out),
			transform var(--mw-dur-2) var(--mw-ease-out),
			visibility 0s;
	}
	.scroll-top.show:active {
		transform: scale(var(--mw-press-scale));
	}
	.scroll-top:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 3px;
	}
	@media (min-width: 1600px) {
		.scroll-top {
			right: calc(max(0px, (100% - var(--size-sidebar) - 100rem) / 2) + 40px + var(--safe-right));
		}
	}
	@media (min-width: 640px) and (max-width: 1023px) {
		.scroll-top {
			right: calc(20px + var(--safe-right));
		}
	}
	@media (max-width: 639px) {
		.scroll-top {
			right: calc(16px + var(--safe-right));
			/* 하단 탭의 위쪽 1px 경계선까지 제외하고 16px 띄운다 */
			bottom: calc(var(--size-tabbar) + var(--inset-b) + 17px);
		}
	}
	:global(
			body:has(
				dialog[open],
				[aria-modal='true']:not([inert]),
				[role='dialog']:not([inert]),
				[role='alertdialog']:not(dialog, [inert]),
				[data-scrolltop-hide]
			)
		)
		.scroll-top {
		display: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.scroll-top,
		.scroll-top.show,
		.scroll-top.show:active {
			transition: none;
			animation: none;
			transform: none;
		}
	}
	@media print {
		.scroll-top {
			display: none;
		}
	}
</style>
