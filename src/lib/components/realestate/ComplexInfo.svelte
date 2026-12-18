<script lang="ts" module>
	import { lazyImport } from '$lib/lazyImport';
	/** B3-7 시세 추이는 단지를 열었을 때만 청크·자료를 불러온다(첫 화면 번들에 넣지 않는다). */
	const historyChunk = lazyImport(() => import('./ComplexHistory.svelte'));
	/** B10 지도 카드의 작은 시세 선도 같은 방식(카드를 열었을 때만 청크·자료) */
	const sparkChunk = lazyImport(() => import('./ComplexSpark.svelte'));
	/** re-rationale: 점수 근거 블록도 시트를 열었을 때만 청크·자료를 불러온다 */
	const rationaleChunk = lazyImport(() => import('./ComplexRationale.svelte'));
</script>

<script lang="ts">
	/**
	 * 고른 단지 정보 본문(시안 v1.7.8 .rm-iw 안쪽): 등급 배지, 지역·세대·준공, 총점, 실거래 중앙값, 위치 링크.
	 * 지도 위 카드(PC·태블릿)와 시트(모바일·지도 없음)가 같은 본문을 쓴다. DB 문자열은 텍스트로만 넣는다.
	 * B3: history=true('all')면 단지별 시세 추이(지연 청크 ComplexHistory)가 붙는다 — 관심 단지 점수 시트만 켠다. 지도 카드·도킹 시트는
	 * 높이 계산(핀 위치·본문 최소 높이)이 내용 높이에 묶여 있어 아직 붙이지 않았다. 시안의 '180일 거래'는 자료가 없어 넣지 않았다.
	 */
	import Money from '$lib/components/ui/Money.svelte';
	import { RATIONALE_SLOT_H } from '$lib/realestate/rationaleLayout';
	import LazyBlock from '$lib/components/stocks/profile/LazyBlock.svelte';
	import { TIER_LABEL, type ComplexItem } from '$lib/maps/points';
	import NaverLink from './NaverLink.svelte';
	import TierGlyph from './TierGlyph.svelte';

	/**
	 * link=false: 지도 카드가 '네이버 지도에서 보기'를 고정 하단에 따로 둘 때(F3-2).
	 * part(지도 하단 도킹 시트, 디자이너 F3-4): 'score' = 제목 행 오른쪽 점수, 'sub' = 둘째 줄 등급 칩 + 실거래 중앙값,
	 *   'body' = 스크롤 본문(세대·준공 줄·주소·기준일). 기본 'all'은 지금 모양 그대로.
	 */
	let {
		item,
		link = true,
		part = 'all',
		history = false,
		rationale = false,
		spark = false,
		sparkCompact = false,
		jeonse = false
	}: {
		item: ComplexItem;
		link?: boolean;
		part?: 'all' | 'score' | 'sub' | 'body';
		/** B3-7: 단지별 시세 추이(지연 청크 + 열었을 때 조회). 관심 단지 점수 시트에서만 켠다 */
		history?: boolean;
		/** re-rationale: 점수 근거 블록(지연 청크 + 열었을 때 조회) — 관심 단지 점수 시트·모바일 지도 시트만 켠다 */
		rationale?: boolean;
		/** B10: 지도 카드용 작은 시세 선(고정 높이 칸, 지연 청크). 지도 카드만 켠다 */
		spark?: boolean;
		/** B10 L-2: 도킹 시트처럼 낮은 본문에서는 시세 선을 한 줄(28px 칸)로 접는다 */
		sparkCompact?: boolean;
		/** re-deal-type P1: 전세 보기면 금액 라벨을 '실거래 중앙값' 대신 '전세가'로 */
		jeonse?: boolean;
	} = $props();
	let priceLabel = $derived(jeonse ? '전세가' : '실거래 중앙값');
	const nf = new Intl.NumberFormat('ko-KR');
	let meta = $derived(
		[
			item.region,
			item.households != null ? `${nf.format(item.households)}세대` : null,
			item.builtYear != null ? `${item.builtYear}년 준공` : null,
			item.mainType
		]
			.filter(Boolean)
			.join(' · ')
	);
</script>

