<script lang="ts">
	/**
	 * FE-06 일지 작성·수정 폼(사용자). 서버 액션 `/journal?/create`·`?/update`로 보낸다.
	 * PPMB-49 재배치: 판단하는 순서대로 ① 무엇을(구분 칩) → ② 어떤 종목 → ③ 참고 자료(종목을 고르면 서버에서 받음)
	 *   → ④ 얼마에 얼마나(매수·매도일 때만 강조, 금액 자동 표시) → ⑤ 왜(제목·메모, 구분별 예시) → ⑥ 기록 정보(날짜·상태·연결).
	 *   PC(시트가 넓을 때)는 참고 자료를 오른쪽 칼럼에 둔다. **저장 데이터 모양은 그대로**(같은 FormData 키·같은 검사).
	 * - 화면과 서버가 같은 validateJournalForm을 쓴다. 오류는 aria-describedby로 입력에 잇는다.
	 *   규칙 번호는 일반 화면에 보이지 않고(용어집 v1.3) `data-rule`로만 싣는다.
	 * - buy/sell: 종목·가격·수량·통화 필수. 그 밖은 종목 선택 + 함께 본 종목(tickers[], instruments 코드만).
	 * - 통화 기본값은 종목 시장 통화. 다르면 주의만 보인다(저장은 됨).
	 * - 종목·날짜는 공통 선택 창(PPMB-48 picker: 요약 표시 + 꼬리 취소·적용)과 커스텀 달력. 전체 저장은 시트 꼬리의 저장 버튼.
	 * - 리포트 연결: 고른 종목이 든 최근 리포트 몇 개만 추천하고 하나(또는 연결 안 함)를 고른다(전체 목록 나열 없음).
	 * - 참고 자료는 읽기 전용. 가격 [넣기]를 누를 때만 가격 칸에 넣고, 보유 기록은 바꾸지 않는다.
	 * - 모바일 입력 16px(iOS 확대 방지).
	 */
	import { uniqueValues } from '$lib/format/unique';
	import { deserialize } from '$app/forms';
	import { resolve } from '$app/paths';
	import { untrack, type Component } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import {
		JOURNAL_CURRENCIES,
		JOURNAL_TITLE_MAX,
		emptyJournalForm,
		firstIssueByField,
		isTradeKind,
		journalFormFromItem,
		marketCurrency,
		qtyStep,
		validateJournalForm,
		type FormIssue,
		type JournalField,
		type JournalFormInput
	} from '$lib/journal/form';
	import {
		JOURNAL_STATE_LABEL,
		JOURNAL_STATES,
		dotDate,
		type InstrumentOption,
		type JournalItem,
		type ReportOption
	} from '$lib/journal/view';
	import { KIND_GUIDE, KIND_PLACEHOLDER, type JournalRef, type RefReport } from '$lib/journal/ref';
	import { createRefLoader } from '$lib/journal/refClient';
	import { JOURNAL_TYPE_LABEL, JOURNAL_TYPES, type JournalType } from '$lib/routing/listQuery';
	import { tickerDisplay, tickerNameMap } from '$lib/stocks/tickerLabel';
	import { formatMoney } from '$lib/format/money';
	import FilterSelect from '$lib/components/ui/picker/FilterSelect.svelte';
	import FilterDate from '$lib/components/ui/picker/FilterDate.svelte';
	import { addDays } from '$lib/components/ui/picker/calendar';
	import TabLoading from '$lib/components/ui/TabLoading.svelte';

	let {
		item = null,
		instruments,
		reports,
		today,
		onsaved,
		formId,
		busy = $bindable(false),
		wide = false
	}: {
		/** 수정할 행. 없으면 새로 쓰기 */
		item?: JournalItem | null;
		instruments: InstrumentOption[];
		/** 이미 연결된 리포트 이름 찾기용(목록으로 보이지 않는다) */
		reports: ReportOption[];
		today: string;
		onsaved: (r: { id: string; trade: boolean; created: boolean }) => void;
		/**
		 * 폼 id. 취소·저장 버튼은 이 폼 안이 아니라 모달 공통 셸의 꼬리(Sheet footer)에 두고 `form={formId}`로 잇는다
		 * (DS 모달 규칙: 본문만 스크롤, 꼬리는 고정 — 본문 안 sticky 꼬리는 본문 아래 여백으로 내용이 비쳐 보였다).
		 */
		formId: string;
		/** 보내는 중(꼬리의 저장 버튼 aria-disabled용) */
		busy?: boolean;
		/** 시트가 넓을 때(PC) 참고 자료를 오른쪽 칼럼에 */
		wide?: boolean;
	} = $props();

	const uid = $props.id();
	// 함께 본 종목 칩은 이름(+작은 코드). 전송 값(tickers[])은 코드 그대로.
	let names = $derived(tickerNameMap(instruments));
	const initial = untrack(() => (item ? journalFormFromItem(item) : emptyJournalForm(today)));
	let v = $state<JournalFormInput>(initial);
	// PPMB-50: 날짜 고르기 끝 — 계획은 1년 뒤까지, 그 밖은 오늘까지(이미 저장된 미래 날짜는 그대로 고를 수 있게)
	let dateMax = $derived.by(() => {
		const cap = v.kind === 'plan' ? addDays(today, 365) : today;
		return v.entry_date > cap ? v.entry_date : cap;
	});
	let futureDate = $derived(v.entry_date > today);
	const clientRef = untrack(() =>
		item ? '' : typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : ''
	);
	let tried = $state(false);
	let serverIssues = $state<FormIssue[]>([]);
	let serverMessage = $state('');

	let editingInstrumentId = untrack(() => item?.instrument_id ?? null);
	/** 새로 고를 수 있는 종목: 보관되지 않은 것 + 이 행이 이미 가리키던 종목 */
	let choosable = $derived(instruments.filter((i) => !i.archived || i.id === editingInstrumentId));
	let trade = $derived(isTradeKind(v.kind));
	let kind = $derived(
		(JOURNAL_TYPES as readonly string[]).includes(v.kind) ? (v.kind as JournalType) : 'thought'
	);
	let instrument = $derived(instruments.find((i) => i.id === v.instrument_id) ?? null);
	let check = $derived(validateJournalForm(v, instruments));
	let issues = $derived(
		firstIssueByField([...(tried && !check.ok ? check.errors : []), ...serverIssues])
	);
	let warnings = $derived(firstIssueByField(check.warnings));
	let tickerChoices = $derived(
		choosable.filter((i) => !v.tickers.includes(i.ticker) && i.id !== v.instrument_id)
	);
	let instrumentOptions = $derived([
		{ id: '', label: trade ? '종목을 골라 주세요' : '선택 안 함' },
		...choosable.map((i) => ({ id: i.id, label: `${i.name} (${i.ticker})` }))
	]);
	let tickerOptions = $derived([
		{ id: '', label: '종목 추가' },
		...tickerChoices.map((i) => ({ id: i.ticker, label: `${i.name} (${i.ticker})` }))
	]);

	/** 통화를 화면이 종목 시장 통화로 넣었는지(사용자가 직접 고르면 false — 종목을 바꿔도 그대로 둔다) */
	let currencyAuto = $state(false);
	function setInstrument(id: string) {
		v.instrument_id = id;
		const cur = marketCurrency(instruments.find((i) => i.id === id)?.market);
		if (cur && (!v.currency || currencyAuto)) {
			v.currency = cur;
			currencyAuto = true;
		}
	}
	function setCurrency(c: string) {
		v.currency = c;
		currencyAuto = false;
	}
	function addTickerCode(t: string) {
		if (t && !v.tickers.includes(t)) v.tickers = [...v.tickers, t];
	}
	function removeTicker(t: string) {
		v.tickers = v.tickers.filter((x) => x !== t);
	}

	/* ---------- ③ 참고 자료(종목을 고를 때만 받는다, 패널 코드도 그때 받는다) ---------- */
	type PanelComp = Component<{
		ref: JournalRef;
		kind: JournalType;
		onpickprice: (p: number) => void;
		open?: boolean;
	}>;
	let Panel = $state<PanelComp | null>(null);
	let panelOpen = $state(untrack(() => wide));
	const loader = createRefLoader();
	let ref = $state<JournalRef | null>(null);
	let refStatus = $state<'idle' | 'loading' | 'ok' | 'error'>('idle');
	let refToken = 0;
	/** 지금까지 본 추천 리포트(종목을 바꿔도 고른 리포트 이름을 잃지 않게) */
	const seenReports = new SvelteMap<string, RefReport>();

	async function loadRef(id: string) {
		const my = ++refToken;
		if (!id) {
			ref = null;
			refStatus = 'idle';
			return;
		}
		const hit = loader.cached(id);
		if (hit && Panel) {
			ref = hit;
			refStatus = 'ok';
			return;
		}
		refStatus = 'loading';
		try {
			const [r, m] = await Promise.all([
				loader.load(id),
				Panel ? Promise.resolve(null) : import('./JournalRefPanel.svelte')
			]);
			if (m) Panel = m.default as unknown as PanelComp;
			if (my !== refToken) return;
			for (const x of r.reports) seenReports.set(x.id, x);
			ref = r;
			refStatus = 'ok';
		} catch {
			if (my === refToken) refStatus = 'error';
		}
	}
	$effect(() => {
		const id = v.instrument_id;
		untrack(() => void loadRef(id));
	});

	let pricedNote = $state('');
	function pickPrice(p: number) {
		v.price = String(p);
		if (!v.currency && ref?.instrument.currency) {
			v.currency = ref.instrument.currency;
			currencyAuto = true;
		}
		pricedNote = `가격 칸에 ${p.toLocaleString('ko-KR')}을 넣었어요`;
		priceOpen = true;
	}

	/* ---------- ④ 금액 ---------- */
	const num = (s: string | number | null | undefined) => {
		const t = String(s ?? '').replace(/[,\s]/g, '');
		return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
	};
	let amount = $derived.by(() => {
		const p = num(v.price);
		const q = num(v.qty);
		if (p == null || q == null || !(v.currency === 'KRW' || v.currency === 'USD')) return null;
		const f = formatMoney(p * q, v.currency, 'amount');
		return f.exact;
	});
	let priceOpen = $state(untrack(() => !!(v.price || v.qty)));

	/* ---------- ④-2 매도 평균 단가(B5 실현손익의 원천) ---------- */
	/** 지금 고른 종목·통화와 맞는 보유 평균 단가(없으면 null). 참고 자료가 아직 이전 종목 것이면 null */
	let holdingAvg = $derived.by(() => {
		if (!ref || ref.instrument.id !== v.instrument_id) return null;
		const h = ref.holding;
		if (!h || h.status !== 'holding' || !(h.avg_price != null && h.avg_price > 0)) return null;
		if (v.currency && h.currency !== v.currency) return null;
		return h.avg_price;
	});
	/**
	 * 화면이 넣은 평균 단가(문자열 그대로). B5 리뷰 M-2: 사용자가 손대지 않은 동안에는 종목·통화·구분이 바뀌면
	 * 새 보유 평균 단가로 다시 넣거나 비운다. 사용자가 칸에 입력하면(avgTouched) 그 뒤로는 건드리지 않는다.
	 */
	let avgAuto = $state<string | null>(null);
	let avgTouched = $state(false);
	const avgText = (n: number) => n.toLocaleString('ko-KR');
	const avgLabel = (n: number) => (v.currency === 'USD' ? `$${avgText(n)}` : `${avgText(n)}원`);
	let avgNote = $derived(
		avgAuto !== null && v.avg_price === avgAuto
			? `보유 평균 단가 ${avgLabel(Number(avgAuto))}을 넣었어요 · 바꿔도 돼요`
			: ''
	);
	// 새 매도 일지는 보유 평균 단가를 기본값으로 넣는다. 기존 일지를 고칠 때는 [넣기]로 넣은 값만 따라 바뀐다.
	$effect(() => {
		const want = kind === 'sell' ? holdingAvg : null;
		const cur = v.avg_price;
		untrack(() => {
			if (avgTouched || (item && avgAuto === null)) return;
			// B5 재리뷰 Nit: 넣어 둔 값이 (화면이 아닌) 사용자 때문에 달라졌으면 — 지움 포함, input 이벤트 순서와 무관하게 — 손댄 것으로 본다
			if (avgAuto !== null && cur !== avgAuto) {
				avgTouched = true;
				avgAuto = null;
				return;
			}
			const isAuto = avgAuto !== null && cur === avgAuto;
			if (!isAuto && cur !== '') return; // 처음부터 있던 값
			if (want == null) {
				if (isAuto) v.avg_price = '';
				avgAuto = null;
				return;
			}
			const next = String(want);
			if (cur !== next) v.avg_price = next;
			avgAuto = next;
		});
	});
	function fillAvg() {
		if (holdingAvg == null) return;
		v.avg_price = String(holdingAvg);
		avgAuto = v.avg_price;
		avgTouched = false;
	}

	/* ---------- ⑥ 리포트 연결(추천 몇 개 중 하나) ---------- */
	const REPORT_KIND: Record<string, string> = {
		equity_analysis: '기업분석',
		daily_brief: '데일리',
		weekly_report: '주간'
	};
	function reportKind(r: { kind: string; subtype?: string | null }) {
		if (r.subtype === 'buy_plan') return '매수 계획서';
		return REPORT_KIND[r.kind] ?? '리포트';
	}
	let suggestions = $derived(ref?.reports ?? []);
	let currentReport = $derived.by(() => {
		if (!v.report_id || suggestions.some((r) => r.id === v.report_id)) return null;
		const s = seenReports.get(v.report_id);
		if (s) return { title: s.title, date: s.report_date, kind: reportKind(s) };
		const o = reports.find((r) => r.id === v.report_id);
		return o
			? { title: o.title, date: o.report_date, kind: reportKind(o) }
			: { title: '지금 연결된 리포트', date: '', kind: '' };
	});
	let linkOpen = $state(untrack(() => !!(v.report_id || v.source_url || v.tickers.length)));

	const errId = (f: JournalField) => `${uid}-${f}-err`;
	const described = (f: JournalField) =>
		[issues[f] ? errId(f) : '', warnings[f] ? `${uid}-${f}-warn` : ''].filter(Boolean).join(' ') ||
		undefined;

	let formEl = $state<HTMLFormElement>();

	function focusField(f: JournalField) {
		if (f === 'price' || f === 'qty' || f === 'currency') priceOpen = true;
		if (f === 'report_id' || f === 'source_url' || f === 'tickers') linkOpen = true;
		requestAnimationFrame(() => {
			const box = formEl?.querySelector<HTMLElement>(`[data-field="${f}"]`);
			const el =
				formEl?.querySelector<HTMLElement>(`[name="${f}"]`) ??
				box?.querySelector<HTMLElement>('input, textarea, button[aria-checked="true"], button') ??
				null;
			el?.focus();
			(box ?? el)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
		});
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		tried = true;
		serverIssues = [];
		serverMessage = '';
		if (!check.ok) {
			const first = check.errors[0]?.field;
			if (first) focusField(first);
			return;
		}
		if (busy) return;
		busy = true;
		const body = new FormData();
		for (const [k, val] of Object.entries(v)) {
			if (k === 'tickers') continue;
			body.set(k, val == null ? '' : String(val));
		}
		for (const t of v.tickers) body.append('tickers', t);
		if (item) body.set('id', item.id);
		else if (clientRef) body.set('client_ref', clientRef);
		try {
			const res = await fetch(`${resolve('/journal')}?/${item ? 'update' : 'create'}`, {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await res.text());
			if (result.type === 'success') {
				const d = (result.data ?? {}) as { id?: unknown; trade?: unknown };
				onsaved({
					id: typeof d.id === 'string' ? d.id : (item?.id ?? ''),
					trade: d.trade === true,
					created: !item
				});
				return;
			}
			const d = (result.type === 'failure' ? (result.data ?? {}) : {}) as {
				issues?: unknown;
				message?: unknown;
			};
			serverIssues = Array.isArray(d.issues) ? (d.issues as FormIssue[]) : [];
			serverMessage =
				typeof d.message === 'string'
					? d.message
					: '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
		} catch {
			serverMessage = '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
		} finally {
			busy = false;
		}
	}

	let summary = $derived(
		serverMessage || (tried && !check.ok ? `확인할 항목 ${check.errors.length}개가 있어요.` : '')
	);
	let ph = $derived(KIND_PLACEHOLDER[kind]);

	function radioKeys(
		e: KeyboardEvent,
		list: readonly string[],
		cur: string,
		set: (x: string) => void
	) {
		const i = Math.max(0, list.indexOf(cur));
		let j = -1;
		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % list.length;
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + list.length) % list.length;
		else if (e.key === 'Home') j = 0;
		else if (e.key === 'End') j = list.length - 1;
		if (j < 0) return;
		e.preventDefault();
		set(list[j]);
		const g = (e.currentTarget as HTMLElement).closest('[role="radiogroup"]');
		requestAnimationFrame(() => g?.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus());
	}
