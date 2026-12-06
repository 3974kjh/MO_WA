<script lang="ts">
	/**
	 * PPMB-49 일지 쓰기 '참고 자료' 패널(지연 로드 청크). 종목을 고르면 GET /journal/ref 응답을 받아 그린다.
	 * - 값은 저장된 것만. 없으면 '없음'. 계산값(평균 단가 × 0.7 등)은 '계산'으로 표시하고 근거를 함께 적는다.
	 * - 가격 줄의 [넣기]를 눌렀을 때만 일지 가격 칸에 넣는다(자동으로 채우지 않음). 보유 기록은 읽기만.
	 * - 상승 빨강·하락 파랑(mw-up/mw-down). 그 밖은 회색 계열 + 강조색 하나(현재가).
	 * - 링크는 새 탭으로 연다(쓰던 일지가 사라지지 않게). 최근 일지 제목은 글자만.
	 */
	import { resolve } from '$app/paths';
	import { formatMoney } from '$lib/format/money';
	import { formatQty, formatSigned } from '$lib/format/number';
	import { upDownClass } from '$lib/format/updown';
	import { briefingDetailPath } from '$lib/routing/briefings';
	import { JOURNAL_TYPE_LABEL, type JournalType } from '$lib/routing/listQuery';
	import { JOURNAL_STATE_LABEL, dotDate } from '$lib/journal/view';
	import {
		PRINCIPLE_DIGEST_BASIS,
		levelScale,
		nearLevels,
		currentRules,
		principleRules,
		refChecklist,
		refCurrency,
		refLevels,
		type JournalRef,
		type RefLevel,
		type RefReport
	} from '$lib/journal/ref';
	import UpDownText from '$lib/components/ui/UpDownText.svelte';

	let {
		ref,
		kind,
		onpickprice,
		open = $bindable(true),
		target = '가격 칸'
	}: {
		ref: JournalRef;
		kind: JournalType;
		onpickprice: (price: number) => void;
		open?: boolean;
		/** [넣기]가 채우는 칸 이름(포트폴리오 기록 수정은 '평균 단가 칸') */
		target?: string;
	} = $props();

	let cur = $derived(refCurrency(ref));
	let levels = $derived(refLevels(ref));
	let scale = $derived(levelScale(levels));
	let checks = $derived(refChecklist(ref, levels));
	let rules = $derived(currentRules(principleRules(kind), ref.principles?.titles));
	let principlesNewer = $derived(
		!!ref.principles && ref.principles.report_date > PRINCIPLE_DIGEST_BASIS
	);
	let now = $derived(levels.find((l) => l.key === 'now') ?? null);
	let avg = $derived(levels.find((l) => l.key === 'avg') ?? null);
	let ret = $derived(now && avg ? (now.price / avg.price - 1) * 100 : null);
	let h = $derived(ref.holding);
	let failed = $derived(new Set(ref.failed));
	let picked = $state<string | null>(null);
	let allLevels = $state(false);
	let shown = $derived(allLevels ? levels : nearLevels(levels));

	const NONE = '없음';
	function money(v: number | null | undefined, c = cur): string {
		if (v == null || !Number.isFinite(v)) return NONE;
		const f = formatMoney(v, c ?? 'KRW', 'unit');
		return `${f.text}${f.unit}`;
	}
	const pct = (v: number) => `${formatSigned(v, 2)}%`;
	const x = (p: number) => (scale ? ((p - scale.min) / (scale.max - scale.min)) * 100 : 0);

	function pick(l: RefLevel) {
		onpickprice(l.price);
		picked = l.key;
		setTimeout(() => {
			if (picked === l.key) picked = null;
		}, 1600);
	}

	function reportHref(r: RefReport): string | null {
		if (r.kind === 'equity_analysis') return resolve('/(app)/analyses/[slug]', { slug: r.slug });
		const p = briefingDetailPath(r);
		return p ? resolve(p as '/') : null;
	}
	const KIND_TEXT: Record<string, string> = {
		mine: '내 기록',
		rec: '리포트',
		calc: '계산',
		now: '현재'
	};
	let stockHref = $derived(resolve('/(app)/stocks/[ticker]', { ticker: ref.instrument.ticker }));
</script>