{#snippet chip()}
	<div class="gb"><TierGlyph tier={item.tier} size={18} /><span>{TIER_LABEL[item.tier]}</span></div>
{/snippet}
{#snippet price()}
	{#if item.medPrice != null}<Money value={item.medPrice * 1e4} label={priceLabel} />{:else}<span
			class="none">자료 없음</span
		>{/if}
{/snippet}
{#snippet details()}
	{#if meta}<p class="meta">{meta}</p>{/if}
	{#if item.address}<p class="meta">{item.address}</p>{/if}
{/snippet}
{#snippet asof()}
	{#if item.priceAsOf}<p class="asof">{item.priceAsOf} 기준</p>{/if}
{/snippet}

{#snippet sparkBlock()}
	<div class="skw" data-testid="spark-slot">
		<LazyBlock
			load={() => sparkChunk.load()}
			height={sparkCompact ? 28 : 88}
			props={{ id: item.id, compact: sparkCompact, jeonse }}
		/>
	</div>
{/snippet}

{#snippet rationaleBlock()}
	<LazyBlock load={() => rationaleChunk.load()} height={RATIONALE_SLOT_H} props={{ id: item.id }} />
{/snippet}

{#snippet historyBlock()}
	<LazyBlock load={() => historyChunk.load()} height={168} props={{ id: item.id, jeonse }} />
{/snippet}

{#if part === 'score'}
	<span class="hsc" data-testid="dock-score"
		>{#if item.score != null}<b>{nf.format(Math.round(item.score * 10) / 10)}</b><small>/100</small
			>{:else}<small>점수 없음</small>{/if}</span
	>
{:else if part === 'sub'}
	<div class="sub">
		{@render chip()}
		<span class="sp"
			><span class="k">{priceLabel}</span> <span class="v">{@render price()}</span></span
		>
	</div>
{:else if part === 'body'}
	{@render details()}
	{@render asof()}
	{#if spark}{@render sparkBlock()}{/if}
{:else}
	{@render chip()}
	{@render details()}
	<div class="sc">
		{#if item.score != null}
			<span class="big">{nf.format(Math.round(item.score * 10) / 10)}<small>/100</small></span>
		{:else}
			<span class="big"><small>점수 없음</small></span>
			<span class="chg"
				>{item.tier === 'ref' ? '참고 단지는 점수를 매기지 않아요' : '아직 점수가 없어요'}</span
			>
		{/if}
	</div>
	<dl class="kv">
		<dt>{priceLabel}</dt>
		<dd>{@render price()}</dd>
	</dl>
	{@render asof()}
	{#if spark}{@render sparkBlock()}{/if}
	{#if rationale}<div class="hw" data-testid="rationale-slot">{@render rationaleBlock()}</div>{/if}
	{#if history}<div class="hw" data-testid="history-slot">{@render historyBlock()}</div>{/if}
	{#if link}<div class="lk"><NaverLink {item} /></div>{/if}
{/if}

<style>
	.gb {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 24px;
		padding: 0 8px 0 4px;
		border-radius: var(--radius-xs);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 700;
	}
	.meta {
		margin: 2px 0 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		line-height: 1.25rem;
	}
	.sc {
		display: flex;
		align-items: flex-end;
		gap: 14px;
		margin: 10px 0 2px;
	}
	.big {
		font-size: var(--text-2xl);
		line-height: 2rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
	}
	.big small {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-subtle);
		margin-left: 2px;
	}
	.chg {
		font-size: var(--text-sm);
		color: var(--color-muted);
		padding-bottom: 3px;
	}
	.kv {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 6px 14px;
		margin: 10px 0 0;
		font-size: var(--text-sm);
	}
	.kv dt {
		color: var(--color-subtle);
	}
	.kv dd {
		margin: 0;
		text-align: right;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.none {
		color: var(--color-subtle);
		font-weight: 500;
	}
	.asof {
		margin: 8px 0 0;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	/* 시세 칸 위 간격은 자리(LazyBlock)와 다 그린 칸이 같도록 바깥 칸에 둔다(B14 리뷰 L-2: 조각이 붙을 때 아래가 10px 밀리던 것) */
	.skw {
		margin-top: 10px;
	}
	.hw {
		margin-top: 14px;
	}
	.lk {
		margin-top: 6px;
	}
	/* 도킹 시트 제목 행 점수(F3-4): 24px bold + /100 13px 보조색. 글자 토큰 --text-score-sm(디자이너 이름 --mw-text-score-sm,
	   handoff §25 보충 3 (1))은 tokens.css 패치로 PM이 넣는다 — 그 전에는 같은 값(1.5rem/2rem) 대체값으로 보인다 */
	.hsc {
		flex: none;
		display: inline-flex;
		align-items: baseline;
		gap: 2px;
		font-variant-numeric: tabular-nums;
	}
	.hsc b {
		font-size: var(--text-score-sm, 1.5rem);
		line-height: var(--text-score-sm--line-height, 2rem);
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	.hsc small {
		font-size: var(--text-sm);
		color: var(--color-subtle);
		font-weight: 600;
	}
	.sub {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin: 2px 0 4px;
		font-size: var(--text-sm);
	}
	.sp {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}
	.sp .k {
		color: var(--color-subtle);
	}
	.sp .v {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
</style>
