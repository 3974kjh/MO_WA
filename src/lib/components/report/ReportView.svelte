<script lang="ts">
	/**
	 * 리포트 본문 (FE-15, DS §7-5, H §3·§4).
	 * `{@html}`은 앱 전체에서 **이 파일에만** 있고, 서버 renderReport()가 sanitize한 결과만 받는다(테스트로 검사).
	 * - mode=summary: A(요약)만, detail: A + B(상세 근거). hasSplit=false면 토글 없이 전체(a)를 보인다.
	 * - 용어 풀이(.gloss): PC는 title 툴팁, 탭·Enter·Space면 하단 시트로 설명을 연다.
	 */
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { PLAIN_TRUNCATED_NOTE } from '$lib/markdown/plainNote';
	import type { ReportMode, SanitizedHtml } from '$lib/markdown/types';

	let {
		report,
		mode = 'detail',
		class: className = ''
	}: {
		/** 서버 renderReport() 결과(sanitize 완료). a·b는 SanitizedHtml 브랜드 타입이라 일반 string을 넣을 수 없다 */
		report: { a: SanitizedHtml; b: SanitizedHtml; hasSplit: boolean; truncated?: boolean };
		mode?: ReportMode;
		class?: string;
	} = $props();

	let showB = $derived(report.hasSplit && mode === 'detail' && report.b.length > 0);
	let gloss = $state<{ term: string; text: string } | null>(null);

	function glossFrom(e: Event): HTMLElement | null {
		const t = e.target;
		return t instanceof Element ? (t.closest('.gloss') as HTMLElement | null) : null;
	}
	function open(el: HTMLElement) {
		gloss = { term: el.dataset.gloss ?? el.textContent ?? '', text: el.title };
	}
	function onclick(e: MouseEvent) {
		const el = glossFrom(e);
		if (el) open(el);
	}
	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' && e.key !== ' ') return;
		const el = glossFrom(e);
		if (!el) return;
		e.preventDefault();
		open(el);
	}
</script>