<details class="ref mw-panel-in" bind:open data-testid="journal-ref">
	<summary class="head">
		<span class="ht">
			<span class="k">참고 자료</span>
			<b class="nm">{ref.instrument.name}</b>
			<span class="code num">{ref.instrument.ticker}</span>
		</span>
		<span class="hv">
			{#if now}<b class="num now">{money(now.price)}</b>{/if}
			{#if ret != null}<b class="num {upDownClass(ret)}">{pct(ret)}</b>{/if}
			<svg class="chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
				><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
			>
		</span>
	</summary>

	<div class="body">
		<!-- 1. 보유 -->
		<section class="sec" aria-label="보유">
			{#if failed.has('holding')}
				<p class="muted">보유 기록을 불러오지 못했어요.</p>
			{:else}
				<dl class="tiles">
					<div>
						<dt>보유 수량</dt>
						<dd class="num">
							{h?.status === 'holding' && h.qty != null ? formatQty(h.qty) + '주' : NONE}
						</dd>
					</div>
					<div>
						<dt>평균 단가</dt>
						<dd class="num">{h?.status === 'holding' ? money(h.avg_price) : NONE}</dd>
					</div>
					<div>
						<dt>손익분기</dt>
						<dd class="num">{money(h?.breakeven)}</dd>
					</div>
					<div>
						<dt>현재가</dt>
						<dd class="num">
							{#if ref.quote}<b class="emph"
									>{money(ref.quote.close, ref.quote.currency === 'USD' ? 'USD' : 'KRW')}</b
								><small>{ref.quote.as_of.slice(5, 10).replace('-', '.')} 종가</small
								>{:else if failed.has('quote')}불러오지 못했어요{:else}{NONE}{/if}
						</dd>
					</div>
					<div>
						<dt>수익률</dt>
						<dd class="num">
							{#if ret != null}<b class={upDownClass(ret)}>{pct(ret)}</b>{:else}{NONE}{/if}
						</dd>
					</div>
				</dl>
				{#if h?.status === 'planned'}<p class="muted sm">
						보유는 없고 매수 계획 기록이 있어요.
					</p>{/if}
			{/if}
		</section>

		<!-- 2. 가격 막대 -->
		<section class="sec" aria-labelledby="ref-lv">
			<h4 id="ref-lv">가격대 <span class="sub">누르면 {target}에 넣어요</span></h4>
			{#if levels.length === 0}
				<p class="muted">저장된 가격이 없어요.</p>
			{:else}
				{#if scale && levels.length > 1}
					<div class="bar" aria-hidden="true">
						<div class="track"></div>
						{#if now && avg}
							<div
								class="gain {now.price >= avg.price ? 'up' : 'down'}"
								style:left="{Math.min(x(now.price), x(avg.price))}%"
								style:width="{Math.abs(x(now.price) - x(avg.price))}%"
							></div>
						{/if}
						{#each levels as l (l.key)}
							{#if l.high != null}
								<div
									class="zone"
									style:left="{x(l.price)}%"
									style:width="{x(l.high) - x(l.price)}%"
								></div>
							{/if}
							<span class="mk {l.kind}" style:left="{x(l.price)}%"></span>
						{/each}
						{#if now}<span class="nowlab num" style:left="{x(now.price)}%">현재</span>{/if}
					</div>
				{/if}
				<ul class="lv">
					{#each shown.toReversed() as l (l.key)}
						{@const d = now && l.key !== 'now' ? (l.price / now.price - 1) * 100 : null}
						<li class:isnow={l.key === 'now'}>
							<span class="dot {l.kind}" aria-hidden="true"></span>
							<span class="ll">
								<b>{l.label}</b>
								<small>{KIND_TEXT[l.kind]} · {l.source}</small>
							</span>
							<span class="lp num">
								<b
									>{money(l.price)}{#if l.high != null}~{money(l.high)}{/if}</b
								>
								{#if d != null}<small class={upDownClass(d)}>{pct(d)}</small>{/if}
							</span>
							<button
								type="button"
								class="put"
								aria-label="{l.label} {money(l.price)}을 {target}에 넣기"
								data-testid="ref-put"
								onclick={() => pick(l)}>{picked === l.key ? '넣었어요' : '넣기'}</button
							>
						</li>
					{/each}
				</ul>
				{#if levels.length > shown.length || allLevels}
					<button
						type="button"
						class="all"
						aria-expanded={allLevels}
						onclick={() => (allLevels = !allLevels)}
						>{allLevels ? '현재가 가까운 것만 보기' : `가격 모두 보기 (${levels.length})`}</button
					>
				{/if}
			{/if}
		</section>

		<!-- 3. 체크리스트 -->
		{#if checks.length}
			<section class="sec" aria-labelledby="ref-ck">
				<h4 id="ref-ck">지금 상태</h4>
				<ul class="ck">
					{#each checks as c (c.key)}
						<li>
							<span class="ct">{c.text}</span>
							{#if c.pct != null}<b class="num {upDownClass(c.pct)}">{pct(c.pct)}</b>{/if}
							{#if c.basis}<small>{c.basis}</small>{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<!-- 4. 매수 계획(회차) -->
		<section class="sec" aria-labelledby="ref-pl">
			<h4 id="ref-pl">분할 계획</h4>
			{#if !ref.plan?.steps.length && !ref.buyPlan?.tranches.length && !ref.body?.tranche.length}
				<p class="muted">
					{failed.has('plan') || failed.has('buyPlan')
						? '계획을 불러오지 못했어요.'
						: '저장된 회차 계획이 없어요.'}
				</p>
			{/if}
			{#if ref.plan?.steps.length}
				<p class="src">종목 리포트 · {dotDate(ref.plan.as_of.slice(0, 10))}</p>
				<ol class="tr">
					{#each ref.plan.steps as s, i (i)}
						<li class:filled={s.filled}>
							<span class="tn">{s.label}</span>
							<b class="num">{s.ratio_pct}%</b>
							<span class="tf">{s.filled ? '채움' : '대기'}</span>
							{#if s.condition}<small class="tc"><UpDownText text={s.condition} /></small>{/if}
						</li>
					{/each}
				</ol>
			{/if}
			{#if ref.buyPlan}
				{@const bp = ref.buyPlan}
				{@const bh = reportHref(bp.report)}
				<p class="src">
					계획서 ·
					{#if bh}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- reportHref()가 resolve한 경로 --><a
							href={bh}
							target="_blank"
							rel="noopener">{bp.report.title}</a
						>{:else}{bp.report.title}{/if}
					· {dotDate(bp.report.report_date)}
				</p>
				<dl class="kv">
					<div>
						<dt>기간</dt>
						<dd>{bp.term === 'long' ? '장기' : bp.term === 'short' ? '단기' : NONE}</dd>
					</div>
					<div>
						<dt>목표 수익률</dt>
						<dd class="num">
							{#if bp.target_return_pct != null}<b class="mw-up">+{bp.target_return_pct}%</b
								>{:else}{NONE}{/if}
						</dd>
					</div>
					<div>
						<dt>손절선</dt>
						<dd class="num">
							{#if bp.stop_price != null}{money(bp.stop_price)}{/if}
							{#if bp.stop_pct != null}<b class="mw-down">{pct(bp.stop_pct)}</b>{/if}
							{#if bp.stop_price == null && bp.stop_pct == null}{NONE}{/if}
						</dd>
					</div>
				</dl>
				{#if bp.tranches.length}
					<ol class="tr">
						{#each bp.tranches as t, i (i)}
							<li>
								<span class="tn">{i + 1}회차</span>
								<b class="num">{t.weight_pct}%</b>
								<span class="tf num"
									>{t.scheduled_date ? dotDate(t.scheduled_date) : '날짜 없음'}</span
								>
								{#if t.condition}<small class="tc"><UpDownText text={t.condition} /></small>{/if}
							</li>
						{/each}
					</ol>
				{/if}
			{/if}
			{#if ref.body?.tranche.length}
				{@const b = ref.body}
				{@const rh = reportHref(b.report)}
				<p class="src">
					{b.trancheTitle ?? '리포트 회차'} ·
					{#if rh}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- reportHref()가 resolve한 경로 --><a
							href={rh}
							target="_blank"
							rel="noopener">{b.report.title}</a
						>{:else}{b.report.title}{/if} · {dotDate(b.report.report_date)}
				</p>
				<ol class="tr">
					{#each b.tranche as t, i (i)}
						<li>
							<span class="tn">{t.label}</span>
							<b class="num">{t.weight_pct}%</b>
							{#if t.condition}<small class="tc"><UpDownText text={t.condition} /></small>{/if}
						</li>
					{/each}
				</ol>
			{/if}
		</section>

		<!-- 5. 원칙 -->
		<section class="sec" aria-labelledby="ref-pr">
			<h4 id="ref-pr">
				{JOURNAL_TYPE_LABEL[kind]}할 때 원칙
				<span class="sub"
					>요약 · {dotDate(PRINCIPLE_DIGEST_BASIS)} 판{#if ref.principles && Object.keys(ref.principles.titles).length}
						· 절 이름은 현행 {dotDate(ref.principles.report_date)} 판{/if}</span
				>
			</h4>
			<ul class="rules">
				{#each rules as r (r.text)}
					<li>
						<a
							class="sec-n num"
							href="{resolve('/principles')}#sec-{r.sec}"
							target="_blank"
							rel="noopener">{r.sec}절</a
						><span
							>{#if r.title}<b class="rt">{r.title}</b>{:else if r.missing}<small class="rt miss"
									>현행 원칙에서 이 번호 절을 찾지 못했어요</small
								>{/if}{r.text}</span
						>
					</li>
				{/each}
			</ul>
			{#if principlesNewer && ref.principles}
				<p class="src" data-testid="ref-principles-newer">
					원칙이 {dotDate(ref.principles.report_date)}에 다시 정리됐어요. 요약 문구는 이전 판
					기준이라 원문도 확인해 주세요.
				</p>
			{/if}
			{#if ref.principles?.notes.length}
				<p class="src">원칙에 적힌 이 종목 · {dotDate(ref.principles.report_date)} 판</p>
				<ul class="notes">
					{#each ref.principles.notes as n (n)}<li><UpDownText text={n} /></li>{/each}
				</ul>
			{/if}
		</section>

		<!-- 6. 최근 일지 -->
		<section class="sec" aria-labelledby="ref-jr">
			<h4 id="ref-jr">
				이 종목 최근 일지 {#if ref.journal.total > 0}<span class="num sub"
						>전체 {ref.journal.total}건</span
					>{/if}
			</h4>
			{#if ref.journal.items.length === 0}
				<p class="muted">{failed.has('journal') ? '불러오지 못했어요.' : '아직 없어요.'}</p>
			{:else}
				<ul class="jr">
					{#each ref.journal.items as j (j.id)}
						<li>
							<span class="jd num">{dotDate(j.entry_date)}</span>
							<span class="jk">{JOURNAL_TYPE_LABEL[j.kind as JournalType] ?? j.kind}</span>
							<span class="jt">{j.title}</span>
							<span class="js"
								>{JOURNAL_STATE_LABEL[j.state as keyof typeof JOURNAL_STATE_LABEL] ?? ''}</span
							>
						</li>
					{/each}
				</ul>
			{/if}
			<a class="more" href={stockHref} target="_blank" rel="noopener">종목 상세 보기 (새 탭)</a>
		</section>
	</div>
</details>

<style>
	.ref {
		border: 1px solid var(--color-card-line, var(--color-line));
		border-radius: var(--radius-lg, 16px);
		background: var(--color-surface-2);
		overflow: hidden;
	}
	.head {
		list-style: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 12px 14px;
		cursor: pointer;
		min-height: 48px;
	}
	.head::-webkit-details-marker {
		display: none;
	}
	.ht,
	.hv {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		min-width: 0;
	}
	.ht {
		flex-wrap: wrap;
	}
	.k {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-label);
	}
	.nm {
		font-weight: 700;
		color: var(--color-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.code {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.hv {
		flex-shrink: 0;
		align-items: center;
	}
	.now,
	.emph {
		color: var(--color-emph);
	}
	.chev {
		color: var(--color-muted);
		transition: transform var(--mw-dur-2) var(--mw-ease-std);
	}
	.ref[open] .chev {
		transform: rotate(180deg);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 0 14px 14px;
	}
	.sec {
		padding-top: 12px;
		border-top: 1px solid var(--color-line);
	}
	.sec:first-child {
		border-top: 0;
		padding-top: 0;
	}
	h4 {
		margin: 0 0 8px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
	}
	.sub {
		margin-left: 4px;
		font-size: var(--text-xs);
		font-weight: 400;
		color: var(--color-subtle);
	}
	.muted {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.sm {
		margin-top: 6px;
		font-size: var(--text-xs);
	}
	.src {
		margin: 8px 0 4px;
		font-size: var(--text-xs);
		color: var(--color-info);
	}
	.src a,
	.more,
	.jt {
		color: var(--color-accent);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 8px;
		margin: 0;
	}
	.tiles > div {
		background: var(--color-surface);
		border-radius: var(--radius-md, 12px);
		padding: 8px 10px;
		min-width: 0;
	}
	.tiles dt,
	.kv dt {
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.tiles dd,
	.kv dd {
		margin: 2px 0 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-text);
		display: flex;
		flex-direction: column;
	}
	.tiles small {
		font-size: var(--text-xs);
		font-weight: 400;
		color: var(--color-subtle);
	}
	/* 가격 막대 */
	.bar {
		position: relative;
		height: 34px;
		margin: 4px 8px 10px;
	}
	.track {
		position: absolute;
		left: 0;
		right: 0;
		top: 20px;
		height: 4px;
		border-radius: 2px;
		background: var(--color-line);
	}
	.gain {
		position: absolute;
		top: 20px;
		height: 4px;
		border-radius: 2px;
		opacity: 0.55;
	}
	.gain.up {
		background: var(--color-up);
	}
	.gain.down {
		background: var(--color-down);
	}
	.zone {
		position: absolute;
		top: 17px;
		height: 10px;
		border-radius: 3px;
		background: var(--color-line-strong);
		opacity: 0.3;
	}
	.mk {
		position: absolute;
		top: 16px;
		width: 12px;
		height: 12px;
		margin-left: -6px;
		border-radius: 50%;
		background: var(--color-surface);
		border: 2px solid var(--color-line-strong);
	}
	.mk.mine {
		background: var(--color-line-strong);
	}
	.mk.calc {
		border-radius: 2px;
		width: 3px;
		margin-left: -1.5px;
		border: 0;
		background: var(--color-muted);
	}
	.mk.now {
		background: var(--color-accent);
		border-color: var(--color-accent);
		width: 14px;
		height: 14px;
		margin-left: -7px;
		top: 15px;
	}
	.nowlab {
		position: absolute;
		top: 0;
		transform: translateX(-50%);
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-accent);
	}
	.lv,
	.ck,
	.rt {
		display: block;
		font-weight: 700;
		color: var(--color-emph, var(--color-text));
	}
	.rt.miss {
		font-weight: 500;
		color: var(--color-muted);
	}
	.rules,
	.notes,
	.jr,
	.tr {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.lv li {
		display: grid;
		grid-template-columns: 12px minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 8px;
		padding: 6px 0;
	}
	.lv li.isnow .ll b {
		color: var(--color-accent);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		border: 2px solid var(--color-line-strong);
	}
	.dot.mine {
		background: var(--color-line-strong);
	}
	.dot.calc {
		border-radius: 2px;
		width: 3px;
		margin-left: 3px;
		border: 0;
		background: var(--color-muted);
	}
	.dot.now {
		background: var(--color-accent);
		border-color: var(--color-accent);
	}
	.ll,
	.lp {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.lp {
		align-items: flex-end;
	}
	.ll b {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ll small,
	.lp small,
	.ck small {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.lp b {
		font-size: var(--text-sm);
	}
	.lp small {
		font-weight: 700;
	}
	.lp small.mw-up {
		color: var(--color-up);
	}
	.lp small.mw-down {
		color: var(--color-down);
	}
	.put {
		min-height: 32px;
		min-width: 52px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.put:hover {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}
	.ck li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 8px;
		padding: 4px 0;
		font-size: var(--text-sm);
	}
	.ck li::before {
		content: '';
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--color-line-strong);
		transform: translateY(-2px);
	}
	.ck small {
		flex-basis: 100%;
		padding-left: 14px;
	}
	.tr li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		gap: 2px 10px;
		align-items: baseline;
		padding: 6px 10px;
		border-radius: var(--radius-sm, 8px);
		background: var(--color-surface);
		font-size: var(--text-sm);
	}
	.tr li.filled .tn {
		color: var(--color-muted);
	}
	.tf {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.tc {
		grid-column: 1 / -1;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.kv {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
		margin: 0 0 8px;
	}
	.rules li {
		display: grid;
		grid-template-columns: 36px minmax(0, 1fr);
		gap: 6px;
		padding: 4px 0;
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.sec-n {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-label);
		text-decoration: none;
		padding-top: 2px;
	}
	.notes li {
		font-size: var(--text-sm);
		padding: 4px 10px;
		border-radius: var(--radius-sm, 8px);
		background: var(--color-surface);
	}
	.jr li {
		display: grid;
		grid-template-columns: auto auto minmax(0, 1fr) auto;
		gap: 8px;
		align-items: baseline;
		padding: 5px 0;
		font-size: var(--text-sm);
	}
	.jd,
	.js {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.jk {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-label);
	}
	.jt {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.all {
		margin-top: 4px;
		min-height: 36px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.more {
		display: inline-block;
		margin-top: 8px;
		font-size: var(--text-sm);
	}
</style>
