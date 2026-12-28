<script lang="ts">
	import ContextChip, { type ChipGroup } from '$lib/components/ui/ContextChip.svelte';
	/**
	 * FE-12 `/realestate`: 하위 탭 5개(오늘 브리핑 · 시세 동향 · 청약 · 관심 단지 · 지도, 시안 realestate.html) + B6 '예산'(지연 청크)과
	 * ④ 관심 단지·⑤ 지도 탭(시안 realestate-map.html). 오늘 브리핑(BriefTab)·시세 동향(TrendTab)은 DB 자료를 보여 주고,
	 * 청약은 re_subscriptions 공고 카드(t520u, 없어진 공고는 회색·취소선·맨 아래)이고 자료가 없으면 빈 상태 골격이다.
	 * - 지도 코드(ComplexMap)는 지도 탭을 열 때, 키와 좌표가 있을 때만 import()한다 → 이 라우트 동기 클로저에 지도 코드·SDK 없음.
	 * - 표시 전용: 쓰기 액션 없음.
	 * - v1.7.9 지도↔카드 연동(handoff §25): `?sel=<id>`가 지속 선택(지도 핀·관심 단지 카드), `&go=1`은 다른 탭 버튼에서
	 *   막 넘어온 도착(카드 스크롤·하이라이트 / 지도 이동·링). 도착을 처리하면 go를 지운다(replaceState, 다시 불러오기 없음).
	 *   하위 탭 링크도 sel을 이어 붙여 탭을 바꿔도 같은 단지가 선택돼 있다. 서버 load는 그대로(sel은 화면에서만 읽음).
	 * - 얕은 replaceState는 주소창만 바꾸고 page.url은 그대로다. 그래서 화면이 바꾼 선택은 page.state.realestate에 싣고
	 *   (history 항목마다 저장돼 뒤로/앞으로에 복원) 주소창은 그 상태로 다시 쓴다. selq·하위 탭 링크·도착은 모두 이 상태를 먼저 읽는다.
	 * - 리뷰 L-A: 하드로드(hydration)에서는 라우터가 준비되기 전(첫 afterNavigate 전)에 replaceState를 부르면 예외가 난다.
	 *   그래서 주소 쓰기는 첫 afterNavigate 다음 틱까지 모아 두었다가 한 번에 쓴다(지도·관심 단지 탭의 onMount·$effect가 불러도 안전).
	 *   같은 때 주소의 쓸 수 없는 sel(형식 밖·없는 단지)과 남은 go도 지운다(Nit-C).
	 */
	import { onMount, tick } from 'svelte';
	import { afterNavigate, invalidateAll, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { PageData } from './$types';
	import Banner from '$lib/components/ui/Banner.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import TabLoading from '$lib/components/ui/TabLoading.svelte';
	import { toast } from '$lib/components/ui/toast.svelte';
	import BriefTab from '$lib/components/realestate/BriefTab.svelte';
	import CriteriaSummary from '$lib/components/realestate/CriteriaSummary.svelte';
	import DealToggle from '$lib/components/realestate/DealToggle.svelte';
	import TrendTab from '$lib/components/realestate/TrendTab.svelte';
	import WatchTab from '$lib/components/realestate/WatchTab.svelte';
	import { createTabNav, isPlainClick } from '$lib/nav/tabNav.svelte';
	import { slideIndicator } from '$lib/actions/slideIndicator';
	import { summarizeJeonseCriteria } from '$lib/realestate/jeonseCriteria';
	import { formatKstShort } from '$lib/format/datetime';
	import {
		RE_TABS,
		parseRealestateSel,
		realestateHref,
		type RealestateTab
	} from '$lib/realestate/view';

	let { data }: { data: PageData } = $props();

	/**
	 * B6 Nit: 지연 탭 청크(청약·지도·예산). 한 번 부른 import()를 기억해 두고,
	 * 탭 링크에 포인터를 올리거나 포커스하면 미리 받아 둔다 → 누를 때 기다림이 짧다.
	 * 받는 동안에는 TabLoading 스켈레톤(100ms 뒤에 나타나 빠르면 깜빡이지 않음).
	 */
	const once = <T,>(f: () => Promise<T>) => {
		let p: Promise<T> | null = null;
		return () => (p ??= f().catch((e) => ((p = null), Promise.reject(e))));
	};
	const loadSubs = once(() => import('$lib/components/realestate/SubsTab.svelte'));
	const loadMap = once(() => import('$lib/components/realestate/MapTab.svelte'));
	const loadBudget = once(() => import('$lib/components/realestate/BudgetTab.svelte'));
	/** R2 매수 기준 패널: '바꾸기'를 누르거나 버튼에 포인터를 올릴 때만 받는다 */
	const loadCriteria = once(() => import('$lib/components/realestate/CriteriaPanel.svelte'));
	let criteriaOpen = $state(false);
	async function openCriteria() {
		try {
			await loadCriteria();
			criteriaOpen = true;
		} catch {
			toast.show('매수 기준 화면을 불러오지 못했어요', { tone: 'err' });
		}
	}
	const LAZY: Partial<Record<RealestateTab, () => Promise<unknown>>> = {
		subs: loadSubs,
		map: loadMap,
		budget: loadBudget
	};
	const prefetchTab = (id: RealestateTab) => void LAZY[id]?.().catch(() => {});
	let tab = $derived(data.query.tab);
	/** t484: 탭을 누르면 활성 표시·패널을 먼저 바꾸고 서버 load 동안 진행 표시(이미 본 탭은 캐시로 바로) */
	/**
	 * 리뷰 M1: 캐시 키에 거래유형을 넣는다(관심 단지·지도 탭의 전세만 `<탭>:jeonse`, 나머지는 탭 이름 그대로).
	 * 예전에는 키 = 탭 이름이라 전세 관심 단지에서 '지도'를 누르면 먼저 받아 둔 매매 지도 캐시에 적중해
	 * 그 주소(`?tab=map`, deal 없음)로 얕게 옮겨 가며 전세가 빠지고 매매 자료로 돌아갔다.
	 */
	const navKeyOf = (t: string, d: string | null | undefined) =>
		(t === 'watch' || t === 'map') && d === 'jeonse' ? `${t}:jeonse` : t;
	const tabOfKey = (k: string) => k.split(':')[0] as RealestateTab;
	const nav = createTabNav<PageData>({
		key: () => navKeyOf(data.query.tab, data.query.deal),
		data: () => data,
		id: 're'
	});
	/** 패널이 그릴 자료·탭: 진행 중·얕은 이동(t514: 신선한 캐시 탭은 다시 받지 않음)이면 그 탭의 캐시, 아니면 지금 자료 */
	let vd = $derived(nav.view);
	let vt = $derived(tabOfKey(nav.viewKey));
	/** 지금 활성으로 보일 하위 탭(얕은 이동·진행 중 포함) */
	let activeTab = $derived(tabOfKey(nav.activeKey));
	/** 이 history 항목에서 화면이 바꾼 상태(없으면 서버가 렌더한 주소 그대로) */
	let st = $derived(page.state.realestate);
	let selq = $derived.by(() => {
		// t514: 얕게 보는 캐시 탭이면 그 탭 주소(주소창)의 sel
		const fromUrl = parseRealestateSel(
			vt !== tab ? new URL(location.href).searchParams : page.url.searchParams
		);
		// 화면이 한 번이라도 고쳐 쓴 항목은 도착(go)을 이미 처리했다 → 뒤로 와도 다시 재생하지 않는다
		return st ? { sel: st.sel, go: false } : fromUrl;
	});
	/** 옛 딥링크 ?c=(점수 근거 시트). 시트를 닫았으면 이 항목에선 다시 열지 않는다 */
	let cq = $derived(st?.noC ? null : vd.query.c);
	/**
	 * 지도 탭이 처음 고를 단지. 화면이 고쳐 쓴 항목(st)은 그 선택만 따른다 — 해제(sel=null)한 뒤 떠났다 뒤로 와도
	 * 옛 딥링크 ?c=로 되살아나지 않는다(리뷰 Nit-D).
	 */
	let mapInitialId = $derived(st ? st.sel : (selq.sel ?? cq));

	const base = resolve('/(app)/realestate');
	/** 하위 탭 링크: 단지 탭끼리는 지금 선택(sel)을 이어 간다 */
	/** re-deal-type: 지금 보고 있는 거래유형(관심 단지·지도 탭에서만 뜻이 있다) */
	let deal = $derived(vd.query.deal ?? 'sale');
	let dealTab = $derived(vt === 'watch' || vt === 'map');
	const dealOf = (t: RealestateTab) => (t === 'watch' || t === 'map' ? deal : null);
	/** 하위 탭 링크를 눌렀을 때 갈 곳의 캐시 키(그 링크 주소의 탭·거래유형) */
	const tabKey = (t: RealestateTab) => navKeyOf(t, dealOf(t));
	const tabHref = (t: RealestateTab) =>
		realestateHref(base, t, {
			sel: t === 'watch' || t === 'map' ? selq.sel : null,
			deal: dealOf(t)
		});
	/** 지도 → 관심 단지 카드(도착). id가 비면 그냥 관심 단지 탭 */
	const watchHref = (id: string) =>
		realestateHref(base, 'watch', { sel: id || null, go: !!id, deal });
	/** 카드 → 지도(도착) */
	const mapHref = (id: string) => realestateHref(base, 'map', { sel: id, go: true, deal });
	const dealHref = (d: 'sale' | 'jeonse') =>
		realestateHref(base, vt === 'map' ? 'map' : 'watch', { deal: d });

	/**
	 * 화면 상태를 이 history 항목에 싣고 주소창을 그 상태로 맞춘다(다시 불러오지 않음, shallow).
	 * 주소 = page.url(이 항목의 원래 주소) − go + 상태의 sel, 닫은 시트면(또는 지도 탭에서 선택이 바뀌면) − c.
	 */
	type Patch = { sel?: string | null; noC?: boolean };
	/** 라우터가 준비됐는지(첫 afterNavigate 다음 틱). 그 전 쓰기는 queued에 모은다(L-A) */
	let ready = false;
	let alive = true;
	let queued: Patch | null = null;
	function writeState(patch: Patch) {
		if (!ready) {
			queued = { ...queued, ...patch };
			return;
		}
		writeNow(patch);
	}
	function writeNow(patch: Patch) {
		const next: NonNullable<App.PageState['realestate']> = {
			sel: patch.sel !== undefined ? patch.sel : selq.sel
		};
		// 지도 탭의 c는 '처음 고를 단지'일 뿐: 화면이 선택을 바꾸면(해제 포함) 주소에서 c를 지워
		// 새로고침·공유 주소가 화면 선택(sel)과 같게 한다(리뷰 Nit-F)
		const mapSelChange = vt === 'map' && patch.sel !== undefined;
		if (patch.noC || st?.noC || mapSelChange) next.noC = true;
		// t514: 캐시 탭을 얕게 보는 중이면 page.url은 마지막으로 받은 다른 탭 주소 → 지금 주소창(그 탭 자료의 주소)에서 시작
		const u = new URL(vt !== tab ? location.href : page.url);
		if (next.sel) u.searchParams.set('sel', next.sel);
		else u.searchParams.delete('sel');
		u.searchParams.delete('go');
		if (next.noC) u.searchParams.delete('c');
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- 같은 주소(resolve 결과)에 쿼리만 바꾼다
		replaceState(u.pathname + u.search, { ...page.state, realestate: next });
	}
	/** 이 항목 주소의 sel이 쓸 수 없는 값(형식 밖·이 목록에 없는 단지)이거나 짝 없는 go가 남았는지(Nit-C) */
	function staleSelInUrl(): boolean {
		if (st || data.error || vt !== tab || (tab !== 'watch' && tab !== 'map')) return false;
		const sp = page.url.searchParams;
		const raw = sp.get('sel');
		if (raw !== null && (!selq.sel || !data.items.some((i) => i.id === selq.sel))) return true;
		return sp.has('go') && !selq.go;
	}
	afterNavigate(() => {
		void tick().then(() => {
			if (!alive) return;
			ready = true;
			const q = queued;
			queued = null;
			if (q) writeNow(q);
			else if (staleSelInUrl()) writeNow({ sel: null });
		});
	});
	onMount(() => () => (alive = false));
	/** 선택이 바뀜(핀·행·카드·Esc): sel을 맞추고 go(도착 1회)는 지운다 */
	const syncSel = (id: string | null) => writeState({ sel: id });
	/** 옛 딥링크(?c=)로 연 점수 시트를 닫음: 주소에서 c를 지운다(새로고침·뒤로에 다시 안 열림) */
	function closeLegacySheet() {
		if (vd.query.c && !st?.noC) writeState({ noC: true });
	}

	const SUBS_EMPTY = {
		title: '청약 일정이 아직 없어요',
		desc: '청약 공고가 들어오면 달력과 목록으로 보여요.'
	};
	const SUBS_FLOW = [
		{ t: '입주자 모집공고', d: '공급 위치·세대수·자격·일정 확인' },
		{ t: '특별공급 접수', d: '신혼부부·생애최초 등 자격자 먼저' },
		{ t: '일반공급 접수', d: '1순위 → 2순위 순서로 접수' },
		{ t: '당첨자 발표', d: '당첨 여부·동·호수 확인' },
		{ t: '서류 제출·계약', d: '자격 서류 확인 뒤 계약금 납부' }
	];
	// t487: 하위 탭(시세 동향이면 출처·주기·지표 줄까지)이 사라지면 위에 뜨는 컨텍스트 칩 — 같은 nav.go/선택 함수
	let subnavEl = $state<HTMLElement>();
	let trendCtl = $state<HTMLElement>();
	let trendChips = $state<ChipGroup[]>([]);
	let chipGroups = $derived<ChipGroup[]>([
		{
			label: '탭',
			options: RE_TABS.map((t) => ({
				id: t.id,
				label: t.label,
				active: activeTab === t.id,
				href: tabHref(t.id),
				onpick: () => void nav.go(tabHref(t.id), tabKey(t.id))
			}))
		},
		...(vt === 'trend' ? trendChips : [])
	]);
</script>

<svelte:head><title>부동산 · MO_WA</title></svelte:head>

<ContextChip
	watch={vt === 'trend' && trendCtl ? trendCtl : subnavEl}
	groups={chipGroups}
	label="부동산 보기"
/>

<!-- R2: 매수 기준 한 줄(모든 탭 맨 위). 값은 page load 의 criteria — 탭 캐시가 아니라 지금 자료를 쓴다 -->
<!-- re-deal-type: 전세 보기에서는 매수 기준 대신 전세 기준 줄을 보인다 -->
{#if !(dealTab && deal === 'jeonse')}
	<CriteriaSummary
		value={data.criteria.value}
		isDefault={data.criteria.isDefault}
		error={data.criteria.error}
		open={criteriaOpen}
		onopen={openCriteria}
		onhover={() => void loadCriteria().catch(() => {})}
	/>
	{#if criteriaOpen}
		{#await loadCriteria() then { default: CriteriaPanel }}
			<CriteriaPanel
				value={data.criteria.value}
				updatedAt={data.criteria.updatedAt}
				updatedBy={data.criteria.updatedBy}
				unavailable={data.criteria.error}
				onclose={() => (criteriaOpen = false)}
			/>
		{/await}
	{/if}
{/if}

<nav class="subnav" aria-label="부동산 하위 탭" use:slideIndicator={'bar'} bind:this={subnavEl}>
	{#each RE_TABS as t (t.id)}
		<!-- eslint-disable svelte/no-navigation-without-resolve -- 주소는 page의 href()가 resolve('/(app)/realestate')에 ?tab을 붙여 만든 것 -->
		<a
			href={tabHref(t.id)}
			aria-current={activeTab === t.id ? 'page' : undefined}
			data-sveltekit-preload-data={nav.fresh(tabKey(t.id)) ? 'off' : undefined}
			onpointerenter={() => prefetchTab(t.id)}
			onfocus={() => prefetchTab(t.id)}
			onclick={(e) => {
				if (!isPlainClick(e)) return;
				e.preventDefault();
				void nav.go(tabHref(t.id), tabKey(t.id));
			}}>{t.label}</a
		>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{/each}
</nav>

{#if dealTab}
	<div class="deal-row">
		<DealToggle {deal} saleHref={dealHref('sale')} jeonseHref={dealHref('jeonse')} />
		{#if deal === 'jeonse' && vd.jeonseCriteria}
			<p class="deal-crit" data-testid="jeonse-criteria">
				<span class="k">전세 기준</span>
				<span class="sum">{summarizeJeonseCriteria(vd.jeonseCriteria.value)}</span>
				{#if vd.jeonseCriteria.isDefault}<small class="mute">기본값</small>{/if}
				<span class="note">표시 금액은 전세가</span>
			</p>
		{/if}
	</div>
{/if}

<div class="re-panel" aria-busy={nav.pending ? 'true' : undefined}>
	{#if nav.failed}
		<Card>
			<ErrorState
				title="탭 자료를 불러오지 못했어요"
				desc="네트워크 상태를 확인하고 다시 시도해 주세요."
				onretry={() => nav.retry()}
			/>
		</Card>
	{:else}
		{#key vt}
			<!-- t488: 지도 탭은 페이드만(이동 transform 없음) — 모바일 지도는 position:fixed라 조상에 transform이 걸리면
			     그 조상이 기준 상자가 되어 지도 높이가 0이 된다 -->
			<div class="mw-panel-in" class:fade={vt === 'map'}>
				{#if vt === 'brief'}
					<BriefTab
						briefs={vd.briefs}
						todayKst={vd.todayKst}
						error={vd.error}
						onretry={() => invalidateAll()}
					/>
				{:else if vt === 'trend'}
					<TrendTab
						onchips={(g) => (trendChips = g)}
						bind:ctlEl={trendCtl}
						trend={vd.trend}
						query={vd.trendQuery}
						error={vd.error}
						onretry={() => invalidateAll()}
					/>
				{:else if vt === 'subs'}
					{#if vd.error}
						<Card>
							<ErrorState
								title="청약 자료를 불러오지 못했어요"
								desc="잠시 후 다시 시도해 주세요."
								onretry={() => invalidateAll()}
							/>
						</Card>
					{:else if vd.subs && vd.subs.items.length > 0}
						<!-- t520u: 공고 카드(없어진 공고는 회색·취소선·맨 아래) — 이 탭에서만 불러온다 -->
						{#await loadSubs()}
							<TabLoading label="청약 공고 불러오는 중" />
						{:then { default: SubsTab }}
							<SubsTab model={vd.subs} />
						{/await}
					{:else}
						<Card>
							<EmptyState icon="🗂" title={SUBS_EMPTY.title} desc={SUBS_EMPTY.desc} />
						</Card>
					{/if}
					<!-- t508 청약 일정 흐름(일반 절차 안내, 데이터 아님) — 이 탭에서만 불러온다 -->
					{#await import('$lib/components/flow/FlowSteps.svelte') then { default: FlowSteps }}
						<div class="gap-t">
							<Card title="청약은 이렇게 진행돼요" sub="공고마다 날짜는 달라요">
								<FlowSteps label="청약 진행 순서" testid="subs-flow" steps={SUBS_FLOW} />
							</Card>
						</div>
					{/await}
				{:else if vt === 'budget'}
					<!-- B6 내 집 마련 예산 계산기: 이 탭에서만 불러오는 지연 청크(부동산 첫 번들에 넣지 않음) -->
					{#await loadBudget()}
						<TabLoading label="예산 화면 불러오는 중" />
					{:then { default: BudgetTab }}
						<BudgetTab data={vd.budget} onretry={() => invalidateAll()} />
					{:catch}
						<Card>
							<ErrorState
								title="예산 화면을 불러오지 못했어요"
								desc="네트워크 상태를 확인하고 다시 시도해 주세요."
								onretry={() => location.reload()}
							/>
						</Card>
					{/await}
				{:else if vd.error}
					<Card>
						<ErrorState
							title="부동산 자료를 불러오지 못했어요"
							desc="잠시 후 다시 시도해 주세요. 마지막으로 불러온 시각은 {formatKstShort(
								vd.loadedAt
							)}예요."
							onretry={() => invalidateAll()}
						/>
					</Card>
				{:else if vd.items.length === 0}
					<Card>
						{#if deal === 'jeonse'}
							<EmptyState
								icon="🗂"
								title={vt === 'map'
									? '지도에 표시할 전세 단지가 없어요'
									: '전세 관심 단지가 아직 없어요'}
								desc="전세 기준에 맞는 전세 매물이 들어오면 지도와 목록에 함께 보여요."
							/>
						{:else}
							<EmptyState
								icon="🗂"
								title={vt === 'map' ? '지도에 표시할 단지가 없어요' : '관심 단지가 아직 없어요'}
								desc="단지에 위치 정보가 들어오면 지도와 목록에 함께 보여요."
							/>
						{/if}
					</Card>
				{:else}
					{#if vd.priceError}
						<div class="gap">
							<Banner tone="warn">가격 자료를 불러오지 못해 가격 없이 보여요.</Banner>
						</div>
					{/if}
					{#if vt === 'watch'}
						<WatchTab
							jeonse={deal === 'jeonse'}
							items={vd.items}
							syncAsOf={vd.syncAsOf}
							openId={cq}
							weekly={vd.weekly}
							subsHref={realestateHref(base, 'subs')}
							selId={selq.sel}
							arrive={selq.go}
							onsel={syncSel}
							{mapHref}
							onsheetclose={closeLegacySheet}
						/>
					{:else}
						<!-- B6 크기 확보: 지도 탭(MapTab·목록·범례)도 이 탭에서만 불러온다 -->
						{#await loadMap()}
							<TabLoading label="지도 불러오는 중" />
						{:then { default: MapTab }}
							<MapTab
								jeonse={deal === 'jeonse'}
								items={vd.items}
								mapKeyId={vd.mapKeyId}
								asOfText={vd.priceAsOf ? `${vd.priceAsOf} 기준` : ''}
								syncAsOf={vd.syncAsOf}
								initialId={mapInitialId}
								arrive={selq.go}
								onsel={syncSel}
								{watchHref}
							/>
						{:catch}
							<Card>
								<ErrorState
									title="지도 화면을 불러오지 못했어요"
									desc="네트워크 상태를 확인하고 다시 시도해 주세요."
									onretry={() => location.reload()}
								/>
							</Card>
						{/await}
					{/if}
				{/if}
			</div>
		{/key}
	{/if}
</div>

<style>
	.gap-t {
		margin-top: 16px;
	}
	.deal-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}
	.deal-crit {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		margin: 0 0 12px;
		font-size: var(--text-sm);
	}
	.deal-crit .k {
		font-weight: 700;
		color: var(--color-text);
	}
	.deal-crit .sum {
		font-weight: 600;
		color: var(--color-accent);
	}
	.deal-crit .mute,
	.deal-crit .note {
		color: var(--color-muted);
	}
	.subnav {
		display: flex;
		gap: 4px;
		border-bottom: 1px solid var(--color-line);
		overflow-x: auto;
		margin-bottom: 12px;
	}
	.subnav a {
		padding: 10px 14px;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		white-space: nowrap;
		color: var(--color-muted);
		font-weight: 500;
		border-bottom: 3px solid transparent;
		text-decoration: none;
	}
	.subnav a[aria-current='page'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.subnav a[aria-current='page']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	/* PPMB-50: 390에서 다섯 번째 탭('지도')이 줄 끝에서 잘리지 않게 좁은 폭에서는 간격·좌우 여백을 줄여 한 줄에 다 보이게 */
	@media (max-width: 420px) {
		.subnav {
			gap: 0;
		}
		.subnav a {
			padding-inline: 10px;
		}
	}
	/* B6 Nit: 6탭(예산 추가) — 390에서 여섯 번째 '예산'까지 한 줄에 다 보이게 좌우 여백·글자를 조금 더 줄인다(높이 44 유지) */
	@media (max-width: 420px) {
		.subnav a {
			padding-inline: 7px;
			font-size: var(--text-sm);
		}
	}
	.subnav a:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.gap {
		margin-bottom: 12px;
	}
	.mw-panel-in.fade {
		animation-name: re-fade;
	}
	@keyframes re-fade {
		from {
			opacity: 0;
		}
	}
</style>
