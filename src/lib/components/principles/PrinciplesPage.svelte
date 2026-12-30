<script lang="ts">
	/**
	 * 투자 원칙 화면 (IP-1, handoff §27 v1.7.11). 읽기 전용 — 수정 버튼·입력 없음.
	 * 머리(제목·메타·읽기 전용 한 줄·이번 판에서 바뀐 것) → 지난 판 안내 → 본문 카드(개정 메모 접힘 + 절) → 부록 → 개정 이력.
	 * ≥640 오른쪽 sticky 목차 카드, <640 44px 목차 막대 + 하단 시트(공통 Sheet). 첫 화면은 SSR(스켈레톤 없음).
	 * 본문 HTML은 ReportView만 그린다(조각 = sanitize된 렌더 캐시의 최상위 블록 구간).
	 */
	import { onMount, tick } from 'svelte';
	import { invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import ReportView from '$lib/components/report/ReportView.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import History from '@lucide/svelte/icons/history';
	import List from '@lucide/svelte/icons/list';
	import Lock from '@lucide/svelte/icons/lock';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import Shield from '@lucide/svelte/icons/shield';
	import { changedSectionsLine, PLAIN_CACHE_NOTE, readMinutes } from '$lib/principles/doc';
	import { PLAIN_TRUNCATED_NOTE } from '$lib/markdown/plainNote';
	import { PRINCIPLE_PLAN_BASIS, PRINCIPLE_PLAN_FIELDS } from '$lib/principles/planFields';
	import type { PrinciplesPageData } from '$lib/principles/types';
	import BuyPlanFields from './BuyPlanFields.svelte';
	import PrincipleStats from './PrincipleStats.svelte';
	import RichText from './RichText.svelte';
	import { buildPrinciplesToc, tocName, tocProgress } from '$lib/principles/toc';

	let { data, base = '/principles' }: { data: PrinciplesPageData; base?: string } = $props();

	const WD = ['일', '월', '화', '수', '목', '금', '토'];
	const withWd = (d: string) => `${d}(${WD[new Date(`${d}T00:00:00Z`).getUTCDay()]})`;
	const nf = new Intl.NumberFormat('ko-KR');
	const verHref = (d: string, cur: boolean) => (cur ? base : `${base}?v=${d}`);

	let doc = $derived(data.doc);
	let sel = $derived(data.selected);
	let nums = $derived((doc?.sections ?? []).filter((s) => s.n !== null).map((s) => s.n as number));
	let rangeLabel = $derived(
		nums.length
			? `${Math.min(...nums)}~${Math.max(...nums)}절${data.appendix || doc?.sections.some((s) => s.kind === 'appendix') ? ' + 부록' : ''}`
			: null
	);
	let showPlan = $derived(data.isCurrent && (doc?.sections.some((s) => s.id === 'sec-8') ?? false));
	let basisNote = $derived(
		data.current && data.current.report_date !== PRINCIPLE_PLAN_BASIS
			? `이 정리는 ${PRINCIPLE_PLAN_BASIS}판 기준이에요. 현행(${data.current.report_date})판 본문과 다를 수 있어요.`
			: null
	);
	// Info-2: 직전 판 대비 바뀐 절(화면 계산). summary가 없으면 이 줄이 요약 문단 자리에 들어간다
	let changedLine = $derived(
		data.isCurrent ? changedSectionsLine(data.changedFromPrev, doc?.sections ?? []) : null
	);
	let jumpTo = $derived(changedLine?.first ?? null);
	let changedLabel = $derived(
		(doc?.sections ?? []).filter((s) => s.changed).map((s) => (s.n !== null ? `${s.n}절` : s.short))
	);

	// 목차 카드·시트·목차 막대 'n/N'은 같은 목록 하나(toc)에서 나온다(Nit 1)
	let toc = $derived(
		buildPrinciplesToc(doc?.sections ?? [], {
			showPlan,
			appendix: data.appendix?.section ?? null
		})
	);
	let curId = $state<string | null>(null);
	let prog = $derived(tocProgress(toc, curId));
	let cur = $derived(prog.cur);
	let curName = $derived(tocName(cur));

	let sheetOpen = $state(false);
	let retrying = $state(false);

	const isMobile = () => window.matchMedia('(max-width: 639px)').matches;
	function spy() {
		if (!toc.length) return;
		const off = (isMobile() ? 108 : 76) + 8;
		const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
		if (end) {
			curId = toc[toc.length - 1].id;
			return;
		}
		let id = toc[0].id;
		for (const t of toc) {
			const el = document.getElementById(t.id);
			if (el && el.getBoundingClientRect().top <= off) id = t.id;
		}
		curId = id;
	}
	onMount(() => {
		let raf = 0;
		const on = () => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(spy);
		};
		spy();
		window.addEventListener('scroll', on, { passive: true });
		window.addEventListener('resize', on);
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('scroll', on);
			window.removeEventListener('resize', on);
		};
	});

	function go(id: string) {
		const el = document.getElementById(id);
		if (!el) return;
		const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
		// 주소의 해시만 바꾼다(같은 화면, 기록 추가 없음)
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- 현재 경로 + #앵커
		replaceState(`${page.url.pathname}${page.url.search}#${id}`, page.state);
		const h = el.matches('h2,h3') ? el : el.querySelector<HTMLElement>('h2,h3');
		h?.focus({ preventScroll: true });
	}
	function onToc(e: MouseEvent, id: string) {
		e.preventDefault();
		go(id);
	}
	async function onSheetToc(e: MouseEvent, id: string) {
		e.preventDefault();
		sheetOpen = false;
		await tick();
		requestAnimationFrame(() => go(id));
	}
	async function retry() {
		retrying = true;
		try {
			await invalidateAll();
		} finally {
			retrying = false;
		}
	}
