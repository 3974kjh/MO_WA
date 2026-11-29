<script lang="ts">
	/**
	 * FE-12 ④ 관심 단지(시안 realestate.html '관심 단지', 사용자 제보 2026-11-29: 카드 안쪽 여백 없음).
	 * - 카드: 안쪽 20(390 16)·카드 토큰 radius·그림자, 격자 간격 16, 1280 3열 · 640~1279 2열 · 그 아래 1열, 같은 줄 높이 맞춤.
	 * - 위계: 단지명(17 semibold, 2줄 말줄임 + title 전체) + 등급 배지(오른쪽 위) → 메타 한 줄(지역·세대·준공·면적) →
	 *   도로명 한 줄 말줄임 → 점수 | 실거래 중앙값 2열(라벨 13) → 기준일 → 구분선 + [지도에서 위치 보기][네이버 지도 ↗] 같은 폭 44.
	 * - 카드 전체 탭 = 점수 근거 시트. 단지명 버튼을 카드 전체로 늘린 층(::after)으로 열고(버튼 안에 다른 컨트롤을 넣지 않음),
	 *   금액·액션은 그 층 위에 두어 각자 동작한다(금액 탭 = 정확한 값, 기존 동작 그대로).
	 * - 지도 핀 카드의 '점수 근거 보기'(?tab=watch&c=)로 들어오면 그 단지 시트를 바로 연다.
	 * 시안의 최저 호가·180일 거래·세부 점수 항목은 이 화면이 읽는 자료에 없어 후속(FE-12d)으로 둔다.
	 */
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Money from '$lib/components/ui/Money.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { TIER_LABEL, isAllowedMapLink, isLocated, type ComplexItem } from '$lib/maps/points';
	import { untrack } from 'svelte';
	import ComplexInfo from './ComplexInfo.svelte';
	import TierGlyph from './TierGlyph.svelte';

	let {
		items,
		openId = null,
		mapHref
	}: { items: ComplexItem[]; openId?: string | null; mapHref: (id: string) => string } = $props();

	const nf = new Intl.NumberFormat('ko-KR');
	let groups = $derived(
		(['top', 'target', 'cand'] as const)
			.map((t) => ({ t, rows: items.filter((i) => i.tier === t) }))
			.filter((g) => g.rows.length)
	);

	const metaOf = (it: ComplexItem) =>
		[
			it.region,
			it.households != null ? `${nf.format(it.households)}세대` : null,
			it.builtYear != null ? `${it.builtYear}년 준공` : null,
			it.mainType
		]
			.filter(Boolean)
			.join(' · ');
	const scoreText = (s: number) => nf.format(Math.round(s * 10) / 10);

	/** 점수 근거 시트에 연 단지 */
	let sheetId = $state<string | null>(untrack(() => openId));
	let sheetItem = $derived(sheetId ? (items.find((i) => i.id === sheetId) ?? null) : null);
</script>

