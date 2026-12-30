<script lang="ts">
	/**
	 * 리포트 본문 (FE-15, DS §7-5, H §3·§4).
	 * `{@html}`은 앱 전체에서 **이 파일에만** 있고, 서버 renderReport()가 sanitize한 결과만 받는다(테스트로 검사).
	 * - mode=summary: A(요약)만, detail: A + B(상세 근거). hasSplit=false면 토글 없이 전체(a)를 보인다.
	 * - 용어 풀이(.gloss): PC는 title 툴팁, 탭·Enter·Space면 하단 시트로 설명을 연다.
	 * - visual=true(상세 화면): 마운트 뒤 브라우저에서만 본문 패턴을 도형·흐름 블록으로 바꾼다($lib/markdown/visualize).
	 *   서버 렌더·캐시는 그대로라 SSR CPU가 늘지 않는다. 본문이 바뀌면 {#key}로 블록을 새로 만들어 이전 변환이 남지 않는다.
	 */
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { PLAIN_TRUNCATED_NOTE } from '$lib/markdown/plainNote';
	import type { ReportMode, SanitizedHtml } from '$lib/markdown/types';
	import { visualizeReport } from '$lib/markdown/visualize';
	import { tintUpDown } from '$lib/format/updown';
	import { stickyCol } from '$lib/actions/stickyCol';
	import { releaseDiagrams } from '$lib/diagram/svg';

	let {
		report,
		mode = 'detail',
		visual = false,
		class: className = ''
	}: {
		/** 서버 renderReport() 결과(sanitize 완료). a·b는 SanitizedHtml 브랜드 타입이라 일반 string을 넣을 수 없다 */
		report: { a: SanitizedHtml; b: SanitizedHtml; hasSplit: boolean; truncated?: boolean };
		mode?: ReportMode;
		/** 상세 화면 본문 시각화(도형·흐름 블록, 브라우저에서만) */
		visual?: boolean;
		class?: string;
	} = $props();

	let showB = $derived(report.hasSplit && mode === 'detail' && report.b.length > 0);
	let gloss = $state<{ term: string; text: string } | null>(null);

	/** 마운트 뒤 한 번 본문을 시각 블록으로 바꾼다. 실패해도 원래 글자는 그대로다 */
	function visualize(node: HTMLElement, on: boolean) {
		if (on)
			try {
				visualizeReport(node);
			} catch {
				// 원래 본문 그대로
			}
		// §31 A-1: 글 속 오르내림 색은 visual과 상관없이(일지 메모·원칙 본문도)
		try {
			tintUpDown(node); // t482: 글 속 오르내림 값 빨강·파랑
		} catch {
			// 색 없이 그대로
		}
		// 흐름도 폭 관찰 끊기(본문이 바뀌면 {#key}로 새 노드가 생긴다)
		return { destroy: () => releaseDiagrams(node) };
	}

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
<article class="report-body {className}" use:stickyCol>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="body" {onclick} {onkeydown}>
		{#key report.a}
			<div class="part part-a" use:visualize={visual}>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitize된 renderReport() 결과만(FE-15) -->
				{@html report.a}
			</div>
		{/key}
		{#if showB}
			{#key report.b}
				<div class="part part-b" use:visualize={visual}>
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitize된 renderReport() 결과만(FE-15) -->
					{@html report.b}
				</div>
			{/key}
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
		--color-line: var(--mw-div);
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
		font-weight: 800;
		color: var(--mw-title);
		margin: 28px 0 8px;
		scroll-margin-top: 84px;
	}
	.part :global(h4) {
		font-size: var(--text-base);
		font-weight: 700;
		color: var(--color-label);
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
	/* t482: 굵은 글자는 강조색(링크보다 짙은 틸·밑줄 없음). 링크·배지·오르내림 안의 굵은 글자는 그 색을 따른다 */
	.part :global(strong),
	.part :global(b) {
		font-weight: 700;
		color: var(--color-emph);
	}
	.part :global(a strong),
	.part :global(a b),
	.part :global(.up strong),
	.part :global(.down strong),
	.part :global(.mw-up strong),
	.part :global(.mw-down strong),
	.part :global(.bd strong),
	.part :global(.callout strong) {
		color: inherit;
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
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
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
		background: var(--mw-w);
		font-weight: 700;
		color: var(--color-label);
	}
	/* 표 첫 열(항목 이름)은 굵게, 숫자 칸은 600 */
	.part :global(.tbl td:first-child) {
		font-weight: 600;
	}
	/* t512: 가로로 넘치는 리포트 표 — 첫 열(항목 이름) 고정, 밀렸을 때만 경계 그림자 */
	.part :global(.tbl tr > :first-child) {
		position: sticky;
		left: 0;
		z-index: 1;
		background: var(--mw-w);
		transition: box-shadow 0.15s ease;
	}
	.part :global(.tbl thead tr > :first-child) {
		background: var(--mw-w);
		z-index: 3;
	}
	.part :global(.tbl-wrap[data-scrolled] .tbl tr > :first-child) {
		box-shadow:
			inset -1px 0 0 var(--color-line),
			6px 0 10px -6px rgb(0 0 0 / 0.28);
	}
	.part :global(.tbl td.num) {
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
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-lg);
		padding: 10px 12px;
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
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
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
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
	.part :global(.k-l) {
		color: var(--color-label);
		font-weight: 600;
	}
	.part :global(.k-v) {
		font-size: var(--text-xl);
		font-weight: 700;
		line-height: 1.3;
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
	}
	.part :global(.mw-up),
	.part :global(.mw-down) {
		font-weight: 700;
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
	/* ── 상세 본문 시각화(t478, $lib/markdown/visualize). 회색 + 액센트 1색, 둥근 카드, 왼쪽 굵은 색 막대 없음 ── */
	.part :global(.vz-cards) {
		list-style: none;
		margin: 8px 0 18px;
		padding: 0;
		display: grid;
		gap: 8px;
		grid-template-columns: minmax(0, 1fr);
	}
	.part :global(.vz-card) {
		margin: 0;
		padding: 12px 14px;
		display: grid;
		gap: 4px;
		align-content: start;
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
	}
	.part :global(.vz-card-t) {
		font-weight: 700;
		line-height: 1.45;
		color: var(--color-label);
	}
	.part :global(.vz-card-d) {
		font-size: var(--text-base);
		line-height: 1.6;
		color: var(--color-text);
	}
	.part :global(.vz-cards.kpi) {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.part :global(.vz-cards.kpi .vz-card) {
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
		border-color: transparent;
	}
	.part :global(.vz-cards.kpi .vz-card-t) {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-label);
	}
	.part :global(.vz-cards.kpi .vz-card-d) {
		font-size: var(--text-lg);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.part :global(.vz-steps) {
		list-style: none;
		margin: 10px 0 18px;
		padding: 0;
	}
	.part :global(.vz-step) {
		position: relative;
		display: grid;
		grid-template-columns: 28px minmax(0, 1fr);
		gap: 12px;
		margin: 0;
		padding-bottom: 14px;
	}
	.part :global(.vz-step:last-child) {
		padding-bottom: 0;
	}
	.part :global(.vz-step:not(:last-child)::before) {
		content: '';
		position: absolute;
		left: 13px;
		top: 32px;
		bottom: 6px;
		border-left: 1.5px solid var(--color-line-strong);
	}
	.part :global(.vz-step:not(:last-child)::after) {
		content: '';
		position: absolute;
		left: 9px;
		bottom: 0;
		border: 5px solid transparent;
		border-top-color: var(--color-line-strong);
	}
	.part :global(.vz-step-n) {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		margin-top: 6px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 700;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.part :global(.vz-step-b) {
		min-width: 0;
		padding: 10px 14px;
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
	}
	.part :global(.vz-step-t) {
		line-height: 1.5;
	}
	.part :global(.vz-step-d) {
		margin-top: 4px;
		line-height: 1.6;
	}
	.part :global(.vz-step-b > ul),
	.part :global(.vz-step-b > ol) {
		margin: 6px 0 0;
	}
	.part :global(.vz-tl) {
		list-style: none;
		margin: 8px 0 18px;
		padding: 0;
	}
	.part :global(.vz-tl-i) {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 2px;
		margin: 0;
		padding: 0 0 14px 22px;
	}
	.part :global(.vz-tl-i::before) {
		content: '';
		position: absolute;
		left: 0;
		top: 0.45rem;
		width: 11px;
		height: 11px;
		border-radius: var(--radius-full);
		border: 2px solid var(--color-accent);
		background: var(--color-surface);
	}
	.part :global(.vz-tl-i:not(:last-child)::after) {
		content: '';
		position: absolute;
		left: 5px;
		top: 1.3rem;
		bottom: 0.1rem;
		border-left: 1.5px solid var(--color-line);
	}
	.part :global(.vz-tl-d) {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-info);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.part :global(.vz-tl-b) {
		min-width: 0;
	}
	.part :global(.vz-cmp) {
		display: grid;
		gap: 10px;
		grid-template-columns: minmax(0, 1fr);
		margin: 10px 0 18px;
	}
	.part :global(.vz-cmp-col) {
		min-width: 0;
		padding: 12px 14px;
		border: 1px solid transparent;
		border-radius: var(--radius-lg);
		background: var(--mw-card-bg);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
	}
	.part :global(.vz-cmp-h) {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 6px;
		font-weight: 700;
	}
	.part :global(.vz-cmp-g) {
		flex: none;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--color-line-strong);
		color: var(--color-muted);
		font-weight: 700;
		line-height: 1;
	}
	.part :global(.vz-cmp-col.pos .vz-cmp-g) {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.part :global(.vz-cmp-col > ul),
	.part :global(.vz-cmp-col > ol) {
		margin: 0;
		padding-left: 18px;
	}
	.part :global(.vz-chain-l) {
		display: block;
		margin-bottom: 4px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
	}
	.part :global(.vz-chain) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 4px;
		margin: 2px 0;
	}
	.part :global(.vz-node) {
		display: inline-block;
		max-width: 100%;
		padding: 4px 10px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		font-size: var(--text-sm);
		line-height: 1.45;
	}
	.part :global(.vz-node:last-child) {
		border-color: var(--color-accent);
		background: var(--color-accent-soft);
	}
	.part :global(.vz-arr) {
		flex: none;
		color: var(--color-subtle);
		font-size: var(--text-sm);
		padding: 0 2px;
	}
	.part :global(.vz-chain-tail) {
		display: block;
		margin-top: 6px;
	}
	.part :global(li.vz-chain-host) {
		margin: 8px 0;
	}
	/* 흐름도(t479, $lib/diagram). 그림 칸 스타일은 그릴 때 한 번 넣는다(첫 화면 CSS에 없음) */
	.part :global(.dg-host > .dg-fig) {
		margin: 6px 0 4px;
	}
	.part :global(.vz-key) {
		padding: 12px 14px;
		border-radius: var(--radius-md);
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
	}
	@container rb (min-width: 560px) {
		.part :global(.vz-cards:not(.wide)) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.part :global(.vz-cards.kpi) {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.part :global(.vz-cmp) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.part :global(.vz-tl-i) {
			grid-template-columns: 76px minmax(0, 1fr);
			gap: 12px;
		}
		.part :global(.vz-tl-d) {
			font-size: var(--text-base);
			color: var(--color-text);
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