</script>

{#snippet err(f: JournalField)}
	{#if issues[f]}<span class="err" id={errId(f)} data-rule={issues[f]?.rule}
			>{issues[f]?.message}</span
		>{/if}
	{#if warnings[f]}<span class="warn" id="{uid}-{f}-warn" data-rule={warnings[f]?.rule}
			>{warnings[f]?.message}</span
		>{/if}
{/snippet}

{#snippet radios(
	name: JournalField,
	label: string,
	list: readonly string[],
	labels: Record<string, string>,
	cur: string,
	set: (x: string) => void,
	size: 'lg' | 'md'
)}
	<div
		class="chips {size}"
		role="radiogroup"
		aria-label={label}
		aria-invalid={issues[name] ? 'true' : undefined}
		aria-describedby={described(name)}
		data-field={name}
	>
		{#each list as k (k)}
			<button
				type="button"
				role="radio"
				class="chip"
				aria-checked={cur === k}
				tabindex={cur === k || (!list.includes(cur) && k === list[0]) ? 0 : -1}
				data-value={k}
				onclick={() => set(k)}
				onkeydown={(e) => radioKeys(e, list, cur, set)}>{labels[k]}</button
			>
		{/each}
	</div>
{/snippet}

{#snippet refSlot()}
	{#if !v.instrument_id}
		<div class="ref-empty" data-testid="journal-ref-empty">
			<b>참고 자료</b>
			<p>
				종목을 고르면 보유·평균 단가, 계획한 가격대, 이 종목에 맞는 원칙과 최근 일지를 여기서 보여
				줘요.
			</p>
		</div>
	{:else if refStatus === 'loading' || (refStatus === 'ok' && !Panel)}
		<div class="ref-load"><TabLoading label="참고 자료 불러오는 중" minHeight="120px" /></div>
	{:else if refStatus === 'error'}
		<div class="ref-empty" role="alert">
			<b>참고 자료를 불러오지 못했어요</b>
			<button
				type="button"
				class="retry btn preset-outlined-surface-500"
				onclick={() => loadRef(v.instrument_id)}>다시 시도</button
			>
		</div>
	{:else if refStatus === 'ok' && ref && Panel}
		<Panel {ref} {kind} onpickprice={pickPrice} bind:open={panelOpen} />
	{/if}
{/snippet}

<form
	bind:this={formEl}
	id={formId}
	class="jform"
	class:wide
	data-testid="journal-form"
	novalidate
	onsubmit={submit}
	aria-describedby="{uid}-summary"
>
	<div class="main">
		<!-- ① 무엇을 -->
		<section class="step" aria-labelledby="{uid}-s1">
			<h3 class="sh" id="{uid}-s1">
				<span class="n num" aria-hidden="true">1</span>무엇을 기록하나요
			</h3>
			{@render radios(
				'kind',
				'구분',
				JOURNAL_TYPES,
				JOURNAL_TYPE_LABEL,
				v.kind,
				(k) => (v.kind = k),
				'lg'
			)}
			{@render err('kind')}
		</section>

		<!-- ② 어떤 종목 -->
		<section class="step" aria-labelledby="{uid}-s2">
			<h3 class="sh" id="{uid}-s2">
				<span class="n num" aria-hidden="true">2</span>어떤 종목인가요{#if trade}<span class="req"
						>필수</span
					>{:else}<span class="opt">선택</span>{/if}
			</h3>
			<div
				class="pick-full"
				data-field="instrument_id"
				data-invalid={issues.instrument_id ? 'true' : undefined}
				aria-describedby={described('instrument_id')}
			>
				<FilterSelect
					label="종목"
					title="종목 선택"
					options={instrumentOptions}
					value={v.instrument_id}
					onapply={setInstrument}
					testid="journal-instrument"
				/>
			</div>
			{@render err('instrument_id')}
		</section>

		{#if !wide}
			<!-- ③ 참고 자료(좁은 화면: 종목 바로 아래) -->
			<section class="step ref-step" aria-label="참고 자료">{@render refSlot()}</section>
		{/if}

		<!-- ④ 얼마에 얼마나 -->
		<section class="step" class:trade aria-labelledby="{uid}-s4">
			{#if trade}
				<h3 class="sh" id="{uid}-s4">
					<span class="n num" aria-hidden="true">3</span>얼마에, 얼마나<span class="req">필수</span>
				</h3>
			{:else}
				<button
					type="button"
					class="sh toggle"
					id="{uid}-s4"
					aria-expanded={priceOpen}
					onclick={() => (priceOpen = !priceOpen)}
					><span class="n num" aria-hidden="true">3</span>가격 기록<span class="opt">선택</span><svg
						class="chev"
						viewBox="0 0 16 16"
						width="14"
						height="14"
						aria-hidden="true"
						><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
					></button
				>
			{/if}
			{#if trade || priceOpen}
				<div class="money mw-panel-in">
					<div class="row2">
						<label class="field" data-field="price"
							>가격<input
								class="num input"
								name="price"
								inputmode="decimal"
								placeholder={ref?.quote
									? `현재가 ${ref.quote.close.toLocaleString('ko-KR')}`
									: '단가'}
								bind:value={v.price}
								aria-required={trade ? 'true' : undefined}
								aria-invalid={issues.price ? 'true' : undefined}
								aria-describedby={described('price')}
							/>{@render err('price')}</label
						>
						<label class="field" data-field="qty"
							>수량<input
								class="num input"
								name="qty"
								type="number"
								min="0"
								step={qtyStep(instrument?.asset_type)}
								inputmode="decimal"
								placeholder="주"
								bind:value={v.qty}
								aria-required={trade ? 'true' : undefined}
								aria-invalid={issues.qty ? 'true' : undefined}
								aria-describedby={described('qty')}
							/>{@render err('qty')}</label
						>
					</div>
					{#if kind === 'sell'}
						<div class="avgbox mw-panel-in">
							<label class="field" data-field="avg_price"
								><span class="lt">평균 단가<span class="opt">선택</span></span><input
									class="num input"
									name="avg_price"
									inputmode="decimal"
									placeholder="팔 때의 내 평균 단가"
									bind:value={v.avg_price}
									oninput={() => {
										avgTouched = true;
										avgAuto = null;
									}}
									aria-invalid={issues.avg_price ? 'true' : undefined}
									aria-describedby={described('avg_price')}
								/>{@render err('avg_price')}</label
							>
							{#if holdingAvg != null && v.avg_price !== String(holdingAvg)}
								<button type="button" class="avg-fill" onclick={fillAvg}
									>보유 평균 단가 {avgLabel(holdingAvg)} 넣기</button
								>
							{/if}
							{#if avgNote}<p class="noted" role="status">{avgNote}</p>{/if}
						</div>
					{/if}
					<div class="field">
						<span id="{uid}-cur">통화</span>
						{@render radios(
							'currency',
							'통화',
							JOURNAL_CURRENCIES,
							{ KRW: '원 (KRW)', USD: '달러 (USD)' },
							v.currency,
							setCurrency,
							'md'
						)}
						{@render err('currency')}
					</div>
					<p class="amount" aria-live="polite">
						<span>금액</span>
						{#if amount}<b class="num">{amount}</b><small>가격 × 수량</small>{:else}<small
								>가격·수량·통화를 넣으면 계산해요</small
							>{/if}
					</p>
					{#if pricedNote}<p class="noted" role="status">{pricedNote}</p>{/if}
					{#if trade}
						<p class="note">
							매수·매도 기록은 보유 기록을 바로 바꾸지 않아요. 포지션 반영은 변경 요청에서 해요.
						</p>
					{/if}
				</div>
			{/if}
		</section>

		<!-- ⑤ 왜 -->
		<section class="step" aria-labelledby="{uid}-s5">
			<h3 class="sh" id="{uid}-s5">
				<span class="n num" aria-hidden="true">4</span>왜 그렇게 판단했나요
			</h3>
			<p class="guide" data-testid="journal-guide"><b>이렇게 쓰면 좋아요</b> {KIND_GUIDE[kind]}</p>
			<label class="field" data-field="title"
				><span class="lt">제목<span class="req">필수</span></span><input
					class="input"
					name="title"
					maxlength={JOURNAL_TITLE_MAX}
					required
					placeholder={ph.title}
					bind:value={v.title}
					aria-invalid={issues.title ? 'true' : undefined}
					aria-describedby={described('title')}
				/>{@render err('title')}</label
			>
			<label class="field" data-field="memo_md"
				>메모·근거<textarea
					class="textarea"
					name="memo_md"
					rows="4"
					placeholder={ph.memo}
					bind:value={v.memo_md}
					aria-describedby={described('memo_md')}
				></textarea>{@render err('memo_md')}</label
			>
		</section>

		<!-- ⑥ 기록 정보 -->
		<section class="step meta" aria-labelledby="{uid}-s6">
			<h3 class="sh" id="{uid}-s6"><span class="n num" aria-hidden="true">5</span>기록 정보</h3>
			<div class="field" data-field="entry_date">
				<span>날짜</span>
				<div class="daterow">
					<FilterDate
						from={v.entry_date}
						range={false}
						max={dateMax}
						label="날짜"
						empty="날짜 선택"
						onapply={(d) => {
							if (d.from) v.entry_date = d.from;
						}}
						testid="journal-date"
					/>
					{#if v.entry_date !== today}
						<button type="button" class="today" onclick={() => (v.entry_date = today)}>오늘</button>
					{:else}
						<span class="istoday">오늘</span>
					{/if}
				</div>
				{#if futureDate && v.kind !== 'plan'}
					<p class="dnote" data-testid="journal-date-note">
						오늘 이후 날짜예요. 계획이 아니면 날짜를 확인해 주세요.
					</p>
				{:else if v.kind === 'plan'}
					<p class="dnote">계획은 1년 뒤 날짜까지 고를 수 있어요.</p>
				{/if}
				{@render err('entry_date')}
			</div>
			<div class="field">
				<span>상태</span>
				{@render radios(
					'state',
					'상태',
					JOURNAL_STATES,
					JOURNAL_STATE_LABEL,
					v.state,
					(s) => (v.state = s),
					'md'
				)}
				{@render err('state')}
			</div>

			<button
				type="button"
				class="sub-toggle"
				aria-expanded={linkOpen}
				onclick={() => (linkOpen = !linkOpen)}
				>연결 <span class="opt">리포트·함께 본 종목·출처, 선택</span><svg
					class="chev"
					viewBox="0 0 16 16"
					width="14"
					height="14"
					aria-hidden="true"
					><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" /></svg
				></button
			>
			{#if linkOpen}
				<div class="links mw-panel-in">
					<div class="field" data-field="report_id">
						<span id="{uid}-rep">리포트 연결 <small class="hint">하나만 골라요</small></span>
						<div
							class="reps"
							role="radiogroup"
							aria-labelledby="{uid}-rep"
							aria-describedby={described('report_id')}
						>
							<button
								type="button"
								role="radio"
								class="rep"
								aria-checked={v.report_id === ''}
								onclick={() => (v.report_id = '')}><b>연결 안 함</b></button
							>
							{#if currentReport}
								<button
									type="button"
									role="radio"
									class="rep"
									aria-checked={true}
									data-testid="journal-report-current"
									><span class="rk">{currentReport.kind || '지금 연결'}</span><b
										>{currentReport.title}</b
									>{#if currentReport.date}<small class="num">{dotDate(currentReport.date)}</small
										>{/if}</button
								>
							{/if}
							{#each suggestions as r (r.id)}
								<button
									type="button"
									role="radio"
									class="rep"
									aria-checked={v.report_id === r.id}
									data-testid="journal-report-option"
									onclick={() => (v.report_id = r.id)}
									><span class="rk">{reportKind(r)}</span><b>{r.title}</b><small class="num"
										>{dotDate(r.report_date)}</small
									></button
								>
							{/each}
						</div>
						<p class="hint">
							{#if !v.instrument_id}종목을 고르면 그 종목이 든 최근 리포트를 추천해요.{:else if refStatus === 'ok' && suggestions.length === 0}이
								종목이 든 리포트가 아직 없어요.{:else if refStatus === 'ok'}이 종목이 든 최근 리포트 {suggestions.length}개예요.{/if}
						</p>
						{@render err('report_id')}
					</div>
					{#if !trade}
						<div class="field" data-field="tickers">
							<span id="{uid}-tickers-label"
								>함께 본 종목 <small class="hint"
									>위 종목 말고 이 일지가 같이 다루는 종목(목록 필터에 함께 잡혀요)</small
								></span
							>
							{#if v.tickers.length > 0}
								<ul class="tchips" aria-labelledby="{uid}-tickers-label">
									{#each uniqueValues(v.tickers) as t (t)}
										{@const d = tickerDisplay(t, names)}
										<li>
											<span class="mw-chip" data-ticker={t}
												>{d.label}{#if d.code}<span class="chip-code num">{d.code}</span>{/if}</span
											><button
												type="button"
												class="x"
												aria-label="{d.label} 연결 빼기"
												onclick={() => removeTicker(t)}>×</button
											>
										</li>
									{/each}
								</ul>
							{/if}
							<div
								class="pick-inline"
								data-invalid={issues.tickers ? 'true' : undefined}
								aria-describedby={described('tickers')}
							>
								<FilterSelect
									label="함께 본 종목"
									title="함께 본 종목 추가"
									options={tickerOptions}
									value=""
									onapply={addTickerCode}
									testid="journal-tickers"
								/>
							</div>
							{@render err('tickers')}
						</div>
					{/if}
					<label class="field" data-field="source_url"
						>출처 주소<input
							class="input"
							name="source_url"
							type="url"
							inputmode="url"
							placeholder="https://"
							bind:value={v.source_url}
							aria-invalid={issues.source_url ? 'true' : undefined}
							aria-describedby={described('source_url')}
						/>{@render err('source_url')}</label
					>
				</div>
			{/if}
		</section>
		<p class="summary" id="{uid}-summary" role="status" aria-live="polite">{summary}</p>
	</div>
	{#if wide}
		<aside class="side" aria-label="참고 자료">{@render refSlot()}</aside>
	{/if}
</form>

<style>
	.jform {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.jform.wide {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(300px, 380px);
		gap: 24px;
		align-items: start;
	}
	.main {
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-width: 0;
	}
	.side {
		position: sticky;
		top: 0;
		min-width: 0;
	}
	.step {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}
	.step.trade .money {
		padding: 14px;
		border-radius: var(--radius-lg, 16px);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
	}
	.sh {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		font-size: var(--text-md, 1rem);
		font-weight: 700;
		color: var(--color-text);
	}
	.n {
		display: inline-grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--color-surface-3);
		color: var(--color-muted);
		font-size: var(--text-xs);
		font-weight: 700;
		flex: none;
	}
	.toggle,
	.sub-toggle {
		width: 100%;
		border: 0;
		background: transparent;
		padding: 0;
		min-height: 40px;
		text-align: left;
		cursor: pointer;
		font: inherit;
	}
	.sub-toggle {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
		border-top: 1px solid var(--color-line);
		padding-top: 10px;
	}
	.chev {
		margin-left: auto;
		color: var(--color-muted);
		transition: transform var(--mw-dur-2) var(--mw-ease-std);
	}
	[aria-expanded='true'] > .chev {
		transform: rotate(180deg);
	}
	.req,
	.opt {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-subtle);
	}
	.req {
		color: var(--color-emph);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-text);
		min-width: 0;
	}
	.lt {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
	}
	.avgbox {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
	}
	.avgbox .field {
		align-self: stretch;
	}
	.avg-fill {
		min-height: 32px;
		padding: 0 10px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.avg-fill:hover {
		background: var(--color-surface-2);
	}
	.row2 {
		display: grid;
		gap: 12px;
		grid-template-columns: 1fr 1fr;
	}
	/* 높이·테두리(링)·포커스·오류·모바일 16px는 Skeleton input + skeleton-overrides.css */
	.input,
	.textarea {
		width: 100%;
		font-weight: 400;
	}
	.textarea {
		min-height: 104px;
		resize: vertical;
	}
	/* 칩(라디오) */
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-height: 40px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 500;
		cursor: pointer;
	}
	.chips.lg .chip {
		min-height: 44px;
		padding: 0 18px;
		font-size: var(--text-base, 1rem);
	}
	.chip:hover {
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.chip[aria-checked='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip[aria-checked='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.chip:focus-visible,
	.rep:focus-visible,
	.today:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	[aria-invalid='true'].chips .chip {
		border-color: var(--color-up);
	}
	[data-invalid='true'] :global(.pt) {
		border-color: var(--color-up);
	}
	.pick-full :global(.pt) {
		width: 100%;
		min-height: 48px;
		border-radius: var(--radius-md, 12px);
		font-size: var(--text-base, 1rem);
	}
	.amount {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 10px;
		margin: 0;
		padding-top: 10px;
		border-top: 1px dashed var(--color-line);
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.amount b {
		font-size: var(--text-lg, 1.125rem);
		color: var(--color-emph);
	}
	.amount small {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.money {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.guide {
		margin: 0;
		padding: 10px 12px;
		border-radius: var(--radius-md, 12px);
		background: var(--color-surface-2);
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.guide b {
		color: var(--color-label);
		margin-right: 4px;
	}
	.daterow {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.today {
		min-height: 40px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line-strong);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.dnote {
		margin: 6px 0 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.istoday {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-emph);
	}
	.links {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.reps {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	/* PPMB-51: min-height(44)가 내용보다 크면 남는 높이가 늘어난 행 아래로 몰려 글자가 위에 붙었다(baseline + 행 늘림).
	   행을 내용 크기로 두고 가운데(align-content), 항목도 가운데(align-items) */
	.rep {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		align-content: center;
		gap: 8px;
		min-height: 44px;
		padding: 8px 12px;
		border-radius: var(--radius-md, 12px);
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-text);
		text-align: left;
		cursor: pointer;
		font-size: var(--text-sm);
	}
	.rep b {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rep:first-child {
		grid-template-columns: 1fr;
	}
	.rep[aria-checked='true'] {
		border-color: var(--color-accent);
		background: var(--color-accent-soft);
	}
	.rep[aria-checked='true'] b {
		color: var(--color-accent);
	}
	.rk {
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-label);
	}
	.rep small {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.hint {
		margin: 0;
		font-size: var(--text-xs);
		font-weight: 400;
		color: var(--color-subtle);
	}
	.err {
		color: var(--color-text);
		font-weight: 400;
	}
	.err::before {
		content: '✕ ';
		color: var(--color-up);
	}
	.warn {
		color: var(--color-warn);
		font-weight: 400;
	}
	.tchips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.tchips li {
		max-width: 100%;
		display: inline-flex;
		align-items: center;
		gap: 2px;
		border: 1px solid var(--color-line-strong);
		border-radius: 999px;
		padding-left: 10px;
	}
	.mw-chip {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 400;
	}
	.chip-code {
		margin-left: 4px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.x {
		min-width: 32px;
		min-height: 32px;
		border: 0;
		background: transparent;
		color: var(--color-muted);
		cursor: pointer;
	}
	.note,
	.noted,
	.summary {
		font-size: var(--text-sm);
		color: var(--color-muted);
		margin: 0;
	}
	.noted {
		color: var(--color-emph);
		font-weight: 600;
	}
	.summary:empty {
		display: none;
	}
	.ref-empty {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		padding: 14px;
		border-radius: var(--radius-lg, 16px);
		border: 1px dashed var(--color-line-strong);
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.ref-empty b {
		color: var(--color-text);
	}
	.ref-empty p {
		margin: 0;
	}
	.ref-load {
		border-radius: var(--radius-lg, 16px);
		background: var(--color-surface-2);
	}
	.retry {
		margin-top: 4px;
	}
	@media (max-width: 639px) {
		.chips.lg .chip {
			flex: 1 1 calc(33% - 8px);
			padding: 0 10px;
		}
	}
</style>