{#if groups.length === 0}
	<Card>
		<EmptyState
			icon="🗂"
			title="관심 단지가 아직 없어요"
			desc="관심 단지가 정해지면 점수와 실거래 중앙값이 카드로 보여요."
		/>
	</Card>
{:else}
	{#each groups as g (g.t)}
		<section class="grp" aria-labelledby="w-{g.t}">
			<h2 id="w-{g.t}">{TIER_LABEL[g.t]} <span class="n">{g.rows.length}곳</span></h2>
			<ul class="re-cards" data-testid="watch-cards">
				{#each g.rows as it (it.id)}
					{@const meta = metaOf(it)}
					<li id="w-{it.id}" class:open={openId === it.id}>
						<article class="wc card" data-testid="watch-card">
							<div class="top">
								<h3 class="name" title={it.name}>
									<button
										type="button"
										class="opener"
										aria-haspopup="dialog"
										onclick={() => (sheetId = it.id)}
										><span class="clamp">{it.name}</span><span class="sr-only">
											점수 근거 보기</span
										></button
									>
								</h3>
								<span class="gb"
									><TierGlyph tier={it.tier} size={16} /><span>{TIER_LABEL[it.tier]}</span></span
								>
							</div>
							{#if meta}<p class="meta">{meta}</p>{/if}
							{#if it.address}<p class="meta addr" title={it.address}>{it.address}</p>{/if}
							<dl class="vals">
								<div>
									<dt>점수</dt>
									<dd class="num">
										{#if it.score != null}{scoreText(it.score)}<small>/100</small>{:else}<span
												class="none">점수 없음</span
											>{/if}
									</dd>
								</div>
								<div>
									<dt>실거래 중앙값</dt>
									<dd class="num above">
										{#if it.medPrice != null}<Money
												value={it.medPrice * 1e4}
												label="{it.name} 실거래 중앙값"
											/>{:else}<span class="none">자료 없음</span>{/if}
									</dd>
								</div>
							</dl>
							{#if it.priceAsOf}<p class="asof">{it.priceAsOf} 기준</p>{/if}
							<div class="acts above">
								{#if isLocated(it)}
									<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 주소는 page의 href()가 resolve('/(app)/realestate')에 ?tab을 붙여 만든 것 -->
									<a class="map btn preset-tonal-primary" href={mapHref(it.id)}
										>지도에서 위치 보기</a
									>
								{/if}
								{#if isAllowedMapLink(it.naverUrl)}
									<a
										class="ext btn text-muted hover:preset-tonal"
										href={it.naverUrl}
										target="_blank"
										rel="noopener noreferrer external"
										>네이버 지도<ExternalLink size={15} aria-hidden="true" /><span class="sr-only"
											>({it.name}, 새 창)</span
										></a
									>
								{/if}
							</div>
						</article>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
{/if}

{#if sheetItem}
	<Sheet open onclose={() => (sheetId = null)} title={sheetItem.name} variant="bottom">
		<div data-testid="score-sheet">
			<ComplexInfo item={sheetItem} />
			<p class="why">
				점수는 단지 평가 총점(100점 만점)이고, 등급은 관심 여부와 봇 별점으로 정해요. 항목별 세부
				점수는 자료가 들어오면 여기에 보여요.
			</p>
		</div>
		{#snippet footer()}
			{#if isLocated(sheetItem!)}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- page의 href()가 만든 주소 -->
				<a class="map btn preset-tonal-primary" href={mapHref(sheetItem!.id)}>지도에서 위치 보기</a>
			{/if}
			<button type="button" class="btn preset-outlined-surface-500" onclick={() => (sheetId = null)}
				>닫기</button
			>
		{/snippet}
	</Sheet>
{/if}

<style>
	.grp {
		margin-top: 32px;
	}
	.grp:first-child {
		margin-top: 16px;
	}
	h2 {
		font-size: var(--text-lg);
		font-weight: 700;
		margin: 0 0 12px;
	}
	.n {
		font-size: var(--text-sm);
		color: var(--color-subtle);
		font-weight: 500;
	}
	.re-cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
		align-items: stretch;
	}
	@media (min-width: 1280px) {
		.re-cards {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (max-width: 639px) {
		.re-cards {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.re-cards > li {
		min-width: 0;
		display: flex;
	}
	/* 면·테두리(card-line)·그림자는 전역 .card(Skeleton + overrides). 여기서는 안쪽 여백·반경·세로 배치 */
	.wc {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		padding: 20px;
		border-radius: var(--radius-md);
		transition: box-shadow 0.15s;
	}
	@media (max-width: 639px) {
		.wc {
			padding: 16px;
		}
	}
	.wc:hover {
		box-shadow:
			var(--shadow-card),
			0 0 0 1px var(--color-line-strong);
	}
	.wc:has(.opener:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.open .wc {
		outline: 2px solid var(--color-accent);
	}
	.top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.name {
		margin: 0;
		min-width: 0;
		font-size: 17px;
		line-height: 1.4;
		font-weight: 600;
	}
	/* 단지명 버튼 = 카드 전체 탭 영역(::after). 버튼 안에는 글자만 */
	.opener {
		all: unset;
		cursor: pointer;
		color: var(--color-text);
	}
	.opener::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: 0;
		border-radius: inherit;
	}
	.opener:focus-visible {
		outline: none;
	}
	.clamp {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.gb {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding: 0 8px 0 4px;
		border-radius: var(--radius-xs);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-xs);
		font-weight: 700;
		white-space: nowrap;
	}
	.meta {
		margin: 4px 0 0;
		font-size: 13px;
		line-height: 1.25rem;
		color: var(--color-muted);
	}
	.addr {
		margin-top: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.vals {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
		margin: 16px 0 0;
	}
	.vals dt {
		font-size: 13px;
		color: var(--color-muted);
		line-height: 1.25rem;
	}
	.vals dd {
		margin: 2px 0 0;
		font-size: var(--text-xl);
		line-height: 1.75rem;
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.vals small {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-subtle);
		margin-left: 2px;
	}
	.none {
		font-size: var(--text-sm);
		color: var(--color-subtle);
		font-weight: 500;
	}
	/* 금액: 점선 밑줄 대신 탭 → 정확한 값(Money 기존 동작). 카드 탭 층 위 */
	.vals :global(.tip) {
		text-decoration: none;
		cursor: pointer;
	}
	.above {
		position: relative;
		z-index: 1;
	}
	.asof {
		margin: 8px 0 0;
		font-size: 13px;
		color: var(--color-muted);
	}
	.acts {
		margin-top: auto;
		padding-top: 16px;
		display: grid;
		/* 글자 길이와 무관하게 두 버튼 폭을 같게 */
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 8px;
	}
	.acts::before {
		content: '';
		grid-column: 1 / -1;
		height: 1px;
		margin: 0 0 8px;
		background: var(--color-line);
	}
	/* 디자인 시스템 §7-0: [지도에서 위치 보기] = 보조 채움 preset-tonal-primary(accent-soft 면),
	   [네이버 지도] = 텍스트(ghost) 버튼(배경 없음, muted, hover 톤). 둘 다 칸 전체 폭·44·가운데 */
	.acts .btn {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		min-height: 44px;
		padding-inline: 6px;
		gap: 4px;
		justify-content: center;
		/* 아주 좁으면 넘치지 않고 두 줄로 */
		text-align: center;
		line-height: 1.2;
	}
	/* Skeleton preset-tonal-primary 기본 면(primary-50)은 흰 카드에서 거의 안 보여 시안 .btn.tonal 값으로 맞춤 */
	/* 카드 액션과 점수 근거 시트 꼬리의 [지도에서 위치 보기]가 같은 면을 쓴다(.acts 밖에서도) */
	.map {
		background: var(--color-accent-soft);
		color: var(--color-accent);
	}
	.map:hover {
		background: color-mix(in srgb, var(--color-accent-soft) 70%, var(--color-accent) 12%);
	}
	.acts .btn:only-of-type {
		grid-column: 1 / -1;
	}
	.why {
		margin: 12px 0 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		line-height: 1.5;
	}
</style>