</script>

{#snippet tocList(inSheet: boolean)}
	<ol>
		{#each toc as t (t.id)}
			<li class:sub={t.sub} class:grp={t.grp}>
				<a
					href="#{t.id}"
					aria-current={cur?.id === t.id ? 'location' : undefined}
					class:cur-parent={prog.parentId === t.id}
					onclick={(e) => (inSheet ? onSheetToc(e, t.id) : onToc(e, t.id))}
				>
					<span class="tn num"
						>{#if t.icon}<Icon icon={History} size={16} />{:else}{t.tn}{/if}</span
					>
					<span class="tt">{t.label}</span>
					{#if t.changed}<span class="chg">바뀜</span>{/if}
				</a>
			</li>
		{/each}
	</ol>
{/snippet}

{#if data.state === 'error'}
	<div class="state card" role="alert">
		<span class="s-ic"><Icon icon={CircleAlert} size={24} /></span>
		<h2>투자 원칙을 불러오지 못했어요</h2>
		<p>네트워크나 서버 문제일 수 있어요. 원칙 내용이 바뀐 것은 아니에요.</p>
		<button type="button" class="btn-sec" onclick={retry} disabled={retrying} aria-busy={retrying}>
			<span class:spin={retrying}><Icon icon={RotateCw} size={16} /></span>다시 시도
		</button>
	</div>
{:else if data.state === 'empty' || !sel}
	<div class="state card">
		<span class="s-ic"><Icon icon={Shield} size={24} /></span>
		<h2>등록된 투자 원칙이 없어요</h2>
		<p>
			원칙 문서는 사용자가 직접 정하고, 봇은 개정 제안만 할 수 있어요. 원칙이 등록되면 현행 판과
			개정 이력이 여기에 보여요.
		</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- 확인 대기(/portfolio#queue) 고정 경로 -->
		<a class="btn-sec" href="/portfolio#queue">확인 대기 보기</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</div>
{:else}
	<button
		type="button"
		class="jumpbar"
		aria-haspopup="dialog"
		aria-expanded={sheetOpen}
		onclick={() => (sheetOpen = true)}
	>
		<Icon icon={List} size={20} /><span class="jb-l">목차</span><span class="jb-cur">{curName}</span
		><span class="jb-n num">{prog.n}/{prog.total}</span><Icon icon={ChevronDown} size={18} />
	</button>

	<div class="pr-grid">
		<div class="pr-main">
			<div class="pr-head">
				<h2 class="doc-title">{sel.title}</h2>
				<div class="meta">
					<span class="pr-chip">{data.isCurrent ? '현행' : '지난 판'}</span><span class="mi num"
						>{withWd(sel.report_date)} 개정</span
					>{#if rangeLabel}<span class="mi"
							><span class="dot" aria-hidden="true">·</span>{rangeLabel}</span
						>{/if}{#if sel.chars !== null}<span class="mi"
							><span class="dot" aria-hidden="true">·</span>본문 약 {readMinutes(sel.chars)}분</span
						>{/if}
				</div>
				<p class="ro">
					<Icon icon={Lock} size={16} /><span
						>읽기 전용이에요. 원칙은 개정 제안을 승인할 때만 새 판으로 바뀌어요.</span
					>
				</p>
				{#if data.isCurrent && (sel.summary || changedLine)}
					<div class="change card" data-testid="change-card">
						<div class="c-l">이번 판에서 바뀐 것</div>
						{#if sel.summary}
							<p><RichText text={sel.summary} /></p>
						{:else if changedLine}
							<p data-testid="change-auto">{changedLine.text}</p>
						{/if}
						<div class="c-a">
							{#if jumpTo !== null}
								<a href="#sec-{jumpTo}" onclick={(e) => onToc(e, `sec-${jumpTo}`)}
									>{jumpTo}절로 이동 <Icon icon={ArrowRight} size={16} /></a
								>
							{/if}
							{#if data.history.length > 1}
								<a href="#history" onclick={(e) => onToc(e, 'history')}
									>개정 이력 {data.history.length}개</a
								>
							{/if}
						</div>
					</div>
				{/if}
			</div>

			{#if data.isCurrent && data.principleStats}
				<!-- B7: 최근 90일 확정 복기의 조항별 어김(없거나 읽기 실패면 숨김) -->
				<PrincipleStats stats={data.principleStats} />
			{/if}
			{#if !data.isCurrent && data.current}
				<div class="notice card">
					<span class="n-ic"><Icon icon={History} size={20} /></span>
					<div class="n-t">
						<b>지난 판을 보고 있어요 · <span class="num">{sel.report_date}</span></b>
						<span
							>{`현행은 ${data.current.report_date}판이에요.`}{changedLabel.length
								? ` 현행에서 바뀐 곳: ${changedLabel.join(', ')}`
								: ''}</span
						>
					</div>
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- base = 이 화면 경로(/principles, dev는 /dev/principles) -->
					<a class="btn-sec" href={base}>현행 보기</a>
				</div>
			{/if}

			<article class="doc card" aria-label="{sel.title} 본문">
				{#if doc}
					{#if doc.memo}
						<details class="memo">
							<summary
								><span class="c-t">개정 메모</span><span class="c-s"
									>{[
										doc.memo.date ? `${doc.memo.date} 개정` : null,
										doc.memo.lines ? `${doc.memo.lines}줄` : null
									]
										.filter(Boolean)
										.join(' · ')}</span
								><span class="chev"><Icon icon={ChevronDown} size={18} /></span></summary
							>
							<ReportView report={doc.memo.body} class="pr-body" />
						</details>
					{/if}
					{#each doc.sections as s, i (s.id)}
						<section
							class="sec"
							class:first={i === 0 && !doc.memo}
							id={s.id}
							aria-labelledby="{s.id}-h"
						>
							<h2 id="{s.id}-h" tabindex="-1">
								{#if s.n !== null}<span class="sn num">{s.n}.</span
									>{:else if s.kind === 'appendix'}<span class="sn">부록.</span>{/if}
								{s.title}
								{#if s.changed}<span class="chg">바뀜</span>{/if}
							</h2>
							<ReportView report={s.body} class="pr-body" />
							{#if s.id === 'sec-8' && showPlan}
								<BuyPlanFields
									view={PRINCIPLE_PLAN_FIELDS}
									{basisNote}
									id="sec-8-plan"
									headingId="sec-8-plan-h"
								/>
							{/if}
						</section>
					{/each}
					{#if doc.plain}
						<p class="plain-note" role="note">{PLAIN_CACHE_NOTE}</p>
						{#if doc.truncated}
							<!-- review Nit-1: 평문 대체가 앞부분만 보일 때 ReportView와 같은 문구 -->
							<p class="plain-note" role="note" data-testid="trunc-note">{PLAIN_TRUNCATED_NOTE}</p>
						{/if}
					{/if}
				{:else}
					<p class="plain-note" role="note">본문을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.</p>
				{/if}
			</article>

			{#if data.appendix}
				{@const a = data.appendix}
				<section class="appendix card" id="appendix-profile" aria-labelledby="appendix-profile-h">
					<h2 id="appendix-profile-h" tabindex="-1">
						<span class="sn">부록.</span>
						{a.section.title}
					</h2>
					<p class="src">
						{a.fromDate}판에 실린 분석이에요. 현행 원칙 본문이 아니라 참고용 해석이에요.
					</p>
					<ReportView report={a.section.body} class="pr-body" />
				</section>
			{/if}

			<section class="history card" id="history" aria-labelledby="history-h">
				<h2 id="history-h" tabindex="-1">개정 이력</h2>
				<ol class="hist">
					{#each data.history as h (h.report_date + h.version)}
						{@const here = h.report_date === sel.report_date}
						<li class:is-cur={h.isCurrent}>
							<div class="h-top">
								<span class="h-date num">{withWd(h.report_date)}</span>
								{#if h.isCurrent}<span class="pr-chip">현행</span>{/if}
							</div>
							{#if h.summary}<p><RichText text={h.summary} /></p>{/if}
							{#if h.chars !== null}<div class="h-meta">
									<span class="num">{nf.format(h.chars)}자</span>
								</div>{/if}
							{#if here}
								<span class="h-here">지금 보고 있어요</span>
							{:else}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- base + ?v=날짜 -->
								<a class="btn-sec" href={verHref(h.report_date, h.isCurrent)}>이 판 보기</a>
							{/if}
						</li>
					{/each}
				</ol>
				{#if data.history.length}
					<p class="h-foot">
						지난 판은 읽기 전용으로 열려요. {data.history[data.history.length - 1].report_date} 이전 원본은
						MO_WA에 없어요.
					</p>
				{/if}
			</section>
		</div>

		<aside class="pr-toc" aria-label="목차">
			<nav class="toc card" aria-labelledby="toc-h">
				<div class="toc-h" id="toc-h">목차</div>
				{@render tocList(false)}
			</nav>
		</aside>
	</div>

	<Sheet open={sheetOpen} onclose={() => (sheetOpen = false)} title="목차 · 지금: {curName}">
		<nav class="toc in-sheet" aria-label="목차">
			{@render tocList(true)}
		</nav>
	</Sheet>
{/if}

<style>
	/* §27-1: 앵커 여백은 scroll-margin(108/76)만 쓴다. 앱 전역 html scroll-padding-top(68px, app.css)과 더해지지 않게
	   이 화면에서만 위쪽 padding을 0으로 둔다(아래쪽 탭바 여백은 그대로) */
	:global(html:has(.pr-grid)) {
		scroll-padding-top: 0;
	}
	.num {
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
	}
	.card {
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
	}
	.jumpbar {
		display: none;
	}
	.pr-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 248px;
		gap: 32px;
		align-items: start;
	}
	.pr-main {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.pr-toc {
		position: sticky;
		top: calc(var(--size-topbar) + 16px);
		max-height: calc(100dvh - var(--size-topbar) - 32px);
		overflow: auto;
		scrollbar-width: none;
	}
	.pr-toc::-webkit-scrollbar {
		display: none;
	}

	/* 머리 */
	.pr-head {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 4px 0;
	}
	.doc-title {
		margin: 0;
		font-size: var(--text-2xl);
		line-height: 2.2rem;
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
		color: var(--color-muted);
		font-size: var(--text-base);
	}
	/* 디자이너 Nit(390): 구분점은 뒤 항목에 붙어 함께 줄바꿈 — 줄 끝에 남거나 빠지지 않는다 */
	.meta .mi {
		white-space: nowrap;
	}
	.meta .dot {
		color: var(--color-subtle);
		margin-right: 8px;
	}
	.pr-chip,
	.chg {
		display: inline-flex;
		align-items: center;
		height: 24px;
		padding: 0 8px;
		border-radius: 6px;
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		white-space: nowrap;
	}
	.chg {
		height: 22px;
		padding: 0 6px;
		vertical-align: 3px;
	}
	.ro {
		margin: 0;
		display: flex;
		align-items: flex-start;
		gap: 8px;
		color: var(--color-muted);
		font-size: var(--text-base);
	}
	.ro :global(svg) {
		margin-top: 4px;
	}
	.change {
		padding: 16px 20px;
		margin-top: 6px;
	}
	.c-l {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
		margin-bottom: 4px;
	}
	.change p {
		margin: 0;
		font-size: var(--text-md);
		line-height: 1.65;
	}
	.c-a {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
		margin-top: 6px;
	}
	.c-a a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 40px;
		font-size: var(--text-base);
		font-weight: 600;
		text-decoration: none;
		color: var(--color-accent);
	}
	.c-a a:hover {
		text-decoration: underline;
	}

	/* 지난 판 안내 */
	.notice {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px 16px;
	}
	.n-ic {
		color: var(--color-muted);
		display: flex;
	}
	.n-t {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.n-t b {
		font-size: var(--text-md);
	}
	.n-t > span {
		color: var(--color-muted);
		font-size: var(--text-base);
	}
	.btn-sec {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 40px;
		padding: 0 14px;
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
		color: var(--color-text);
		border-radius: var(--radius-sm);
		font: 600 var(--text-base) / 1 var(--font-sans);
		text-decoration: none;
		cursor: pointer;
		white-space: nowrap;
	}
	.btn-sec:hover {
		background: var(--color-surface-2);
	}
	.btn-sec:disabled {
		cursor: progress;
		color: var(--color-muted);
	}
	.spin {
		display: inline-flex;
	}
	@media (prefers-reduced-motion: no-preference) {
		.spin {
			animation: spin 0.9s linear infinite;
		}
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* 본문 (16px / 1.65, 읽기 폭 70ch) */
	.doc {
		padding: 28px 32px 32px;
	}
	.doc :global(.report-body.pr-body),
	.appendix :global(.report-body.pr-body) {
		max-width: 70ch;
		line-height: 1.65;
	}
	.memo {
		background: var(--color-surface-2);
		border-radius: 10px;
		padding: 0 16px;
		font-size: var(--text-base);
		line-height: 1.6;
	}
	.memo summary {
		list-style: none;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		cursor: pointer;
	}
	.memo summary::-webkit-details-marker {
		display: none;
	}
	.memo .c-t {
		font-weight: 700;
	}
	.memo .c-s {
		flex: 1;
		min-width: 0;
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.memo .chev {
		display: flex;
		color: var(--color-muted);
	}
	.memo[open] {
		padding-bottom: 14px;
	}
	.memo[open] .chev {
		transform: rotate(180deg);
	}
	.memo :global(.report-body.pr-body) {
		font-size: var(--text-base);
	}
	.memo :global(blockquote) {
		background: none;
		padding: 0;
		margin: 0;
		color: var(--color-text);
	}
	.sec {
		padding-top: 28px;
		margin-top: 28px;
		border-top: 1px solid var(--color-line);
	}
	.sec.first {
		padding-top: 0;
		margin-top: 0;
		border-top: 0;
	}
	h2 {
		font-size: var(--text-xl);
		line-height: 1.85rem;
		font-weight: 700;
		margin: 0 0 12px;
	}
	.sn {
		color: var(--color-muted);
		font-weight: 700;
	}
	.sec,
	.appendix,
	.history,
	.sec h2,
	.appendix h2,
	.history h2 {
		scroll-margin-top: 76px;
	}
	h2:focus {
		outline: none;
	}
	h2:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 3px;
	}
	.plain-note {
		margin: 20px 0 0;
		padding-top: 12px;
		border-top: 1px solid var(--color-line);
		color: var(--color-muted);
		font-size: var(--text-sm);
		line-height: 1.25rem;
	}

	/* 부록 · 이력 */
	.appendix,
	.history {
		padding: 24px 32px 28px;
	}
	.appendix .src {
		margin: 0 0 16px;
		color: var(--color-muted);
		font-size: var(--text-base);
		line-height: 1.6;
	}
	.hist {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.hist li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas: 'top act' 'p act' 'm act';
		column-gap: 16px;
		align-items: center;
		padding: 14px 0;
		border-top: 1px solid var(--color-line);
	}
	.hist li:first-child {
		border-top: 0;
		padding-top: 4px;
	}
	.h-top {
		grid-area: top;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.h-date {
		font-size: var(--text-md);
		font-weight: 600;
	}
	.is-cur .h-date {
		font-weight: 700;
	}
	.hist p {
		grid-area: p;
		margin: 4px 0 0;
		font-size: var(--text-md);
		line-height: 1.65;
	}
	.h-meta {
		grid-area: m;
		font-size: var(--text-sm);
		color: var(--color-muted);
		margin-top: 2px;
	}
	.hist .btn-sec,
	.h-here {
		grid-area: act;
	}
	.h-here {
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.h-foot {
		margin: 8px 0 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}

	/* 목차 (현재 절 = 배경 틴트 + accent 글자 + 굵기, 왼쪽 막대 없음) */
	.toc {
		padding: 12px 8px;
	}
	.toc-h {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
		padding: 2px 10px 6px;
	}
	.toc :global(ol) {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.toc :global(a) {
		display: grid;
		grid-template-columns: 28px minmax(0, 1fr) auto;
		align-items: center;
		gap: 4px;
		min-height: 40px;
		padding: 8px 10px;
		border-radius: var(--radius-sm);
		color: var(--color-muted);
		text-decoration: none;
		font-size: var(--text-base);
		line-height: 1.25rem;
	}
	.toc :global(a:hover) {
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	/* 현재가 하위 항목(계획서 필수 항목)이면 부모 8절은 액센트 글자색만(배경 없음 — Nit 2) */
	.toc :global(a.cur-parent) {
		color: var(--color-accent);
	}
	.toc :global(a[aria-current='location']) {
		background: var(--color-accent-soft);
		color: var(--color-accent);
		font-weight: 700;
	}
	.toc :global(.tn) {
		color: inherit;
		display: flex;
		align-items: center;
	}
	.toc :global(.sub a) {
		padding-left: 38px;
		grid-template-columns: minmax(0, 1fr);
		font-size: 13px;
	}
	.toc :global(.sub .tn) {
		display: none;
	}
	.toc :global(.grp) {
		border-top: 1px solid var(--color-line);
		margin-top: 6px;
		padding-top: 6px;
	}
	.toc :global(.grp .tn) {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.toc :global(.grp a) {
		grid-template-columns: 40px minmax(0, 1fr) auto;
	}
	.toc.in-sheet {
		padding: 0;
	}
	.toc.in-sheet :global(a) {
		min-height: 44px;
	}

	/* 상태 */
	.state {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 8px;
		padding: 40px 24px;
	}
	.s-ic {
		color: var(--color-muted);
		display: flex;
	}
	.state h2 {
		margin: 4px 0 0;
		font-size: var(--text-lg);
		line-height: 1.6rem;
	}
	.state p {
		margin: 0 0 8px;
		color: var(--color-muted);
		font-size: var(--text-md);
		line-height: 1.65;
		max-width: 52ch;
	}

	/* 1024~1279 */
	@media (max-width: 1279px) {
		.pr-grid {
			grid-template-columns: minmax(0, 1fr) 220px;
			gap: 24px;
		}
	}
	/* 640~1023 */
	@media (max-width: 1023px) {
		.pr-grid {
			grid-template-columns: minmax(0, 1fr) 200px;
			gap: 20px;
		}
		.doc {
			padding: 24px;
		}
		.appendix,
		.history {
			padding: 20px 24px 24px;
		}
	}
	/* <640: 1열 + 목차 막대 */
	@media (max-width: 639px) {
		.jumpbar {
			position: sticky;
			top: var(--size-topbar-m);
			z-index: 19;
			display: flex;
			align-items: center;
			gap: 8px;
			width: calc(100% + 32px);
			min-height: 44px;
			margin: -16px -16px 16px;
			padding: 0 16px;
			border: 0;
			border-bottom: 1px solid var(--color-line);
			background: var(--color-surface);
			color: var(--color-text);
			font: inherit;
			text-align: left;
			cursor: pointer;
		}
		.jb-l {
			font-size: var(--text-sm);
			color: var(--color-muted);
			font-weight: 600;
		}
		.jb-cur {
			flex: 1;
			min-width: 0;
			font-size: var(--text-base);
			font-weight: 600;
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
		}
		.jb-n {
			font-size: var(--text-sm);
			color: var(--color-muted);
		}
		.pr-grid {
			display: block;
		}
		.pr-toc {
			display: none;
		}
		.doc-title {
			font-size: var(--text-xl);
			line-height: 1.85rem;
		}
		.meta {
			gap: 6px 8px;
		}
		.change {
			padding: 14px 16px;
		}
		.doc {
			padding: 20px 16px 24px;
		}
		.appendix,
		.history {
			padding: 20px 16px;
		}
		h2 {
			font-size: 19px;
			line-height: 1.6rem;
		}
		.sec,
		.appendix,
		.history,
		.sec h2,
		.appendix h2,
		.history h2 {
			scroll-margin-top: 108px;
		}
		.notice {
			flex-wrap: wrap;
		}
		.notice .btn-sec {
			width: 100%;
		}
		.btn-sec {
			min-height: 44px;
		}
		.hist li {
			grid-template-columns: 1fr;
			grid-template-areas: 'top' 'p' 'm' 'act';
			row-gap: 2px;
		}
		.hist .btn-sec {
			margin-top: 8px;
			justify-self: start;
		}
	}
</style>