<!-- 본문 안 .gloss(tabindex=0)의 클릭·키 입력을 위임으로 받는다. 본문 자체는 상호작용 요소가 아니다. -->
<article class="report-body {className}">
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="body" {onclick} {onkeydown}>
		<div class="part part-a">
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitize된 renderReport() 결과만(FE-15) -->
			{@html report.a}
		</div>
		{#if showB}
			<div class="part part-b">
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitize된 renderReport() 결과만(FE-15) -->
				{@html report.b}
			</div>
		{/if}
	</div>
	{#if report.truncated}
		<!-- 평문 대체가 앞부분만 보일 때(Nit-15): 본문({@html}) 밖의 고정 문구라 본문 마지막 줄과 섞이지 않는다 -->
		<p class="trunc-note" role="note">{PLAIN_TRUNCATED_NOTE}</p>
	{/if}
</article>

<Sheet open={gloss !== null} onclose={() => (gloss = null)} title={gloss?.term ?? '용어 풀이'}>
	<p class="gloss-text">{gloss?.text}</p>
</Sheet>

<style>
	.report-body {
		font-size: var(--text-md);
		line-height: 1.7rem;
		max-width: var(--size-prose);
		color: var(--color-text);
		word-break: keep-all;
		overflow-wrap: break-word;
	}
	.trunc-note {
		margin: 8px 0 0;
		padding-top: 12px;
		border-top: 1px solid var(--color-line);
		color: var(--color-muted);
		font-size: var(--text-sm);
		line-height: 1.25rem;
	}
	.part :global(h2) {
		font-size: var(--text-xl);
		line-height: 1.85rem;
		font-weight: 700;
		margin: 40px 0 12px;
		padding-top: 8px;
		scroll-margin-top: 84px;
	}
	.part :global(h3) {
		font-size: var(--text-lg);
		font-weight: 700;
		margin: 28px 0 8px;
		scroll-margin-top: 84px;
	}
	.part :global(h4) {
		font-size: var(--text-base);
		font-weight: 700;
		margin: 20px 0 6px;
	}
	.part :global(p) {
		margin: 0 0 14px;
	}
	.part :global(ul),
	.part :global(ol) {
		padding-left: 22px;
		margin: 0 0 14px;
	}
	.part :global(ul) {
		list-style: disc;
	}
	.part :global(ol) {
		list-style: decimal;
	}
	.part :global(li) {
		margin: 4px 0;
	}
	.part :global(strong),
	.part :global(b) {
		font-weight: 700;
	}
	.part :global(a) {
		color: var(--color-accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.part :global(blockquote) {
		margin: 0 0 16px;
		padding: 10px 16px;
		background: var(--color-surface-2);
		color: var(--color-muted);
		border-radius: var(--radius-sm);
		font-size: var(--text-base);
	}
	.part :global(blockquote p:last-child) {
		margin-bottom: 0;
	}
	.part :global(.gloss) {
		border-bottom: 1px dotted var(--color-subtle);
		cursor: help;
	}
	.part :global(.callout) {
		display: flex;
		gap: 10px;
		padding: 12px 14px;
		border-radius: var(--radius-md);
		margin: 0 0 16px;
		font-size: var(--text-base);
		line-height: 1.5rem;
		background: var(--color-surface-2);
		color: var(--color-text);
		border: 1px solid var(--color-line);
	}
	.part :global(.callout.warn) {
		background: var(--color-warn-soft);
	}
	.part :global(.callout.err) {
		background: var(--color-up-soft);
	}
	.part :global(.callout .ic) {
		flex: none;
	}
	.part :global(.callout-body > :last-child) {
		margin-bottom: 0;
	}
	.part :global(.details) {
		margin: 0 0 16px;
		padding: 8px 14px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
	}
	.part :global(.details > summary) {
		cursor: pointer;
		font-weight: 600;
		min-height: var(--size-touch);
		display: flex;
		align-items: center;
	}
	.part :global(.tbl-wrap) {
		overflow-x: auto;
		margin: 0 0 18px;
		max-width: 100%;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	.part :global(.tbl) {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-table);
		font-variant-numeric: tabular-nums;
	}
	.part :global(.tbl th),
	.part :global(.tbl td) {
		padding: 8px 12px;
		border-bottom: 1px solid var(--color-line);
		text-align: left;
		white-space: nowrap;
	}
	.part :global(.tbl th) {
		background: var(--color-surface-2);
		font-weight: 600;
	}
	.part :global(.tbl [align='right']) {
		text-align: right;
	}
	.part :global(.tbl [align='center']) {
		text-align: center;
	}
	.part :global(.tbl tr:last-child td) {
		border-bottom: 0;
	}
	.part :global(code) {
		font-family: var(--font-mono);
		font-size: 0.9em;
		background: var(--color-surface-2);
		padding: 1px 5px;
		border-radius: var(--radius-xs);
	}
	.part :global(pre) {
		overflow-x: auto;
		margin: 0 0 16px;
		padding: 12px 14px;
		background: var(--color-surface-2);
		border-radius: var(--radius-md);
	}
	.part :global(pre code) {
		padding: 0;
		background: none;
	}
	.part :global(hr) {
		border: 0;
		border-top: 1px solid var(--color-line);
		margin: 28px 0;
	}
	.part :global(img) {
		max-width: 100%;
		height: auto;
	}
	.part :global(figure) {
		margin: 0 0 18px;
	}
	.part :global(figcaption) {
		font-size: var(--text-xs);
		color: var(--color-subtle);
		margin-top: 6px;
	}
	/* ── R-FMT-14 리치 블록 (DESIGN §3-2, handoff §26). 토큰만 쓴다. 이 컴포넌트를 쓰는 리포트 경로에서만 실린다 ── */
	.report-body {
		container: rb / inline-size;
	}
	.part :global(.flow),
	.part :global(.tranche-fig) {
		margin: 16px 0;
		padding: 14px;
		border-radius: var(--radius-lg);
		background: var(--color-surface-2);
		overflow-x: auto;
	}
	.part :global(.flow-cap) {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
		margin: 0 0 10px;
	}
	.part :global(.flow-steps),
	.part :global(.fbs),
	.part :global(.tranche) {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.part :global(.flow-steps) {
		display: grid;
		gap: 20px;
	}
	.part :global(.fs) {
		position: relative;
		margin: 0;
	}
	.part :global(.fs + .fs::before) {
		content: '';
		position: absolute;
		left: 23px;
		top: -19px;
		height: 14px;
		border-left: 1.5px solid var(--color-line-strong);
	}
	.part :global(.fs + .fs::after) {
		content: '';
		position: absolute;
		left: 19px;
		top: -6px;
		border: 5px solid transparent;
		border-top-color: var(--color-line-strong);
	}
	.part :global(.fs-box) {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		background: var(--color-surface);
		border: 1px solid var(--color-line);
		border-radius: var(--radius-lg);
		padding: 10px 12px;
		box-shadow: var(--shadow-card);
	}
	.part :global(.fs-n),
	.part :global(.fs-qm) {
		flex: none;
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1;
	}
	.part :global(.fs.em .fs-box) {
		background: var(--color-accent-soft);
	}
	.part :global(.fs.em .fs-n) {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-on-accent);
	}
	.part :global(.fs-b) {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.part :global(.fs-t) {
		font-weight: 600;
		font-size: var(--text-base);
		line-height: 1.5;
	}
	.part :global(.fs-d) {
		font-size: var(--text-sm);
		line-height: 1.45;
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.part :global(.fs-q) {
		display: flex;
		gap: 8px;
		align-items: center;
		padding: 8px 12px;
		border: 1.5px dashed var(--color-line-strong);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
	}
	.part :global(.fbs) {
		margin-top: 10px;
		display: grid;
		gap: 10px;
	}
	.part :global(.fb) {
		display: grid;
		gap: 6px;
		align-content: start;
		margin: 0;
	}
	.part :global(.fb-l) {
		justify-self: start;
		font-size: var(--text-sm);
		font-weight: 600;
		padding: 2px 8px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		border: 1px solid var(--color-line);
	}
	.part :global(.kpi) {
		display: grid;
		gap: 8px;
		margin: 12px 0 16px;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.part :global(.kpi.n1) {
		grid-template-columns: minmax(0, 1fr);
	}
	.part :global(.kpi.n3) {
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}
	.part :global(.k) {
		background: var(--color-surface-2);
		border-radius: var(--radius-md);
		padding: 12px 14px;
		display: grid;
		gap: 2px;
		align-content: start;
	}
	.part :global(.k dt),
	.part :global(.k dd) {
		margin: 0;
	}
	.part :global(.k-l),
	.part :global(.k-s) {
		font-size: var(--text-sm);
		line-height: 1.4;
		color: var(--color-muted);
	}
	.part :global(.k-v) {
		font-size: var(--text-xl);
		font-weight: 700;
		line-height: 1.3;
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
	}
	.part :global(.up) {
		color: var(--color-up);
	}
	.part :global(.down) {
		color: var(--color-down);
	}
	.part :global(.tranche) {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(48px, 1fr);
		gap: 8px;
		align-items: end;
	}
	.part :global(.tr) {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		gap: 4px;
		margin: 0;
		font-variant-numeric: tabular-nums;
	}
	.part :global(.tr-bar) {
		width: 100%;
		max-width: 48px;
		border-radius: var(--radius-xs) var(--radius-xs) 0 0;
		background: var(--color-accent);
	}
	.part :global(.tr-p) {
		font-size: var(--text-base);
		font-weight: 700;
	}
	.part :global(.tr-n) {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.part :global(.tr-c) {
		min-height: 2.8em;
		line-height: 1.4;
		font-size: var(--text-sm);
		color: var(--color-muted);
		text-align: center;
	}
	.part :global(.h5) {
		height: 4px;
	}
	.part :global(.h10) {
		height: 8px;
	}
	.part :global(.h15) {
		height: 12px;
	}
	.part :global(.h20) {
		height: 16px;
	}
	.part :global(.h25) {
		height: 20px;
	}
	.part :global(.h30) {
		height: 24px;
	}
	.part :global(.h35) {
		height: 28px;
	}
	.part :global(.h40) {
		height: 32px;
	}
	.part :global(.h45) {
		height: 36px;
	}
	.part :global(.h50) {
		height: 40px;
	}
	.part :global(.h55) {
		height: 44px;
	}
	.part :global(.h60) {
		height: 48px;
	}
	.part :global(.h65) {
		height: 52px;
	}
	.part :global(.h70) {
		height: 56px;
	}
	.part :global(.h75) {
		height: 60px;
	}
	.part :global(.h80) {
		height: 64px;
	}
	.part :global(.h85) {
		height: 68px;
	}
	.part :global(.h90) {
		height: 72px;
	}
	.part :global(.h95) {
		height: 76px;
	}
	.part :global(.h100) {
		height: 80px;
	}
	.part :global(.bd) {
		display: inline-grid;
		place-items: center;
		padding: 0 8px;
		height: 24px;
		border-radius: var(--radius-sm);
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1;
		vertical-align: 1px;
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.part :global(.bd.buy) {
		background: var(--color-up-soft);
		color: var(--color-up);
	}
	.part :global(.bd.sell) {
		background: var(--color-down-soft);
		color: var(--color-down);
	}
	/* R-4: 연한 배경 위 글자는 --color-warn·--color-ok. --color-warn-fill은 글자에 쓰지 않는다 */
	.part :global(.bd.stop),
	.part :global(.bd.warn) {
		background: var(--color-warn-soft);
		color: var(--color-warn);
	}
	.part :global(.bd.done) {
		background: var(--color-ok-soft);
		color: var(--color-ok);
	}
	.part :global(.bd.est) {
		background: transparent;
		border: 1px dashed var(--color-line-strong);
		color: var(--color-muted);
	}
	.part :global(li.task) {
		list-style: none;
		margin: 0 0 8px -22px;
		display: flex;
		gap: 8px;
		align-items: baseline;
	}
	.part :global(.ck) {
		flex: none;
		position: relative;
		width: 18px;
		height: 18px;
		border: 1.5px solid var(--color-line-strong);
		border-radius: var(--radius-xs);
		transform: translateY(3px);
	}
	.part :global(li.task.done .ck) {
		background: var(--color-accent);
		border-color: var(--color-accent);
	}
	/* R-2: 18px 칸 안 흰 체크(5×10px, 선 2px, 45° 회전, 시각 중앙) */
	.part :global(li.task.done .ck::after) {
		content: '';
		position: absolute;
		left: 50%;
		top: 45%;
		width: 5px;
		height: 10px;
		border: solid var(--color-on-accent);
		border-width: 0 2px 2px 0;
		transform: translate(-50%, -50%) rotate(45deg);
	}
	.part :global(.sr) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	.part :global(.tbl th.num),
	.part :global(.tbl td.num) {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	@container rb (min-width: 560px) {
		.part :global(.kpi.n4),
		.part :global(.kpi.n5) {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	@container rb (min-width: 640px) {
		.part :global(.fbs) {
			grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
		}
		.part :global(.h5) {
			height: 5px;
		}
		.part :global(.h10) {
			height: 10px;
		}
		.part :global(.h15) {
			height: 14px;
		}
		.part :global(.h20) {
			height: 19px;
		}
		.part :global(.h25) {
			height: 24px;
		}
		.part :global(.h30) {
			height: 29px;
		}
		.part :global(.h35) {
			height: 34px;
		}
		.part :global(.h40) {
			height: 38px;
		}
		.part :global(.h45) {
			height: 43px;
		}
		.part :global(.h50) {
			height: 48px;
		}
		.part :global(.h55) {
			height: 53px;
		}
		.part :global(.h60) {
			height: 58px;
		}
		.part :global(.h65) {
			height: 62px;
		}
		.part :global(.h70) {
			height: 67px;
		}
		.part :global(.h75) {
			height: 72px;
		}
		.part :global(.h80) {
			height: 77px;
		}
		.part :global(.h85) {
			height: 82px;
		}
		.part :global(.h90) {
			height: 86px;
		}
		.part :global(.h95) {
			height: 91px;
		}
		.part :global(.h100) {
			height: 96px;
		}
	}
	.gloss-text {
		font-size: var(--text-md);
		line-height: 1.6rem;
	}
	@media (max-width: 639px) {
		.part :global(h2) {
			font-size: var(--text-lg);
			scroll-margin-top: 120px;
		}
		.part :global(h3) {
			scroll-margin-top: 120px;
		}
	}
</style>
