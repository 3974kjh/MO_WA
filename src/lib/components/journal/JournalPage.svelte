<script lang="ts">
	import JournalNav from './JournalNav.svelte';
	import ContextChip, { type ChipGroup } from '$lib/components/ui/ContextChip.svelte';
	/**
	 * FE-06 매매일지 화면(`/journal`과 `/journal/[id]`가 같은 컴포넌트를 쓴다).
	 *
	 * - FE-10 URL 상태 `?type=&ticker=&view=&q=`(+page). 기본 보기는 타임라인, `?view=tb`일 때만 표.
	 * - 구분 칩 5종 + 전체: 건수, aria-pressed. 필터 결과 건수는 aria-live.
	 * - 상세: shallow routing(pushState). 목록에서 열면 `/journal/[id]?…`로 URL만 바꾸고(page.state.journalId),
	 *   닫으면 history.back(). 새로고침·직접 진입은 서버가 `/journal/[id]`를 같은 화면으로 렌더한다.
	 *   PC(≥1024) 우측 sticky 400px 패널 · 태블릿(640~1023) 중앙 모달 · 모바일 전체 시트('← 목록으로').
	 *   이전/다음은 같은 쪽 목록 안에서 replaceState로 옮긴다(뒤로 가기 한 번이면 목록).
	 */
	import {
		afterNavigate,
		beforeNavigate,
		goto,
		invalidateAll,
		pushState,
		replaceState
	} from '$app/navigation';
	import { deserialize } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import { lazyImport, notifyChunkFailed } from '$lib/lazyImport';
	import LoadingShimmer from '$lib/components/ui/LoadingShimmer.svelte';
	import { idleImport } from '$lib/lazy';
	import { MediaQuery } from 'svelte/reactivity';
	import Banner from '$lib/components/ui/Banner.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ErrorState from '$lib/components/ui/ErrorState.svelte';
	import OverflowChips from '$lib/components/ui/OverflowChips.svelte';
	import FilterSelect from '$lib/components/ui/picker/FilterSelect.svelte';
	import SearchBox from '$lib/components/ui/SearchBox.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { toast } from '$lib/components/ui/toast.svelte';
	import { gotoListSearch } from '$lib/routing/listNav';
	import { revealListTop, searchOf } from '$lib/nav/listTop';
	import { createSearchSync } from '$lib/routing/searchSync';
	import {
		JOURNAL_TYPE_LABEL,
		JOURNAL_TYPES,
		journalSearch,
		SEARCH_DEBOUNCE_MS,
		type JournalQuery,
		type JournalView
	} from '$lib/routing/listQuery';
	import {
		detailPath,
		kstToday,
		neighbors,
		type InstrumentOption,
		type JournalItem,
		type KindCounts,
		type ReportOption
	} from '$lib/journal/view';
	import { JOURNAL_SAVED_NOTICE, JOURNAL_SAVED_TRADE_NOTICE } from '$lib/journal/form';
	import JournalDetail from './JournalDetail.svelte';
	import JournalTable from './JournalTable.svelte';
	import JournalTimeline from './JournalTimeline.svelte';
	import { tickerNameMap, tickerOptions as tickerSelectOptions } from '$lib/stocks/tickerLabel';

	type Data = {
		query: JournalQuery;
		journal: {
			items: JournalItem[];
			page: number;
			total: number;
			totalPages: number;
		};
		kindCounts: KindCounts;
		kindCountsOk: boolean;
		instruments: InstrumentOption[];
		reports: ReportOption[];
		selected: JournalItem | null;
		error: string | null;
		auxError: string | null;
	};

	let { data }: { data: Data } = $props();

	/** 목록 다시 그리기가 이보다 길면 결과 건수 줄에 진행 표시(디자인 기준 300ms) */
	const BUSY_AFTER_MS = 300;
	const FLOW = [
		{ t: '리포트·브리핑', d: '봇이 분석과 매수 계획을 남겨요' },
		{ t: '매매일지', d: '매수·매도·관찰을 날짜별로 기록' },
		{ t: '확인 대기', d: '보유 변경 요청을 직접 확인' },
		{ t: '포트폴리오 반영', d: '확인한 변경만 보유에 반영' },
		{ t: '돌아보기', d: '원칙과 비교해 다음 결정에' }
	];

	const VIEW_OPTIONS: { value: JournalView; label: string }[] = [
		{ value: 'tl', label: '타임라인' },
		{ value: 'tb', label: '표' }
	];

	const base = resolve('/journal');
	const pc = new MediaQuery('(min-width: 1024px)', false);

	let items = $derived(data.journal.items);

	// ——— 검색(FE-10 Low-1 동기화 그대로) ———
	let qInput = $state('');
	let box = $state<ReturnType<typeof SearchBox>>();
	const sync = createSearchSync();
	$effect.pre(() => {
		const q = data.query.q;
		untrack(() => {
			const v = sync.next(q, qInput, box?.isPending() ?? false);
			if (v !== null) qInput = v;
		});
	});
	beforeNavigate((nav) => {
		if (nav.type === 'goto') return;
		box?.cancel();
		sync.reset();
		// 뒤로·앞으로·링크: 기다리던 선택을 버리고 URL(load 결과)을 따른다.
		clearPending();
	});

	// ——— 필터·보기 즉시 반응 ———
	// 칩·토글·종목의 선택 표시는 서버 load를 기다리지 않는다. 누른 값(pending)을 먼저 보이고,
	// 다음 누름도 서버가 확정한 data.query가 아니라 지금 보이는 값(shown) 위에 쌓는다(연속 탭에서 앞 선택이 사라지지 않게).
	// 이동이 끝나면(성공·실패·대체) pending을 비워 data.query를 따른다.
	let pending = $state<Partial<JournalQuery> | null>(null);
	let navFailed = $state<{ next: Partial<JournalQuery>; replace: boolean } | null>(null);
	let shown = $derived<JournalQuery>({ ...data.query, ...pending });
	/** 목록을 다시 받는 중이고 BUSY_AFTER_MS를 넘겼다(보조기술 알림·쪽 이동 막기만. t527: 눈에 보이는 로딩 표시는 NavStage 카드 하나) */
	let slow = $state(false);
	let seq = 0;
	let slowTimer: ReturnType<typeof setTimeout> | undefined;
	function clearPending() {
		seq += 1;
		pending = null;
		slow = false;
		clearTimeout(slowTimer);
	}
	$effect(() => () => clearTimeout(slowTimer));

	function navigate(next: Partial<JournalQuery>, replace = false) {
		box?.cancel();
		if (next.q !== undefined) qInput = next.q;
		const q = next.q ?? qInput;
		const merged = { ...shown, ...next, q };
		const search = journalSearch(merged);
		const done = () => sync.settled(q);
		sync.sent(q);
		const nav = gotoListSearch(base, search, replace);
		if (!nav) {
			done();
			clearPending();
			return;
		}
		const my = ++seq;
		pending = { type: merged.type, ticker: merged.ticker, view: merged.view };
		clearTimeout(slowTimer);
		slowTimer = setTimeout(() => {
			if (my === seq) slow = true;
		}, BUSY_AFTER_MS);
		const settle = () => {
			done();
			if (my === seq) clearPending();
		};
		navFailed = null;
		nav.then(settle, () => {
			// t484: 실패하면 목록 칸 안에 오류 + 다시 시도
			if (my === seq) navFailed = { next, replace };
			settle();
		});
	}

	let tickerOptions = $derived(
		[
			...data.instruments.filter((i) => !i.archived).map((i) => i.ticker),
			...items.flatMap((r) => r.tickers),
			data.query.ticker,
			shown.ticker
		].filter((t, i, all) => t !== '' && all.indexOf(t) === i)
	);
	// 종목 필터: 값(URL ?ticker=)은 코드, 글자는 이름(보관 종목 포함 instruments에서, 없으면 코드)
	let names = $derived(tickerNameMap(data.instruments));
	let tickerChoices = $derived(tickerSelectOptions(tickerOptions, names));
	let filtered = $derived(Boolean(data.query.q || data.query.type || data.query.ticker));

	// ——— 상세(shallow routing) ———
	/** page.state가 있으면(우리가 pushState로 연 경우) 그것, 없으면 서버가 렌더한 `/journal/[id]` */
	let selectedId = $derived(
		page.state.journalId !== undefined ? page.state.journalId : (data.selected?.id ?? null)
	);
	let selected = $derived(
		selectedId
			? (items.find((i) => i.id === selectedId) ??
					(data.selected?.id === selectedId ? data.selected : null))
			: null
	);
	let nb = $derived(neighbors(items, selectedId));
	let position = $derived(nb.index >= 0 ? `${nb.index + 1} / ${items.length}` : null);
	let selectedReport = $derived(
		selected?.report_id ? (data.reports.find((r) => r.id === selected?.report_id) ?? null) : null
	);

	/** 시트가 닫히는 동안(inert) 꼬리가 비어 줄어들지 않게 마지막으로 열렸던 항목을 유지 */
	let footItem = $state<JournalItem | null>(null);
	let panelBody = $state<HTMLDivElement>();
	// t485: 다른 일지로 옮기면 패널 본문을 맨 위로
	$effect(() => {
		void selected?.id;
		if (panelBody) panelBody.scrollTop = 0;
	});
	$effect(() => {
		if (selected) footItem = selected;
	});

	/** 목록 쿼리(현재 URL의 search 그대로 — 상세 URL도 같은 쿼리를 싣는다) */
	const currentSearch = () => page.url.search;

	// 아래 shallow routing 경로는 모두 resolve()로 만든 base에 현재 쿼리만 붙인다.
	/* eslint-disable svelte/no-navigation-without-resolve */
	function open(id: string) {
		const href = detailPath(base, id, currentSearch());
		if (selectedId && page.state.journalId)
			replaceState(href, { journalId: id, journalFromList: page.state.journalFromList === true });
		else pushState(href, { journalId: id, journalFromList: true });
	}

	function move(id: string | null) {
		if (!id) return;
		replaceState(detailPath(base, id, currentSearch()), {
			journalId: id,
			journalFromList: page.state.journalFromList === true
		});
	}

	function close() {
		if (page.state.journalFromList === true) {
			// 목록에서 pushState로 연 상세: 뒤로 가기와 같다.
			history.back();
			return;
		}
		// 직접 진입(`/journal/[id]`): 목록 URL로 바꾸고 상세만 닫는다.
		pushState(`${base}${currentSearch()}`, { journalId: null });
	}
	/* eslint-enable svelte/no-navigation-without-resolve */

	// ——— 작성·수정 ———
	// §29 크기 한도: 일지 쓰기·수정 폼은 처음 열 때 받는 청크(첫 화면 뒤 유휴 시간에 미리 받는다, PPMB-52와 같은 방식)
	const formChunk = lazyImport(() => import('./JournalForm.svelte'));
	type FormC = (typeof import('./JournalForm.svelte'))['default'];
	let FormView = $state<FormC | null>(null);
	onMount(() => idleImport(() => formChunk.load({ silent: true })));
	let formOpen = $state(false);
	$effect(() => {
		if (formOpen && !FormView)
			formChunk.load().then(
				(m) => (FormView = m.default),
				() => {
					formOpen = false;
					notifyChunkFailed('일지 화면을 불러오지 못했어요. 새로고침해 주세요.');
				}
			);
	});
	let formItem = $state<JournalItem | null>(null);
	let formKey = $state(0);
	let formBusy = $state(false);
	const FORM_ID = 'journal-edit-form';
	/** PPMB-49: 1024px 이상이면 넓은 시트 + 참고 자료 오른쪽 칼럼(열 때 한 번 정한다) */
	let formWide = $state(false);
	function openForm(item: JournalItem | null) {
		formWide = pc.current;
		formItem = item;
		formKey += 1;
		formOpen = true;
	}
	async function onsaved(r: { id: string; trade: boolean; created: boolean }) {
		formOpen = false;
		toast.show(r.trade ? JOURNAL_SAVED_TRADE_NOTICE : JOURNAL_SAVED_NOTICE, { tone: 'ok' });
		await invalidateAll();
	}

	// ——— 보관(기존 ?/archive, 확인 시트) ———
	let archiveTarget = $state<JournalItem | null>(null);
	let archiving = $state(false);
	async function confirmArchive() {
		const target = archiveTarget;
		if (!target || archiving) return;
		archiving = true;
		const body = new FormData();
		body.set('id', target.id);
		body.set('table', 'journal_entries');
		let ok: boolean;
		try {
			const res = await fetch(`${base}?/archive`, {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			ok = deserialize(await res.text()).type === 'success';
		} catch {
			ok = false;
		}
		archiving = false;
		archiveTarget = null;
		if (!ok) {
			toast.show('보관하지 못했어요. 잠시 후 다시 시도해 주세요.', { tone: 'err' });
			return;
		}
		toast.show('보관했어요 · 보관함에서 다시 꺼낼 수 있어요', { tone: 'ok' });
		// 상세를 닫고 목록을 다시 읽는다(경로는 resolve로 만든 base + 현재 쿼리).
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		await goto(`${base}${currentSearch()}`, {
			invalidateAll: true,
			noScroll: true,
			replaceState: true
		});
	}

	function pageHref(p: number): string {
		return `${base}${journalSearch(data.query, { page: p })}`;
	}
	// B16: 쪽 링크로 간 이동만 끝난 뒤 목록 시작으로(SvelteKit 기본의 '페이지 맨 위' 대신, data-sveltekit-noscroll).
	// 필터·검색으로 쪽이 1로 돌아가는 이동은 그대로 둔다.
	let listEl = $state<HTMLDivElement>();
	let pagerTo: string | null = null;
	function pagerClick(p: number) {
		pagerTo = searchOf(pageHref(p));
	}
	afterNavigate((nav) => {
		if (pagerTo !== null && nav.to?.url.search === pagerTo && listEl) revealListTop(listEl);
		pagerTo = null;
	});

	let countText = $derived(
		`${data.journal.total}건` +
			(data.journal.totalPages > 1 ? ` · ${data.journal.page}/${data.journal.totalPages}쪽` : '')
	);

	// t487: 필터 줄이 스크롤로 사라지면 위에 뜨는 컨텍스트 칩(같은 navigate로 바꾼다)
	let toolbarEl = $state<HTMLDivElement>();
	let chipGroups = $derived<ChipGroup[]>([
		{
			label: '보기',
			options: VIEW_OPTIONS.map((o) => ({
				id: o.value,
				label: o.label,
				active: shown.view === o.value,
				onpick: () => navigate({ view: o.value })
			}))
		},
		{
			label: '구분',
			options: [
				{ id: 'all', label: '전체', active: !shown.type, onpick: () => navigate({ type: '' }) },
				...JOURNAL_TYPES.map((t) => ({
					id: t,
					label: JOURNAL_TYPE_LABEL[t],
					active: shown.type === t,
					onpick: () => navigate({ type: t })
				}))
			]
		},
		{
			label: '종목',
			options: [
				{
					id: 'all',
					label: '모든 종목',
					active: !shown.ticker,
					onpick: () => navigate({ ticker: '' })
				},
				...tickerChoices.map((o) => ({
					id: o.value,
					label: o.label,
					active: shown.ticker === o.value,
					onpick: () => navigate({ ticker: o.value })
				}))
			]
		}
	]);
	const uid = $props.id();
	const chipFormId = `${uid}-type-form`;
	let typeItems = $derived([
		{
			id: '',
			label: '전체',
			count: data.kindCountsOk ? data.kindCounts.all : undefined
		},
		...JOURNAL_TYPES.map((t) => ({
			id: t,
			label: JOURNAL_TYPE_LABEL[t],
			count: data.kindCountsOk ? data.kindCounts[t] : undefined
		}))
	]);
	function pickType(e: MouseEvent | undefined, t: JournalQuery['type']) {
		e?.preventDefault();
		navigate({ type: t });
	}
</script>

{#snippet keep(names: ('type' | 'ticker' | 'view' | 'q')[])}
	<!-- 하이드레이션 전 폼 전송용: 지금 값이 있는 나머지 조건만 싣는다(빈 값은 disabled라 주소에 안 붙음) -->
	{#each names as n (n)}
		{@const v = n === 'q' ? data.query.q : shown[n]}
		<input type="hidden" name={n} value={v} disabled={!v || (n === 'view' && v === 'tl')} />
	{/each}
{/snippet}

<svelte:head><title>매매일지 · MO_WA</title></svelte:head>

<ContextChip watch={toolbarEl} groups={chipGroups} label="매매일지 보기" />

<div class="toolbar" bind:this={toolbarEl}>
	<div class="row">
		<div class="grow">
			<SearchBox
				bind:this={box}
				bind:value={qInput}
				label="일지 검색"
				placeholder="제목·메모·복기 검색"
				debounce={SEARCH_DEBOUNCE_MS}
				oninput={(v) => navigate({ q: v }, true)}
			/>
		</div>
		<!-- 칩·토글은 하이드레이션 전에도 동작하도록 GET 폼(같은 주소 ?…)의 submit이다. 붙은 뒤에는 클라이언트 이동만 한다.
		     종목(PPMB-48)은 요약 버튼 + 선택 창(취소·적용)이라 붙은 뒤에만 바꿀 수 있다(다른 폼은 지금 종목을 숨은 칸으로 싣는다). -->
		<div class="tkp">
			<FilterSelect
				label="종목"
				options={[
					{ id: '', label: '모든 종목' },
					...tickerChoices.map((o) => ({ id: o.value, label: o.label }))
				]}
				value={shown.ticker}
				onapply={(v) => navigate({ ticker: v })}
				testid="journal-ticker"
			/>
		</div>
		<form class="ctl" method="GET" action={base}>
			<SegmentedControl
				ariaLabel="보기 방식"
				name="view"
				options={VIEW_OPTIONS}
				value={shown.view}
				onchange={(v) => navigate({ view: v })}
			/>
			{@render keep(['type', 'ticker', 'q'])}
		</form>
		<button
			type="button"
			class="btn-primary-m btn preset-filled-brand"
			onclick={() => openForm(null)}>일지 쓰기</button
		>
	</div>
	<form id={chipFormId} class="chips" data-testid="journal-chips" method="GET" action={base}>
		<OverflowChips
			label="구분 필터"
			fallback="scroll"
			form={chipFormId}
			name="type"
			items={typeItems}
			value={shown.type}
			onchange={(id, e) => pickType(e, id as JournalQuery['type'])}
		/>
		{@render keep(['ticker', 'view', 'q'])}
	</form>
	<p
		class="count"
		aria-live="polite"
		data-testid="journal-count"
		aria-busy={slow ? 'true' : undefined}
	>
		<span>{countText}</span>{#if slow}<span class="sr-only">목록을 불러오는 중</span>{/if}
	</p>
</div>

{#if data.auxError}
	<div class="aux">
		<Banner tone="warn">일부 정보(건수·종목·리포트 목록)를 불러오지 못했어요.</Banner>
	</div>
{/if}

<div class="split" class:with-panel={pc.current}>
	<div class="main" tabindex="-1" bind:this={listEl}>
		{#if navFailed}
			<ErrorState
				title="목록을 불러오지 못했어요"
				desc="네트워크 상태를 확인하고 다시 시도해 주세요."
				onretry={() => navFailed && navigate(navFailed.next, navFailed.replace)}
			/>
		{:else if data.error}
			<ErrorState desc="잠시 후 다시 시도해 주세요." />
		{:else if items.length === 0}
			<EmptyState
				title={filtered ? '조건에 맞는 일지가 없어요' : '아직 일지가 없어요'}
				desc={filtered ? '검색어나 필터를 바꿔 보세요.' : '‘일지 쓰기’로 첫 기록을 남겨 보세요.'}
			>
				{#snippet action()}
					{#if filtered}
						<button
							type="button"
							class="btn preset-outlined-surface-500"
							onclick={() => navigate({ q: '', type: '', ticker: '' })}>필터 초기화</button
						>
					{/if}
				{/snippet}
			</EmptyState>
		{:else if shown.view === 'tb'}
			<div class="mw-panel-in"><JournalTable {items} {names} onopen={open} /></div>
		{:else}
			<div class="mw-panel-in">
				<JournalTimeline {items} {selectedId} {names} onopen={open} />
			</div>
		{/if}

		<!-- t491: 쪽 이동 줄은 목록과 한 묶음 — 새 목록을 기다리는 동안(진행 표시·오류)엔 숨기고, 목록이 그려질 때 같이 나타난다 -->
		{#if data.journal.totalPages > 1 && !slow && !navFailed}
			<!-- eslint-disable svelte/no-navigation-without-resolve -- 쪽 링크는 resolve('/journal') + 쿼리(pageHref) -->
			<nav class="pager mw-panel-in" aria-label="쪽 이동" data-testid="journal-pager">
				{#if data.journal.page > 1}
					<a
						href={pageHref(data.journal.page - 1)}
						class="btn preset-outlined-surface-500"
						data-sveltekit-noscroll
						onclick={() => pagerClick(data.journal.page - 1)}>‹ 이전 쪽</a
					>
				{/if}
				<span class="num">{data.journal.page} / {data.journal.totalPages}</span>
				{#if data.journal.page < data.journal.totalPages}
					<a
						href={pageHref(data.journal.page + 1)}
						class="btn preset-outlined-surface-500"
						data-sveltekit-noscroll
						onclick={() => pagerClick(data.journal.page + 1)}>다음 쪽 ›</a
					>
				{/if}
			</nav>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/if}
	</div>

	{#if pc.current}
		<aside class="panel" aria-label="일지 상세" data-testid="journal-panel">
			{#if selected}
				<div class="pbody" bind:this={panelBody}>
					<JournalDetail
						item={selected}
						report={selectedReport}
						{position}
						prev={nb.prev}
						next={nb.next}
						onprev={() => move(nb.prev)}
						onnext={() => move(nb.next)}
						onedit={() => openForm(selected)}
						onarchive={() => (archiveTarget = selected)}
						navInBody={false}
						{names}
					/>
					<button
						type="button"
						class="close btn text-muted btn-sm hover:preset-tonal"
						onclick={close}>닫기</button
					>
				</div>
				<!-- t485: 이전·다음·위치는 패널 아래 고정(위 구분선), 본문만 스크롤 -->
				<div class="pfoot">
					<JournalNav
						{position}
						prev={nb.prev}
						next={nb.next}
						onprev={() => move(nb.prev)}
						onnext={() => move(nb.next)}
					/>
				</div>
			{:else}
				<div class="pbody">
					<p class="muted np">일지를 고르면 여기에 자세히 보여요.</p>
					<!-- t508 빈 옆 패널: 기록 흐름 안내(PC에서만 불러온다) -->
					{#await import('$lib/components/flow/FlowSteps.svelte') then { default: FlowSteps }}
						<p class="ft">매매 기록은 이렇게 쌓여요</p>
						<FlowSteps label="매매 기록 흐름" testid="journal-flow" vertical steps={FLOW} />
					{/await}
				</div>
			{/if}
		</aside>
	{/if}
</div>

{#if !pc.current}
	<Sheet
		open={selected != null}
		onclose={close}
		variant="full"
		title="일지 상세"
		backLabel="목록으로"
		tocKind="panel"
		resetKey={selected?.id}
	>
		{#if selected}
			<JournalDetail
				item={selected}
				report={selectedReport}
				{position}
				prev={nb.prev}
				next={nb.next}
				onprev={() => move(nb.prev)}
				onnext={() => move(nb.next)}
				onedit={() => openForm(selected)}
				onarchive={() => (archiveTarget = selected)}
				actions={false}
				navInBody={false}
				{names}
			/>
		{/if}
		{#snippet footer()}
			<!-- t485: 이전·다음·위치는 본문 아래 고정 칸(위 구분선). 수정·보관은 그 아래 꼬리(DS v1.7.7). -->
			{#if footItem}
				<div class="sfnav">
					<JournalNav
						{position}
						prev={nb.prev}
						next={nb.next}
						onprev={() => move(nb.prev)}
						onnext={() => move(nb.next)}
					/>
				</div>
				<button
					type="button"
					class="btn preset-outlined-surface-500"
					onclick={() => openForm(selected)}>수정</button
				>
				<button
					type="button"
					class="btn preset-outlined-surface-500"
					onclick={() => (archiveTarget = selected)}>보관</button
				>
			{/if}
		{/snippet}
	</Sheet>
{/if}

<Sheet
	open={formOpen}
	onclose={() => (formOpen = false)}
	variant="bottom"
	size="wide"
	title={formItem ? '일지 수정' : '일지 쓰기'}
>
	{#if formOpen && FormView}
		{#key formKey}
			<FormView
				item={formItem}
				instruments={data.instruments}
				reports={data.reports}
				today={kstToday()}
				{onsaved}
				formId={FORM_ID}
				bind:busy={formBusy}
				wide={formWide}
			/>
		{/key}
	{:else if formOpen}
		<!-- L-2: 폼 청크가 오기 전에 빈 시트로 보이지 않게 폼 모양 뼈대를 보인다(저장은 그동안 막힘) -->
		<div class="form-skel" data-testid="journal-form-skeleton">
			<LoadingShimmer height="56px" label="일지 화면 불러오는 중" />
			<LoadingShimmer height="56px" label="일지 화면 불러오는 중" />
			<LoadingShimmer height="120px" label="일지 화면 불러오는 중" />
		</div>
	{/if}
	{#snippet footer()}
		<!-- 취소·저장은 공통 셸 꼬리(본문만 스크롤, 꼬리 고정). 저장은 form 속성으로 본문의 폼을 보낸다. -->
		<button type="button" class="btn preset-outlined-surface-500" onclick={() => (formOpen = false)}
			>취소</button
		>
		<button
			type="submit"
			form={FORM_ID}
			class="btn-primary-m btn preset-filled-brand"
			disabled={!FormView}
			aria-disabled={formBusy ? 'true' : undefined}>{formItem ? '수정 저장' : '저장'}</button
		>
	{/snippet}
</Sheet>

<Sheet
	open={archiveTarget != null}
	onclose={() => (archiveTarget = null)}
	variant="center"
	title="일지를 보관할까요?"
>
	<p class="confirm">
		‘{archiveTarget?.title ?? ''}’을(를) 목록에서 내려요. 지우지 않고 보관함에 남아서 다시 꺼낼 수
		있어요.
	</p>
	{#snippet footer()}
		<button
			type="button"
			class="btn preset-outlined-surface-500"
			onclick={() => (archiveTarget = null)}>취소</button
		>
		<button
			type="button"
			class="btn-primary-m btn preset-filled-brand"
			data-action="journal-archive-confirm"
			aria-disabled={archiving ? 'true' : undefined}
			onclick={confirmArchive}>보관하기</button
		>
	{/snippet}
</Sheet>

<style>
	.form-skel {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 4px 0;
	}
	.toolbar {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-bottom: 16px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}
	.grow {
		flex: 1 1 200px;
		min-width: 0;
	}
	/* §29: 구분 칩 줄은 OverflowChips(한 줄 + 더보기). 폼은 줄 폭만 준다 */
	.chips {
		min-width: 0;
	}
	.count {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		min-height: 1.25rem;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.ctl {
		display: contents;
	}
	/* 종목 필터(PPMB-48 요약 알약): 가장 긴 이름으로 늘어나지 않게(묶음 5 r1 Nit-2) */
	.tkp {
		display: flex;
		min-width: 0;
		max-width: 14rem;
	}
	.aux {
		margin-bottom: 12px;
	}
	.split {
		display: block;
	}
	.split.with-panel {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 400px;
		gap: 16px;
		align-items: start;
	}
	.main {
		min-width: 0;
	}
	.main:focus {
		outline: none;
	}
	@media (min-width: 1600px) {
		.split.with-panel {
			grid-template-columns: minmax(0, 1fr) 480px;
		}
	}
	.panel {
		position: sticky;
		top: 16px;
		max-height: calc(100dvh - 32px);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--mw-card-bg);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		box-shadow: var(--mw-card-sh);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.np {
		margin-bottom: 16px;
	}
	.ft {
		margin-bottom: 8px;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-muted);
	}
	/* t485: 본문만 스크롤, 이전·다음 줄은 아래 고정 + 위 1px 구분선 */
	.pbody {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 16px;
	}
	.pfoot {
		flex: none;
		padding: 8px 12px;
		border-top: 1px solid var(--color-line);
		background: transparent;
	}
	.sfnav {
		flex: 0 0 calc(100% + 32px);
		margin: -12px -16px 4px;
		padding: 8px 12px;
		border-top: 1px solid var(--color-line);
		border-bottom: 1px solid var(--color-line);
	}
	.panel .close {
		margin-top: 8px;
	}
	.muted {
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.pager {
		display: flex;
		justify-content: center;
		align-items: center;
		gap: 12px;
		margin-top: 16px;
	}
	.confirm {
		margin: 0;
		line-height: 1.6rem;
	}
</style>
