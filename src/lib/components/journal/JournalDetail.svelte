<script lang="ts">
	import JournalNav from './JournalNav.svelte';
	import JournalMemo from './JournalMemo.svelte';
	/**
	 * FE-06 일지 상세 본문(PC 우측 패널 · 태블릿 모달 · 모바일 전체 시트가 함께 쓴다).
	 * 메모는 §30 P0-2부터 JournalMemo가 평문을 먼저 보이고 서버 렌더러·sanitize 결과(ReportView)로 바꾼다(§26 D-6).
	 * 가격·손익분기 가격은 단가라 축약하지 않는다(Money kind=unit, 행 통화).
	 */
	import { resolve } from '$app/paths';
	import Money from '$lib/components/ui/Money.svelte';
	import { briefingDetailPath } from '$lib/routing/briefings';
	import JournalKindBadges from './JournalKindBadges.svelte';
	import {
		JOURNAL_STATE_LABEL,
		dotDate,
		qtyText,
		type JournalItem,
		type ReportOption
	} from '$lib/journal/view';
	import { NO_TICKER_NAMES, tickerLabel, type TickerNames } from '$lib/stocks/tickerLabel';

	let {
		item,
		report,
		position,
		prev,
		next,
		onprev,
		onnext,
		onedit,
		onarchive,
		headingId,
		actions = true,
		navInBody = true,
		names = NO_TICKER_NAMES
	}: {
		/** false면 이전·다음 줄을 본문에 그리지 않는다(바깥이 아래 고정 칸에 JournalNav를 둔다 — t485) */
		navInBody?: boolean;
		item: JournalItem;
		report: ReportOption | null;
		/** '3 / 30' — 목록 안에 있을 때만 */
		position: string | null;
		prev: string | null;
		next: string | null;
		onprev: () => void;
		onnext: () => void;
		onedit: () => void;
		onarchive: () => void;
		headingId?: string;
		/** false면 수정·보관 버튼을 그리지 않는다(모달은 .sheet-foot 에 고정 — DS v1.7.7) */
		actions?: boolean;
		/** 종목 코드 → 이름(표시만) */
		names?: TickerNames;
	} = $props();

	let instrumentText = $derived(
		item.instrument_ticker
			? item.instrument_name
				? `${item.instrument_name} (${item.instrument_ticker})`
				: item.instrument_ticker
			: item.tickers.map((t) => tickerLabel(t, names)).join(', ') || '—'
	);
	let reportPath = $derived(report ? briefingDetailPath(report) : null);

	// B7 복기·원칙 체크: 버튼을 눌러야 지연 청크를 불러오고 그때 한 번 읽는다(상세를 열 때마다 요청하지 않음).
	// 포인터를 올리거나 포커스하면 청크만 미리 받는다. 다른 일지로 넘어가면 접는다.
	let reviewOpenFor = $state<string | null>(null);
	let reviewOpen = $derived(reviewOpenFor === item.id);
	const loadReview = () => import('./JournalReview.svelte');
	const prefetchReview = () => void loadReview().catch(() => {});
</script>

