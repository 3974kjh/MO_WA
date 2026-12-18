<script lang="ts">
	/**
	 * FE-12 ④ 관심 단지(시안 realestate.html '관심 단지', 사용자 제보 2026-11-29: 카드 안쪽 여백 없음).
	 * - 카드: 안쪽 20(390 16)·카드 토큰 radius·그림자, 격자 간격 16, 1280 3열 · 640~1279 2열 · 그 아래 1열, 같은 줄 높이 맞춤.
	 * - 위계: 단지명(17 semibold, 2줄 말줄임 + title 전체) + 등급 배지(오른쪽 위) → 메타 한 줄(지역·세대·준공·면적) →
	 *   도로명 한 줄 말줄임 → 점수 | 실거래 중앙값 2열(라벨 13) → 기준일 → 구분선 + [지도에서 위치 보기][네이버 지도 ↗] 같은 폭 44.
	 * - 카드 전체 탭 = 점수 근거 시트. 단지명 버튼을 카드 전체로 늘린 층(::after)으로 열고(버튼 안에 다른 컨트롤을 넣지 않음),
	 *   금액·액션은 그 층 위에 두어 각자 동작한다(금액 탭 = 정확한 값, 기존 동작 그대로).
	 * - 옛 주소 `?tab=watch&c=`로 들어오면 그 단지 시트를 바로 연다.
	 * - v1.7.9(handoff §25-A) 지도 → 카드: `?sel=<id>`면 그 카드가 지속 선택(2px accent 윤곽·옅은 틴트·'지도에서 선택' 칩,
	 *   aria-current). `&go=1`(지도의 [점수 근거 보기]로 막 넘어옴)이면 카드를 화면 가운데로 스크롤하고(reduced-motion이면 즉시)
	 *   제목에 포커스(preventScroll), 스크롤이 끝나면 틴트 18%→6% 1.2s 한 번, aria-live로 안내한다.
	 *   해제: 같은 카드 다시 탭 · Esc. 선택 색·하이라이트 값은 아래 style의 `--sel-*` 한 곳에서 고친다.
	 * 시안의 최저 호가·180일 거래·세부 점수 항목은 이 화면이 읽는 자료에 없어 후속(FE-12d)으로 둔다.
	 */
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Money from '$lib/components/ui/Money.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { asOfLabel } from '$lib/realestate/stale';
	import { TIER_LABEL, isAllowedMapLink, isLocated, type ComplexItem } from '$lib/maps/points';
	import { afterNavigate } from '$app/navigation';
	import { onMount, tick, untrack } from 'svelte';
	import {
		canAgeLabel,
		deriveCanIds,
		readCanState,
		type CanState
	} from '$lib/realestate/budgetFlag';
	import ComplexInfo from './ComplexInfo.svelte';
	import WeeklyCard from './WeeklyCard.svelte';
	import type { WeeklyModel } from '$lib/realestate/weekly';
	import TierGlyph from './TierGlyph.svelte';

	let {
		items,
		syncAsOf = null,
		openId = null,
		weekly = null,
		subsHref = '',
		selId = null,
		arrive = false,
		onsel,
		mapHref,
		onsheetclose,
		jeonse = false
	}: {
		/** re-deal-type: 전세 보기 — 금액 라벨 '전세가', 예산 '지금 가능' 표시 안 함 */
		jeonse?: boolean;
		items: ComplexItem[];
		/** t520u: 봇이 그날 전체 목록을 올린 가장 최근 날(없으면 null) */
		syncAsOf?: string | null;
		openId?: string | null;
		/** B3: 이번 주 변화 카드 자료(없으면 카드 없음) */
		weekly?: WeeklyModel | null;
		/** 청약 탭 주소(카드의 청약 줄) */
		subsHref?: string;
		/** 지속 선택(주소 ?sel=) */
		selId?: string | null;
		/** 다른 탭 버튼에서 막 넘어옴(?go=1): 스크롤·하이라이트 1회 */
		arrive?: boolean;
		/** 선택이 바뀜(주소 동기화, go 지움) */
		onsel?: (id: string | null) => void;
		mapHref: (id: string) => string;
		/** 점수 시트를 닫음(옛 ?c= 주소 정리) */
		onsheetclose?: () => void;
	} = $props();

	let priceLabel = $derived(jeonse ? '전세가' : '실거래 중앙값');

	// B6: 예산 탭이 이 기기에 남긴 '지금 가능' 정보(7일 안). 하이드레이션 뒤에 읽어 서버 화면과 어긋나지 않게 한다.
	// B10: 예산 탭이 남긴 '입력'(자기자금·대출 조건·부대비용률·가격 기준)으로 카드의 지금 가격에 대해 가능 여부를 여기서 직접 다시 가른다
	//   (가격이 바뀌어도 예산 탭을 열 필요 없음 — 단지 수만큼의 덧셈·곱셈뿐이라 렌더에서 바로 계산해도 가볍다). 입력이 없으면(옛 저장값) id 목록 그대로.
	// 가계·입력이 바뀐 것은 예산 탭을 열어야 반영되므로 계산한 날을 함께 적는다('n일 전 예산 입력 기준').
	let can = $state<CanState | null>(null);
	onMount(() => {
		can = readCanState(localStorage);
	});
	const canIds = $derived<Set<string>>(
		can ? (can.inputs ? deriveCanIds(items, can.inputs) : can.ids) : new Set()
	);
	const canAge = $derived(can ? canAgeLabel(can.at, Date.now(), !!can.inputs) : '');

	const nf = new Intl.NumberFormat('ko-KR');
	/* t520u: 없어진 매물은 등급과 상관없이 맨 아래 한 묶음(items가 이미 그 순서) */
	let groups = $derived(
		[
			...(['top', 'target', 'cand'] as const).map((t) => ({
				t: t as string,
				rows: items.filter((i) => i.tier === t && !i.gone)
			})),
			{ t: 'gone', rows: items.filter((i) => i.gone) }
		].filter((g) => g.rows.length)
	);
	let goneN = $derived(items.filter((i) => i.gone).length);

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

	/* ── 지도 → 카드 선택(§25-A) ── */
	const known = (id: string | null) => (id && items.some((i) => i.id === id) ? id : null);
	let sel = $state<string | null>(untrack(() => known(selId)));
	/** 도착 하이라이트 중인 카드 */
	let arriving = $state<string | null>(null);
	let live = $state('');
	// 뒤로/앞으로로 주소의 sel만 바뀐 경우(같은 탭): 하이라이트 없이 선택만 맞춘다
	$effect(() => {
		const next = known(selId);
		untrack(() => {
			if (next !== sel) sel = next;
		});
	});

	const reduced = () =>
		typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	function clearSel() {
		if (!sel) return;
		const it = items.find((i) => i.id === sel);
		sel = null;
		arriving = null;
		onsel?.(null);
		if (it) live = `${it.name} 선택 해제`;
	}

	function closeSheet() {
		sheetId = null;
		onsheetclose?.();
	}

	function openCard(id: string) {
		// 카드를 누르면 점수 시트만 연다. 지속 선택은 유지 — 시트를 닫아도 어느 카드였는지 남는다(디자이너 검수 ②).
		// 해제는 Esc·다른 카드/핀 선택·필터 변경으로만.
		if (sel && sel !== id) clearSel();
		sheetId = id;
	}

	/**
	 * 부드러운 스크롤이 끝나면 한 번: 마지막 scroll 뒤 150ms(스크롤이 안 일어나면 200ms), 길어도 2s.
	 * scrollend는 쓰지 않는다 — 이동 직후 SvelteKit의 맨 위 리셋이 남긴 scrollend가 먼저 와서 너무 일찍 끝난다.
	 */
	function afterScroll(fn: () => void) {
		let done = false;
		let t = setTimeout(run, 200);
		const cap = setTimeout(run, 2000);
		function onScroll() {
			clearTimeout(t);
			t = setTimeout(run, 150);
		}
		function run() {
			if (done) return;
			done = true;
			clearTimeout(t);
			clearTimeout(cap);
			window.removeEventListener('scroll', onScroll);
			fn();
		}
		window.addEventListener('scroll', onScroll, { passive: true });
	}

	// 도착은 이동이 끝난 뒤(afterNavigate) 한 번: SvelteKit이 링크 이동 끝에 맨 위로 올리므로 onMount에서 스크롤하면 덮인다.
	let arrived = false;
	afterNavigate(() => {
		if (arrived) return;
		arrived = true;
		const id = sel;
		if (!arrive) return;
		// 없는 단지로 온 도착: 선택 없이 주소의 sel·go만 정리(새로고침해도 남지 않게)
		if (!id) return onsel?.(null);
		const it = items.find((i) => i.id === id)!;
		void tick().then(() => {
			const card = document.getElementById(`w-${id}`);
			if (!card) return;
			const instant = reduced();
			card.scrollIntoView({ block: 'center', behavior: instant ? 'auto' : 'smooth' });
			(card.querySelector('h3') as HTMLElement | null)?.focus({ preventScroll: true });
			live = `${it.name} 선택됨`;
			if (!instant) afterScroll(() => (arriving = id));
			onsel?.(id);
		});
	});
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && sel && !sheetId) clearSel();
	}
