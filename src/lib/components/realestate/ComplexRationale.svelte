<script lang="ts">
	/**
	 * 단지 점수 근거(re-rationale R1). 시트를 열었을 때만 청크·자료(GET /realestate/complex/{id}/rationale)를 불러온다.
	 * - 총점과 전일 대비(상승 빨강 ▲ / 하락 파랑 ▼), 9개 항목 가로 막대(가중치 작게), 판단이 섞인 항목은 '분석가 판단' 글자 표시.
	 * - 항목을 누르면 실제 값·산식·근거 문장·근거 링크가 열린다(높이 전환 모션, 동작 줄이기면 즉시). 열린 칸만 읽힌다(inert).
	 * - 상태: 불러오는 중(뼈대) · 실패(다시 시도) · 근거 없음 · 항목 점수만 있음. 글은 모두 평문(마크다운·HTML 해석 없음), 링크는 https 새 창.
	 */
	import { untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { cachedRationale, fetchRationale } from '$lib/realestate/rationaleClient';
	import type { RationaleView, RationaleViewItem } from '$lib/realestate/rationale';
	import { RATIONALE_SLOT_H } from '$lib/realestate/rationaleLayout';

	let { id }: { id: string } = $props();
	const SKEL_ROWS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let view = $state<RationaleView | null>(null);
	let attempt = $state(0);
	let open = $state<Record<string, boolean>>({});

	$effect(() => {
		const cid = id;
		void attempt;
		const hit = cachedRationale(cid);
		if (hit) {
			untrack(() => {
				view = hit;
				status = 'ready';
			});
			return;
		}
		untrack(() => (status = 'loading'));
		let alive = true;
		fetchRationale(cid)
			.then((v) => {
				if (!alive) return;
				view = v;
				status = 'ready';
			})
			.catch(() => {
				if (alive) status = 'error';
			});
		return () => {
			alive = false;
		};
	});

	const nf = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
	const md = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
	const judged = (it: RationaleViewItem) => it.kind === 'judged' || it.kind === 'mixed';
	const hasDetail = (it: RationaleViewItem) =>
		!!(it.value || it.method || it.text || it.links.length);
	const dir = (d: number | null) => (d == null || d === 0 ? 'flat' : d > 0 ? 'up' : 'down');
	const deltaText = (d: number) => (d > 0 ? '▲ ' : d < 0 ? '▼ ' : '') + nf.format(Math.abs(d));

	let reportHref = $derived.by(() => {
		const r = view?.report;
		if (!r) return null;
		const base = resolve('/(app)/realestate/briefs/[date]/[slug]', { date: r.date, slug: r.slug });
		return r.anchor ? base + '#' + encodeURIComponent(r.anchor) : base;
	});
</script>

<section
	class="rat"
	aria-label="점수 근거"
	data-testid="complex-rationale"
	aria-busy={status === 'loading'}
	style:--rat-slot-h="{RATIONALE_SLOT_H}px"
>
	<div class="head">
		<h4>점수 근거</h4>
		{#if status === 'ready' && view?.asOf}<span class="asof">{md(view.asOf)} 기준</span>{/if}
	</div>

	{#if status === 'loading'}
		<div class="skel" role="status" aria-label="점수 근거를 불러오는 중">
			{#each SKEL_ROWS as n (n)}
				<span class="sk-row"><i class="sk-l"></i><i class="sk-b"></i></span>
			{/each}
		</div>
	{:else if status === 'error'}
		<div class="box" role="alert">
			<p>점수 근거를 불러오지 못했어요</p>
			<button type="button" class="retry" onclick={() => attempt++}>다시 시도</button>
		</div>
	{:else if !view || view.items.length === 0}
		<div class="box" data-testid="rationale-empty">
			<p>아직 점수 근거가 없어요</p>
			<small>항목별 점수와 근거가 올라오면 여기에 보여요</small>
		</div>
	{:else}
		{#if view.total.score != null}
			<p class="tot" data-testid="rationale-total">
				<span class="k">총점</span>
				<b>{nf.format(view.total.score)}</b><small>/100</small>
				{#if view.total.delta != null}
					<span class="dl {dir(view.total.delta)}" data-testid="rationale-total-delta">
						{#if view.total.delta !== 0}<span class="sr-only"
								>{view.total.delta > 0 ? '상승' : '하락'}
							</span>{/if}{view.total.delta === 0 ? '변동 없음' : deltaText(view.total.delta)}
						{#if view.total.prevAsOf}<span class="vs"
								>전일 대비 · {md(view.total.prevAsOf)} 비교</span
							>{:else}<span class="vs">전일 대비</span>{/if}
					</span>
				{/if}
			</p>
		{/if}
		{#if !view.hasRationale}
			<p class="note" data-testid="rationale-scores-only">
				항목 점수만 있어요. 근거는 아직 올라오지 않았어요.
			</p>
		{/if}
		<ul class="items">
			{#each view.items as it (it.key)}
				{@const isOpen = !!open[it.key]}
				<li class="it" data-testid="rationale-item" data-key={it.key}>
					{#snippet rowBody()}
						<span class="nm">
							<span class="lb">{it.label}</span>
							{#if it.weight != null}<small class="wt">가중치 {it.weight}</small>{/if}
							{#if judged(it)}<small class="jd" data-testid="rationale-judged">분석가 판단</small
								>{/if}
						</span>
						<span class="sc">{nf.format(it.score)}</span>
						<span class="dl {dir(it.delta)}">
							{#if it.delta != null && it.delta !== 0}<span class="sr-only"
									>{it.delta > 0 ? '상승' : '하락'}
								</span>{deltaText(it.delta)}{/if}
						</span>
						<span class="bar" aria-hidden="true"
							><i style:width="{Math.max(0, Math.min(100, it.score))}%"></i></span
						>
					{/snippet}
					{#if hasDetail(it)}
						<button
							type="button"
							class="row btn-row"
							aria-expanded={isOpen}
							aria-controls="rat-{it.key}"
							onclick={() => (open[it.key] = !isOpen)}
						>
							{@render rowBody()}
							<ChevronDown class="chev" size={16} aria-hidden="true" />
						</button>
						<div class="pn" class:open={isOpen} id="rat-{it.key}" inert={!isOpen}>
							<div class="in">
								<div class="inner">
									{#if it.value}<p class="val">{it.value}</p>{/if}
									{#if it.method}<p class="mt"><span class="k">산식</span> {it.method}</p>{/if}
									{#if it.text}<p class="tx">{it.text}</p>{/if}
									{#if it.links.length}
										<ul class="lks">
											{#each it.links as l, li (li + '|' + l.url)}
												<li>
													<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 외부 https 근거 링크(서버가 https 만 통과) -->
													<a
														href={l.url}
														target="_blank"
														rel="noopener noreferrer nofollow external"
														>{l.label}<span class="sr-only"> (새 창)</span></a
													>
												</li>
											{/each}
										</ul>
									{/if}
								</div>
							</div>
						</div>
					{:else}
						<div class="row">{@render rowBody()}</div>
					{/if}
				</li>
			{/each}
		</ul>
		{#if view.flow.length}
			<ol class="flow" aria-label="점수 산출 순서">
				{#each view.flow as f, i (i)}<li>{f}</li>{/each}
			</ol>
		{/if}
		{#each view.notes as n, i (i)}<p class="note" data-testid="rationale-note">{n}</p>{/each}
		{#if reportHref}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve()로 만든 주소 -->
			<a class="rep" href={reportHref} data-testid="rationale-report">점수 근거 리포트 보기</a>
		{/if}
	{/if}
</section>

<style>
	.rat {
		box-sizing: border-box;
		margin: 0;
		padding: 12px 0 0;
		border-top: 1px solid var(--color-line);
		min-height: 181px;
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		min-height: 28px;
	}
	h4 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.asof {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	/* 불러오는 동안 높이를 다 읽어 온 뒤 모습(막대 9줄 접힘 + 순서 + 링크)에 가깝게 잡아 둔다 — 도착해도 아래 내용이 밀리지 않게(R1 리뷰 Info). */
	.rat[aria-busy='true'] {
		min-height: var(--rat-slot-h);
	}
	.skel {
		height: calc(var(--rat-slot-h) - 49px);
		margin-top: 8px;
		display: grid;
		grid-auto-rows: 51px;
		align-content: start;
		gap: 0;
		animation: rat-pulse 1.2s ease-in-out infinite;
	}
	.sk-row {
		display: grid;
		align-content: center;
		gap: 10px;
		padding: 0 22px 0 0;
		border-bottom: 1px solid var(--color-line);
	}
	.sk-row i {
		display: block;
		height: 8px;
		border-radius: var(--radius-full, 999px);
		background: var(--color-surface-2);
	}
	.sk-l {
		width: 42%;
	}
	.sk-b {
		width: 100%;
		height: 6px !important;
	}
	@keyframes rat-pulse {
		50% {
			opacity: 0.55;
		}
	}
	.box {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 132px;
		margin-top: 8px;
		border-radius: var(--radius-sm, 8px);
		background: var(--color-surface-2);
		text-align: center;
	}
	.box p {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.box small {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.retry {
		min-height: 40px;
		min-width: 72px;
		padding: 0 12px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-xs);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.tot {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		margin: 6px 0 4px;
	}
	.tot b {
		font-size: var(--text-xl);
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
	.tot small,
	.k {
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.vs {
		margin-left: 6px;
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--color-subtle);
	}
	.dl {
		font-variant-numeric: tabular-nums;
		font-weight: 700;
		font-size: var(--text-sm);
	}
	.dl.up {
		color: var(--color-up);
	}
	.dl.down {
		color: var(--color-down);
	}
	.dl.flat {
		color: var(--color-flat);
		font-weight: 500;
	}
	.note {
		margin: 6px 0 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.items {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
	}
	.it {
		border-bottom: 1px solid var(--color-line);
	}
	.it:last-child {
		border-bottom: 0;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 36px 52px;
		grid-template-areas:
			'nm sc dl'
			'bar bar bar';
		align-items: baseline;
		gap: 4px 8px;
		width: 100%;
		min-height: 44px;
		/* 오른쪽 22px = 펼침 화살표 자리. 상세가 없는 줄도 같게 비워 변동 칸이 줄마다 같은 자리에 선다(R1 리뷰 N-1) */
		padding: 8px 22px 8px 0;
		box-sizing: border-box;
		position: relative;
		text-align: left;
		color: inherit;
		font: inherit;
	}
	.btn-row {
		border: 0;
		background: transparent;
		cursor: pointer;
		width: 100%;
	}
	.btn-row:focus-visible,
	.retry:focus-visible,
	.rep:focus-visible,
	.lks a:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 1px;
	}
	.nm {
		grid-area: nm;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 6px;
		min-width: 0;
	}
	.lb {
		font-size: var(--text-sm);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.wt,
	.jd {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.jd {
		color: var(--color-muted);
		text-decoration: underline dotted var(--color-subtle);
		text-underline-offset: 2px;
	}
	.sc {
		grid-area: sc;
		text-align: right;
		font-weight: 700;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	.row .dl {
		grid-area: dl;
		text-align: right;
		font-size: var(--text-xs);
	}
	.bar {
		grid-area: bar;
		display: block;
		height: 6px;
		border-radius: var(--radius-full, 999px);
		background: var(--color-surface-2);
		overflow: hidden;
	}
	.bar i {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--color-accent);
		transform-origin: left center;
		animation: rat-grow 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
	}
	@keyframes rat-grow {
		from {
			transform: scaleX(0);
		}
	}
	:global(.rat .chev) {
		position: absolute;
		right: 0;
		top: 12px;
		color: var(--color-subtle);
		transition: transform 0.25s ease;
	}
	.btn-row[aria-expanded='true'] :global(.chev) {
		transform: rotate(180deg);
	}
	.pn {
		display: grid;
		grid-template-rows: 0fr;
		opacity: 0;
		transition:
			grid-template-rows 0.25s ease,
			opacity 0.2s ease;
	}
	.pn.open {
		grid-template-rows: 1fr;
		opacity: 1;
	}
	.in {
		overflow: hidden;
		min-height: 0;
	}
	.inner {
		display: grid;
		gap: 6px;
		padding: 2px 0 12px;
		font-size: var(--text-sm);
		color: var(--color-muted);
		overflow-wrap: anywhere;
	}
	.inner p {
		margin: 0;
	}
	.val {
		color: var(--color-text);
		font-weight: 600;
	}
	.lks {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.lks a,
	.rep {
		color: var(--color-accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.flow {
		margin: 10px 0 0;
		padding-left: 18px;
		font-size: var(--text-xs);
		color: var(--color-muted);
		display: grid;
		gap: 2px;
	}
	.rep {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	@media (prefers-reduced-motion: reduce) {
		.skel,
		.bar i {
			animation: none;
		}
		.pn,
		:global(.rat .chev) {
			transition: none;
		}
	}
</style>