<article class="detail" data-testid="journal-detail" data-id={item.id}>
	{#if navInBody}<JournalNav {position} {prev} {next} {onprev} {onnext} />{/if}
	<JournalKindBadges {item} state={false} {names} />
	<h2 class="dp-title" id={headingId} data-toc="요약">{item.title}</h2>
	<dl class="kv">
		<dt>날짜</dt>
		<dd class="num">{dotDate(item.entry_date)}</dd>
		<dt>종목</dt>
		<dd>{instrumentText}</dd>
		<dt>가격</dt>
		<dd class="num" data-testid="journal-price">
			{#if item.price != null && item.currency}<Money
					value={item.price}
					currency={item.currency}
					kind="unit"
					label="가격"
				/>{:else}—{/if}
		</dd>
		<dt>수량</dt>
		<dd class="num">{item.qty == null ? '—' : qtyText(item.qty, item.instrument_asset_type)}</dd>
		<dt>손익분기 가격</dt>
		<dd class="num">
			{#if item.breakeven != null && item.currency}<Money
					value={item.breakeven}
					currency={item.currency}
					kind="unit"
					label="손익분기 가격"
				/>{:else}—{/if}
		</dd>
		<dt>상태</dt>
		<dd>{item.kind === 'review' ? '—' : JOURNAL_STATE_LABEL[item.state]}</dd>
	</dl>
	<h3 class="mw-sub" data-toc="메모">메모</h3>
	{#if item.memo_md && item.memo_md.trim()}
		{#key item.id}<JournalMemo
				id={item.id}
				memo={item.memo_md}
				html={item.memo_html ?? null}
			/>{/key}
	{:else}
		<p class="memo muted">메모 없음</p>
	{/if}
	<h3 class="mw-sub" data-toc="근거·출처">근거·출처</h3>
	<div class="links">
		{#if item.source_url}
			<!-- 외부 주소는 사용자가 입력한 http(s) 주소만(DB CHECK R-VAL-S04). -->
			<!-- eslint-disable svelte/no-navigation-without-resolve -->
			<a class="link" href={item.source_url} target="_blank" rel="noopener noreferrer nofollow"
				>↗ 출처 열기</a
			>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/if}
		{#if report}
			{#if reportPath}
				<a class="link" href={resolve(reportPath)}>↗ 브리핑 {dotDate(report.report_date)}</a>
			{:else}
				<span class="link">리포트 · {report.title}</span>
			{/if}
		{:else if item.report_id}
			<span class="link muted">연결한 리포트</span>
		{/if}
		{#if !item.source_url && !item.report_id}<span class="muted">없음</span>{/if}
	</div>
	<h3 class="mw-sub" data-toc="복기">복기·원칙 체크</h3>
	<div>
		<button
			type="button"
			class="link rv-toggle"
			aria-expanded={reviewOpen}
			aria-controls="rv-{item.id}"
			data-testid="review-toggle"
			onpointerenter={prefetchReview}
			onfocus={prefetchReview}
			onclick={() => (reviewOpenFor = reviewOpen ? null : item.id)}
			>{reviewOpen ? '복기 접기' : '복기·원칙 체크 열기'}</button
		>
	</div>
	<div class="rv-wrap" class:open={reviewOpen} id="rv-{item.id}">
		<div class="rv-in">
			{#if reviewOpen}
				{#await loadReview()}
					<p class="muted rv-load" role="status">불러오는 중…</p>
				{:then { default: JournalReview }}
					<JournalReview id={item.id} />
				{:catch}
					<p class="muted rv-load">복기 화면을 불러오지 못했어요. 다시 열어 주세요.</p>
				{/await}
			{/if}
		</div>
	</div>
	{#if actions}
		<div class="actions">
			<button type="button" class="btn preset-outlined-surface-500" onclick={onedit}>수정</button>
			<button type="button" class="btn text-muted hover:preset-tonal" onclick={onarchive}
				>보관</button
			>
		</div>
	{/if}
</article>

<style>
	.detail {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.dp-title {
		font-size: var(--text-xl);
		line-height: 1.85rem;
		margin: 4px 0 6px;
		overflow-wrap: anywhere;
	}
	.kv {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 8px 16px;
		margin: 0 0 8px;
	}
	.kv dt {
		color: var(--color-subtle);
		font-weight: 400;
		font-size: var(--text-sm);
	}
	.kv dd {
		margin: 0;
		text-align: right;
		color: var(--color-text);
		font-weight: 600;
	}
	.mw-sub {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-weight: 700;
		margin: 6px 0 0;
	}
	.memo {
		white-space: pre-wrap;
		line-height: 1.6rem;
		overflow-wrap: anywhere;
		margin: 0;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.link {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		padding: 0 10px;
		border: 1px solid var(--color-line-strong);
		border-radius: 999px;
		font-size: var(--text-sm);
		color: var(--color-text);
		text-decoration: none;
	}
	.muted {
		color: var(--color-muted);
	}
	.rv-toggle {
		background: transparent;
		cursor: pointer;
		font: inherit;
		font-size: var(--text-sm);
		min-height: 44px;
	}
	.rv-wrap {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows var(--mw-dur-2, 200ms) var(--mw-ease-out, ease-out);
	}
	.rv-wrap.open {
		grid-template-rows: 1fr;
	}
	.rv-in {
		min-height: 0;
		overflow: hidden;
	}
	.rv-load {
		margin: 0;
		font-size: var(--text-sm);
	}
	@media (prefers-reduced-motion: reduce) {
		.rv-wrap {
			transition: none;
		}
	}
	.actions {
		display: flex;
		gap: 8px;
		margin-top: 12px;
	}
</style>
