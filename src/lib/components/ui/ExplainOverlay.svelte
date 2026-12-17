<script lang="ts" module>
	/** 한 화면에 설명은 하나만 연다: 새로 열리면 열려 있던 다른 설명을 닫는다. */
	const OPEN_EVENT = 'mw-explain-open';
</script>

<script lang="ts">
	/**
	 * 재사용 ? 설명 오버레이(목표 전략 설계안 §6 컴포넌트 명세).
	 * - 감싼 카드 오른쪽 위 ? 버튼으로 연다. 설명은 그 카드 위에 z-index로 겹친다(따로 뜨는 창·페이지가 아님).
	 *   카드보다 설명이 길면 아래로 늘어나 다음 카드를 덮는다.
	 * - 열 때 살짝 떠오르고, 닫을 때 짧게 사라진다. 동작 줄이기면 바로 열고 닫는다(애니메이션 0).
	 * - X · 바깥 누르기 · Esc로 닫힌다. 열리면 닫기 버튼으로 포커스, X·Esc로 닫으면 ? 버튼으로 돌아간다.
	 * - 비모달 대화상자(role=dialog, aria-modal=false): 화면의 나머지는 그대로 쓸 수 있다.
	 */
	import { tick, type Snippet } from 'svelte';

	let {
		title,
		label = `${title} 설명 보기`,
		explain,
		children
	}: {
		/** 설명 제목(예: '달성 확률이 뭐예요?') */
		title: string;
		/** ? 버튼의 읽기 이름 */
		label?: string;
		/** 설명 본문 */
		explain: Snippet;
		/** 감쌀 카드 */
		children: Snippet;
	} = $props();

	const uid = $props.id();
	const panelId = `explain-${uid}`;
	const titleId = `explain-${uid}-t`;

	let shown = $state(false);
	let closing = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let panel = $state<HTMLDivElement | null>(null);
	let closeBtn = $state<HTMLButtonElement | null>(null);
	let fallback: ReturnType<typeof setTimeout> | undefined;

	const reduced = () =>
		typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	async function open() {
		clearTimeout(fallback);
		closing = false;
		shown = true;
		document.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: panelId }));
		await tick();
		closeBtn?.focus();
	}

	function finish() {
		clearTimeout(fallback);
		closing = false;
		shown = false;
	}

	function close(returnFocus: boolean) {
		if (!shown || closing) return;
		const focusInside = !!panel && panel.contains(document.activeElement);
		if (returnFocus || focusInside) trigger?.focus();
		if (reduced()) return finish();
		closing = true;
		// animationend가 오지 않는 환경(애니메이션 끔 등) 대비
		fallback = setTimeout(finish, 400);
	}

	function toggle() {
		if (shown && !closing) close(true);
		else void open();
	}

	$effect(() => {
		if (!shown) return;
		const onDown = (e: PointerEvent) => {
			const t = e.target as Node | null;
			if (!t || panel?.contains(t) || trigger?.contains(t)) return;
			close(false);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || closing) return;
			e.stopPropagation();
			close(true);
		};
		const onOther = (e: Event) => {
			if ((e as CustomEvent<string>).detail !== panelId) close(false);
		};
		document.addEventListener('pointerdown', onDown, true);
		document.addEventListener('keydown', onKey);
		document.addEventListener(OPEN_EVENT, onOther);
		return () => {
			document.removeEventListener('pointerdown', onDown, true);
			document.removeEventListener('keydown', onKey);
			document.removeEventListener(OPEN_EVENT, onOther);
		};
	});

	$effect(() => () => clearTimeout(fallback));
</script>

<div class="explain-host" class:raised={shown}>
	{@render children()}
	<button
		bind:this={trigger}
		type="button"
		class="explain-q"
		aria-label={label}
		aria-expanded={shown && !closing}
		aria-controls={shown ? panelId : undefined}
		onclick={toggle}>?</button
	>
	{#if shown}
		<div
			bind:this={panel}
			id={panelId}
			class="explain-panel"
			class:closing
			role="dialog"
			aria-modal="false"
			aria-labelledby={titleId}
			onanimationend={(e) => {
				if (closing && e.target === e.currentTarget) finish();
			}}
		>
			<div class="explain-head">
				<h3 id={titleId} class="explain-title">{title}</h3>
				<button
					bind:this={closeBtn}
					type="button"
					class="explain-x"
					aria-label="닫기"
					onclick={() => close(true)}
				>
					<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
						<path
							d="M18 6 6 18M6 6l12 12"
							fill="none"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linecap="round"
						/>
					</svg>
				</button>
			</div>
			<div class="explain-body">{@render explain()}</div>
		</div>
	{/if}
</div>

<style>
	.explain-host {
		position: relative;
		min-width: 0;
	}
	/* 열린 카드는 다음 카드보다 위에(길어진 설명이 아래 카드를 덮는다).
	   sticky 상단바(z-index 20)보다는 아래 — 스크롤로 밑에 깔린 카드가 제목·테마 버튼을 가리지 않게 */
	.raised {
		z-index: 10;
	}
	.explain-q {
		position: absolute;
		top: 10px;
		right: 10px;
		z-index: 1;
		width: 28px;
		height: 28px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 700;
		line-height: 1;
		cursor: pointer;
	}
	/* 터치 영역은 44px(보이는 원은 28px) */
	.explain-q::before {
		content: '';
		position: absolute;
		inset: -8px;
	}
	.explain-q:hover {
		color: var(--color-text);
		border-color: var(--color-line-strong);
	}
	.explain-q:focus-visible,
	.explain-x:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.explain-panel {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		min-height: 100%;
		z-index: 2;
		box-sizing: border-box;
		padding: 14px 16px 16px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface-2);
		color: var(--color-text);
		box-shadow: var(--shadow-pop);
		transform-origin: top right;
		animation: explain-in var(--mw-dur-2) var(--mw-ease-out) both;
	}
	.explain-panel.closing {
		animation: explain-out var(--mw-dur-1) var(--mw-ease-in) both;
	}
	@keyframes explain-in {
		from {
			opacity: 0;
			transform: translateY(-4px) scale(0.98);
		}
	}
	@keyframes explain-out {
		to {
			opacity: 0;
			transform: translateY(-4px) scale(0.98);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.explain-panel,
		.explain-panel.closing {
			animation: none;
		}
	}
	.explain-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 8px;
	}
	.explain-title {
		font-size: var(--text-base);
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.explain-x {
		position: relative;
		flex: none;
		width: 28px;
		height: 28px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
	}
	.explain-x::before {
		content: '';
		position: absolute;
		inset: -8px;
	}
	.explain-body {
		font-size: var(--text-sm);
		line-height: 1.6;
		color: var(--color-text);
	}
	.explain-body :global(p + p) {
		margin-top: 6px;
	}
</style>