</script>

<svelte:window onkeydown={onKey} />

{#if groups.length === 0}
	<Card>
		<EmptyState
			icon="🗂"
			title="관심 단지가 아직 없어요"
			desc="관심 단지가 정해지면 점수와 실거래 중앙값이 카드로 보여요."
		/>
	</Card>
{:else}
	{#if syncAsOf}
		<p class="asof-top" data-testid="watch-asof">
			<b>{asOfLabel(syncAsOf)}</b>{#if goneN}
				· 없어진 매물 {goneN}곳{/if}
		</p>
	{/if}
	{#if weekly}
		<WeeklyCard {weekly} onopen={openCard} {subsHref} />
	{/if}
	{#each groups as g (g.t)}
		<section class="grp" aria-labelledby="w-{g.t}">
			<h2 id="w-{g.t}">
				{g.t === 'gone' ? '없어진 매물' : TIER_LABEL[g.t as keyof typeof TIER_LABEL]}
				<span class="n">{g.rows.length}곳</span>
			</h2>
			<ul class="re-cards" data-testid="watch-cards">
				{#each g.rows as it (it.id)}
					{@const meta = metaOf(it)}
					<li id="w-{it.id}" class:open={openId === it.id}>
						<article
							class="wc card"
							class:sel={sel === it.id}
							class:arrive={arriving === it.id}
							class:gone={it.gone}
							aria-current={sel === it.id ? 'true' : undefined}
							data-testid="watch-card"
							onanimationend={() => {
								if (arriving === it.id) arriving = null;
							}}
						>
							<div class="top">
								<h3 class="name" title={it.name} tabindex="-1">
									<button
										type="button"
										class="opener"
										aria-haspopup="dialog"
										onclick={() => openCard(it.id)}
										><span class="clamp">{it.name}</span><span class="sr-only">
											{it.gone ? '(없어진 매물) ' : ''}점수 근거 보기</span
										></button
									>
								</h3>
								<span class="gb"
									><TierGlyph tier={it.tier} size={16} /><span>{TIER_LABEL[it.tier]}</span></span
								>
							</div>
							{#if sel === it.id}<p class="picked"><span>지도에서 선택</span></p>{/if}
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
									<dt>{priceLabel}</dt>
									<dd class="num above">
										{#if it.medPrice != null}<Money
												value={it.medPrice * 1e4}
												label="{it.name} {priceLabel}"
											/>{:else}<span class="none">자료 없음</span>{/if}
									</dd>
								</div>
							</dl>
							{#if it.priceAsOf}<p class="asof">{it.priceAsOf} 기준</p>{/if}
							{#if !jeonse && canIds.has(it.id)}<p class="asof can" data-testid="budget-can">
									내 예산으로 지금 가능 · 가정 기반 · 예상 {#if canAge}<span
											class="can-age"
											data-testid="budget-can-age">· {canAge}</span
										>{/if}
								</p>{/if}
							{#if it.gone}<p class="asof gnote">{it.goneNote}</p>{/if}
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

<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{live}</div>

{#if sheetItem}
	<Sheet open onclose={closeSheet} title={sheetItem.name} variant="bottom">
		<div data-testid="score-sheet">
			<ComplexInfo item={sheetItem} history rationale {jeonse} />
			<p class="why">
				점수는 단지 평가 총점(100점 만점)이고, 등급은 관심 여부와 봇 별점으로 정해요. 항목별 점수와
				근거는 위 '점수 근거'에서 볼 수 있어요.
			</p>
		</div>
		{#snippet footer()}
			{#if isLocated(sheetItem!)}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- page의 href()가 만든 주소 -->
				<a class="map btn preset-tonal-primary" href={mapHref(sheetItem!.id)}>지도에서 위치 보기</a>
			{/if}
			<button type="button" class="btn preset-outlined-surface-500" onclick={closeSheet}
				>닫기</button
			>
		{/snippet}
	</Sheet>
{/if}

<style>
	.asof-top {
		margin: 4px 0 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.asof-top b {
		color: var(--color-text);
		font-weight: 700;
	}
	/* t520u 없어진 매물: 회색·취소선·흐리게(취소선 + 묶음 제목으로도 구분) */
	.wc.gone {
		opacity: 0.62;
	}
	.wc.gone :is(.clamp, .meta, .num) {
		color: var(--color-subtle);
		text-decoration: line-through;
	}
	.wc.gone .gb {
		filter: grayscale(1);
	}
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
	/* 선택 카드의 키보드 포커스 링은 선택 윤곽 바깥(3px)에 --color-focus로 띄우고, 선택 윤곽은 안쪽 2px 테두리로 남긴다 */
	.wc.sel:has(.opener:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 3px;
		box-shadow: inset 0 0 0 2px var(--sel-ring);
	}

	/* ── §25-A 지도에서 고른 카드: 선택 표현 값은 여기 한 곳(디자이너 명세 v1.7.9) ── */
	.re-cards {
		--sel-ring: var(--color-accent);
		/* accent를 카드 면에 섞음. 라이트: 도착 16% → 지속 5% · 다크: 18% → 6%(아래 다크 블록) */
		--sel-tint-pct: 5%;
		--sel-tint-arrive-pct: 16%;
		--sel-tint: color-mix(in srgb, var(--color-accent) var(--sel-tint-pct), var(--color-surface));
		--sel-tint-arrive: color-mix(
			in srgb,
			var(--color-accent) var(--sel-tint-arrive-pct),
			var(--color-surface)
		);
		--sel-arrive-ms: 1.2s;
	}
	:global(:root[data-theme='dark']) .re-cards {
		--sel-tint-pct: 6%;
		--sel-tint-arrive-pct: 18%;
	}
	@media (prefers-color-scheme: dark) {
		:global(:root:not([data-theme='light']):not([data-theme='dark'])) .re-cards {
			--sel-tint-pct: 6%;
			--sel-tint-arrive-pct: 18%;
		}
	}
	/* 선택 카드 안의 tonal [지도에서 위치 보기]만: 틴트 위에서 묻히지 않게 면 + 1px accent 테두리 */
	.wc.sel .map {
		background: var(--color-surface);
		border: 1px solid var(--sel-ring);
	}
	.wc.sel .map:hover {
		background: var(--color-accent-soft);
	}
	/* 스크롤 도착 자리: 상단 바(+12) 아래, 모바일은 하단 탭바 위 */
	.re-cards > li {
		scroll-margin-top: calc(var(--size-topbar) + var(--safe-top, 0px) + 12px);
	}
	@media (max-width: 639px) {
		.re-cards > li {
			scroll-margin-bottom: 72px;
		}
	}
	/* 두께 증가로 밀리지 않게 outline(안쪽 -1px). 왼쪽 세로선·색 그림자 없음 */
	.wc.sel {
		outline: 2px solid var(--sel-ring);
		outline-offset: -1px;
		background: var(--sel-tint);
	}
	.wc.sel.arrive {
		animation: sel-arrive var(--sel-arrive-ms) ease-out 1;
	}
	@keyframes sel-arrive {
		from {
			background: var(--sel-tint-arrive);
		}
		to {
			background: var(--sel-tint);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.wc.sel.arrive {
			animation: none;
		}
	}
	/* 색만으로 구분하지 않게 글자 칩 */
	.picked {
		margin: 6px 0 0;
		line-height: 1;
	}
	.picked span {
		display: inline-block;
		padding: 4px 8px;
		border-radius: 999px;
		font-size: 13px;
		font-weight: 600;
		line-height: 1.2;
		background: var(--color-accent-soft);
		color: var(--color-accent);
	}
	/* 도착 때 제목으로 옮긴 포커스: 링은 키보드일 때만 */
	.name:focus {
		outline: none;
	}
	.name:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: 4px;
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
	.asof.can {
		color: var(--color-accent);
	}
	.can-age {
		color: var(--color-muted);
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
