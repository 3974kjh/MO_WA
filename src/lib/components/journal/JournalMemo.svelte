<script lang="ts">
	import UpDownText from '$lib/components/ui/UpDownText.svelte';
	/**
	 * §30 P0-2 일지 메모 — §26(v1.7.10) 시각적 마크다운, D-6(평문 먼저 → 렌더 교체, 실패 시 평문 유지).
	 * - 평문(줄바꿈 보존)을 바로 보이고, 일지 load가 함께 보낸 서버 sanitize 결과(memo_html)를 ReportView(앱에서 {@html}이 있는 유일한 곳)로 바꿔 보인다.
	 * - 렌더러는 서버에만 있고 화면 묶음에 들어가지 않는다. 추가 요청 없음.
	 * - 교체 순간 평문 높이를 min-height로 잠깐 두고 다음 프레임에 푼다(D-6). 실패·메모 없음이면 평문 그대로.
	 */
	import { tick } from 'svelte';
	import type { SanitizedHtml } from '$lib/markdown/types';

	let {
		id,
		memo,
		html = null
	}: {
		id: string;
		memo: string;
		/** 서버 load가 renderReport()로 렌더·sanitize한 메모 HTML */ html?: SanitizedHtml | null;
	} = $props();

	type ReportViewComp = typeof import('$lib/components/report/ReportView.svelte').default;
	let rendered = $state<{ id: string; html: SanitizedHtml; View: ReportViewComp } | null>(null);
	let box = $state<HTMLDivElement>();
	let hold = $state<number | null>(null);

	$effect(() => {
		const jid = id;
		const h = html;
		if (!h || !memo.trim()) return;
		let dead = false;
		void import('$lib/components/report/ReportView.svelte')
			.then(async (m) => {
				if (dead) return;
				const ph = box?.getBoundingClientRect().height ?? 0;
				hold = ph > 0 ? ph : null;
				rendered = { id: jid, html: h, View: m.default };
				await tick();
				if (typeof requestAnimationFrame === 'function')
					requestAnimationFrame(() => requestAnimationFrame(() => (hold = null)));
				else hold = null;
			})
			.catch(() => {
				// 평문 유지(D-6)
			});
		return () => {
			dead = true;
		};
	});

	let current = $derived(rendered && rendered.id === id ? rendered : null);
</script>

<div
	class="memo-box"
	bind:this={box}
	style:min-height={hold != null ? `${hold}px` : undefined}
	data-testid="journal-memo"
	data-rendered={current ? '1' : '0'}
>
	{#if current}
		{@const View = current.View}
		<div class="memo-md">
			<View report={{ a: current.html, b: current.html, hasSplit: false }} />
		</div>
	{:else}
		<p class="memo"><UpDownText text={memo} /></p>
	{/if}
</div>

<style>
	.memo-box {
		min-width: 0;
	}
	/* 평문: 렌더 결과와 같은 글꼴·크기·줄 간격(D-6 '같은 글꼴·크기·여백') */
	.memo {
		white-space: pre-wrap;
		font-size: 16px;
		line-height: 1.65;
		overflow-wrap: anywhere;
		margin: 0;
	}
	/* §26 D-3 메모 본문 16px / 1.65 */
	.memo-md :global(.report-body) {
		font-size: 16px;
		line-height: 1.65;
		max-width: none;
	}
	.memo-md :global(.report-body p) {
		margin: 0 0 0.6em;
	}
	.memo-md :global(.report-body > .body > .part > :last-child),
	.memo-md :global(.report-body p:last-child) {
		margin-bottom: 0;
	}
	@media (prefers-reduced-motion: no-preference) {
		.memo-md {
			animation: memo-in 120ms ease-out;
		}
	}
	@keyframes memo-in {
		from {
			opacity: 0.6;
		}
		to {
			opacity: 1;
		}
	}
</style>
