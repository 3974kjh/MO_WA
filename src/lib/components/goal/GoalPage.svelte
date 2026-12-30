<script lang="ts">
	/**
	 * §35 목표 전략(/goal) — 카드 허브(/goal) ↔ 상세/신규(/goal?id=..., /goal?mode=new) 전환.
	 * 초기 청크: 허브 + 1단계 기본 입력 + 핵심 요약 + 저장 줄 + 확인창.
	 * 상세 지연 청크(goalDetailBundle): 고급 설정(첫 펼침 시) · 쌓인 기록 · 목표 상태 줄.
	 */
	import { onMount, tick, untrack, type Component } from 'svelte';
	import { afterNavigate, beforeNavigate, goto, pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { ArrowLeft, ChevronDown } from '@lucide/svelte';
	import Banner from '$lib/components/ui/Banner.svelte';
	import {
		defaultGoalForm,
		EMPTY_FORM,
		parseGoalForm,
		type GoalFormRaw,
		type GoalPreset
	} from '$lib/goal/form';
	import {
		isDefaultProtectionConfig,
		normalizeProtectionConfig,
		type ProtectionConfig
	} from '$lib/goal/glidePath';
	import {
		CHANGE_REASON_MAX,
		classifyPlanChange,
		isLocked,
		isValidChangeReason,
		nextQuarterStart
	} from '$lib/goal/lock';
	import { kstDateOf } from '$lib/goal/math';
	import { seriesKeyForHolding } from '$lib/goal/returnSeries';
	import { EMPTY_RULES, parseRules, type RulesRaw } from '$lib/goal/rules';
	import {
		checkPlanDraft,
		GOAL_STATUS_LABEL,
		GOAL_STATUS_ORDER,
		normalizePlanStatus,
		PLAN_MAX_INSTRUMENTS,
		type GoalPlanStatus,
		type PlanDraft,
		type SavedPlan,
		type SavedPlanState
	} from '$lib/goal/savedPlan';
	import { computeHistory } from '$lib/goal/sim/client';
	import type { HistoryRun } from '$lib/goal/sim/engine';
	import { fetchGoalSeries } from '$lib/goal/sim/fetchSeries';
	import type { GoalSeries, GoalSeriesState } from '$lib/goal/sim/plan';
	import type { ThesisItem, ThesisState } from '$lib/goal/thesis';
	import type { TickerCandidate } from '$lib/goal/tickerSearch';
	import { buildNewGoalSeed, hasCustomAdvancedValues, type HubPresetId } from '$lib/goal/uxPresets';
	import { buildGoalView, type HoldingChoice } from '$lib/goal/view';
	import {
		DEFAULT_WEIGHT_REGISTRY,
		isDefaultWeightConfig,
		normalizeWeightConfig,
		type FactorInputs,
		type WeightConfig,
		type WeightRegistry
	} from '$lib/goal/weights';
	import GoalBasicForm from './GoalBasicForm.svelte';
	import GoalHub from './GoalHub.svelte';
	import GoalSummaryCard from './GoalSummaryCard.svelte';
	import { GOAL_DISCLAIMER } from './copy';

	type ViewMode = 'hub' | 'new' | 'edit';

	let {
		holdings = [],
		holdingsError = null,
		series = { status: 'unavailable' },
		today = kstDateOf(new Date()),
		savedPlan = { status: 'unavailable' },
		savedPlans = [],
		planError = null,
		thesis = { status: 'unavailable' },
		factorInputs,
		useDefaults = false,
		initialView,
		initialOpenAdvanced = false
	}: {
		holdings?: readonly HoldingChoice[];
		holdingsError?: string | null;
		series?: GoalSeriesState;
		today?: string;
		savedPlan?: SavedPlanState;
		savedPlans?: readonly SavedPlan[];
		planError?: string | null;
		thesis?: ThesisState;
		factorInputs?: FactorInputs;
		useDefaults?: boolean;
		/** 단위 테스트용 초기 뷰(지정하지 않으면 URL 쿼리로 결정) */
		initialView?: ViewMode;
		initialOpenAdvanced?: boolean;
	} = $props();

	let plans = $state<SavedPlan[]>(
		untrack(() =>
			savedPlans.length > 0 ? [...savedPlans] : savedPlan.status === 'ready' ? [savedPlan.plan] : []
		)
	);
	let viewMode = $state<ViewMode>(untrack(() => initialView ?? 'hub'));
	let selectedPlanId = $state<string | null>(
		untrack(() => (initialView === 'edit' ? (plans[0]?.id ?? null) : null))
	);
	let missingNotice = $state<string | null>(null);
	let fromPresetNotice = $state(false);
	let initialYears = $state('');
	let isDefaultDraft = $state(false);
	let fromHub = $state(false);
	let hubScroll = $state(0);
	let lastHubTrigger: HTMLElement | null = null;
	let headingEl = $state<HTMLHeadingElement | null>(null);
	let backBtnEl = $state<HTMLButtonElement | null>(null);
	let advDetailsEl = $state<HTMLDetailsElement | null>(null);
	let dirtyDialogEl = $state<HTMLDialogElement | null>(null);
	let stayBtnEl = $state<HTMLButtonElement | null>(null);

	// 폼 상태
	let planTitle = $state('');
	let form = $state<GoalFormRaw>({ ...EMPTY_FORM });
	let committed = $state<GoalFormRaw>({ ...EMPTY_FORM });
	let rules = $state<RulesRaw>(copyRules(EMPTY_RULES));
	let aiIds = $state<string[]>([]);
	let weights = $state<WeightConfig>(normalizeWeightConfig(undefined));
	let weightRegistry = $state.raw<WeightRegistry>(DEFAULT_WEIGHT_REGISTRY);
	let protection = $state<ProtectionConfig>(normalizeProtectionConfig(undefined));
	let customHoldings = $state<HoldingChoice[]>([]);
	let baselineJson = $state('');

	// 저장·상태·피드백
	let saveBusy = $state(false);
	let saveFeedback = $state<string | null>(null);
	let saveErr = $state<string | null>(null);
	let liveMsg = $state('');
	let changeReason = $state('');
	let historyRefreshKey = $state(0);
	let thesisByPlan = $state<Record<string, ThesisItem[]>>({});

	// 지연 청크 (goalDetailBundle)
	let AdvancedComp = $state.raw<Component<Record<string, unknown>> | null>(null);
	let HistoryComp = $state.raw<Component<Record<string, unknown>> | null>(null);
	let StatusBarComp = $state.raw<Component<Record<string, unknown>> | null>(null);
	let detailChunkFailed = $state(false);
	let detailChunkLoading = false;
	let advOpen = $state(untrack(() => initialOpenAdvanced));

	// dirty 이탈 확인창
	let dirtyModalOpen = $state(false);
	let pendingNavUrl = $state<string | null>(null);
	let pendingBackToHub = $state(false);
	let bypassGuard = false;
	let dirtyModalFromPop = false;

	const available = $derived(savedPlan.status !== 'unavailable');
	const currentPlan = $derived<SavedPlan | null>(
		viewMode === 'edit' && selectedPlanId
			? (plans.find((x) => x.id === selectedPlanId) ?? null)
			: null
	);
	const allHoldings = $derived<HoldingChoice[]>([...holdings, ...customHoldings]);

	function copyRules(r: RulesRaw): RulesRaw {
		return { ...r, tiers: r.tiers.map((t) => ({ ...t })) };
	}

	function buildDraftObj(
		t: string,
		f: GoalFormRaw,
		r: RulesRaw,
		ai: string[],
		w: WeightConfig,
		pr: ProtectionConfig,
		hList: readonly HoldingChoice[]
	): PlanDraft {
		return {
			title: t,
			form: f,
			rules: r,
			instruments: [...hList]
				.sort(
					(a, b) =>
						Number(b.id === f.holdingId) - Number(a.id === f.holdingId) ||
						Number(ai.includes(b.id)) - Number(ai.includes(a.id))
				)
				.slice(0, PLAN_MAX_INSTRUMENTS)
				.map((h) => ({
					holdingId: h.id,
					name: h.name.slice(0, 80),
					ticker: h.ticker?.slice(0, 20) ?? null,
					currency: h.currency,
					aiExposed: ai.includes(h.id)
				})),
			...(isDefaultWeightConfig(w) ? {} : { weights: w }),
			...(isDefaultProtectionConfig(pr) ? {} : { protection: pr })
		};
	}

	const draft = $derived<PlanDraft>(
		buildDraftObj(planTitle, form, rules, aiIds, weights, protection, allHoldings)
	);
	const draftJson = $derived(JSON.stringify(draft));
	const dirty = $derived(viewMode !== 'hub' && baselineJson !== '' && draftJson !== baselineJson);

	// 수정이 다시 일어나면 이전 저장 완료 피드백을 지운다
	$effect(() => {
		if (dirty && saveFeedback) saveFeedback = null;
	});

	function loadDetailBundle() {
		if (AdvancedComp && HistoryComp && StatusBarComp) return;
		if (detailChunkLoading) return;
		detailChunkLoading = true;
		detailChunkFailed = false;
		import('./goalDetailBundle')
			.then((m) => {
				AdvancedComp = m.GoalAdvanced as Component<Record<string, unknown>>;
				HistoryComp = m.GoalHistory as Component<Record<string, unknown>>;
				StatusBarComp = m.GoalStatusBar as Component<Record<string, unknown>>;
			})
			.catch(() => {
				detailChunkFailed = true;
			})
			.finally(() => {
				detailChunkLoading = false;
			});
	}

	function seedFromPlan(p: SavedPlan) {
		const heldIds = new Set(holdings.map((h) => h.id));
		const nextCustom = p.instruments
			.filter((i) => !heldIds.has(i.holdingId))
			.map((i) => ({
				id: i.holdingId,
				name: i.name,
				ticker: i.ticker,
				currency: i.currency,
				valueKrw: null
			}));
		const nextForm = { ...p.form };
		const nextRules = copyRules(p.rules);
		const nextAi = p.instruments.filter((i) => i.aiExposed).map((i) => i.holdingId);
		const nextWeights = normalizeWeightConfig(p.weights);
		const nextProtection = normalizeProtectionConfig(p.protection);

		customHoldings = nextCustom;
		planTitle = p.title;
		form = nextForm;
		committed = { ...nextForm };
		rules = nextRules;
		aiIds = nextAi;
		weights = nextWeights;
		protection = nextProtection;
		isDefaultDraft = false;
		fromPresetNotice = false;
		initialYears = '';
		changeReason = '';
		saveErr = null;
		saveFeedback = null;
		advOpen = false;

		const snap = buildDraftObj(p.title, nextForm, nextRules, nextAi, nextWeights, nextProtection, [
			...holdings,
			...nextCustom
		]);
		baselineJson = JSON.stringify(snap);
		loadDetailBundle();
	}

	function seedForNew(presetParam: string | null | undefined) {
		const seed = buildNewGoalSeed(presetParam, today);
		customHoldings = [];
		planTitle = seed.title;
		form = { ...seed.form };
		committed = { ...seed.form };
		rules = copyRules(EMPTY_RULES);
		aiIds = [];
		weights = normalizeWeightConfig(undefined);
		protection = normalizeProtectionConfig(undefined);
		isDefaultDraft = seed.fromPreset;
		fromPresetNotice = seed.fromPreset;
		initialYears = seed.years;
		changeReason = '';
		saveErr = null;
		saveFeedback = null;
		advOpen = false;

		const snap = buildDraftObj(
			seed.title,
			seed.form,
			copyRules(EMPTY_RULES),
			[],
			normalizeWeightConfig(undefined),
			normalizeProtectionConfig(undefined),
			holdings
		);
		baselineJson = JSON.stringify(snap);
	}

	// 단위 테스트에서 initialView 지정 시 초기 시드
	if (untrack(() => initialView === 'edit' && plans[0])) {
		seedFromPlan(untrack(() => plans[0]));
		if (untrack(() => initialOpenAdvanced)) {
			advOpen = true;
			loadDetailBundle();
		}
	} else if (untrack(() => initialView === 'new')) {
		seedForNew(untrack(() => (useDefaults ? 'dca' : 'blank')));
		if (untrack(() => initialOpenAdvanced)) {
			advOpen = true;
			loadDetailBundle();
		}
	}

	function getScrollContainer(): HTMLElement | null {
		return document.querySelector<HTMLElement>('.app-main, main') ?? document.documentElement;
	}

	function scrollTopNow() {
		const sc = getScrollContainer();
		if (sc) sc.scrollTop = 0;
		if (typeof window !== 'undefined') window.scrollTo(0, 0);
	}

	function restoreHubScroll(pos: number) {
		const sc = getScrollContainer();
		if (sc && pos > 0) sc.scrollTop = pos;
		if (typeof window !== 'undefined' && pos > 0) window.scrollTo(0, pos);
	}

	/* eslint-disable svelte/no-navigation-without-resolve */
	function safePushState(href: string, state: App.PageState) {
		try {
			pushState(href, state);
		} catch {
			if (typeof history !== 'undefined') history.pushState(state, '', href);
		}
	}

	function safeReplaceState(href: string, state: App.PageState) {
		try {
			replaceState(href, state);
		} catch {
			if (typeof history !== 'undefined') history.replaceState(state, '', href);
		}
	}
	/* eslint-enable svelte/no-navigation-without-resolve */

	function currentDetailHref(): string {
		if (viewMode === 'edit' && selectedPlanId) {
			return '/goal?id=' + encodeURIComponent(selectedPlanId);
		}
		if (viewMode === 'new') {
			return typeof location !== 'undefined' && location.search.includes('mode=new')
				? '/goal' + location.search
				: '/goal?mode=new';
		}
		return '/goal';
	}

	function syncFromUrl(search: string, focusChange = false) {
		const sp = new URLSearchParams(search);
		const id = sp.get('id');
		const mode = sp.get('mode');
		const preset = sp.get('preset');

		if (id) {
			const found = plans.find((p) => p.id === id);
			if (!found) {
				viewMode = 'hub';
				selectedPlanId = null;
				missingNotice = '그 목표를 찾을 수 없어요.';
				safeReplaceState('/goal', {});
				return;
			}
			missingNotice = null;
			const changed = viewMode !== 'edit' || selectedPlanId !== found.id;
			viewMode = 'edit';
			selectedPlanId = found.id;
			if (changed) seedFromPlan(found);
			if (focusChange) {
				scrollTopNow();
				tick().then(() => headingEl?.focus({ preventScroll: true }));
			}
			return;
		}

		if (mode === 'new') {
			missingNotice = null;
			const changed = viewMode !== 'new';
			viewMode = 'new';
			selectedPlanId = null;
			if (changed) seedForNew(preset);
			if (focusChange) {
				scrollTopNow();
				tick().then(() => headingEl?.focus({ preventScroll: true }));
			}
			return;
		}

		viewMode = 'hub';
		selectedPlanId = null;
		if (focusChange) {
			tick().then(() => {
				restoreHubScroll(hubScroll);
				lastHubTrigger?.focus({ preventScroll: true });
			});
		}
	}

	function openPlan(p: SavedPlan, triggerEl?: HTMLElement | null) {
		lastHubTrigger = triggerEl ?? null;
		const sc = getScrollContainer();
		hubScroll = sc ? Math.max(sc.scrollTop, window.scrollY) : window.scrollY;
		fromHub = true;
		missingNotice = null;
		selectedPlanId = p.id;
		viewMode = 'edit';
		seedFromPlan(p);
		safePushState('/goal?id=' + encodeURIComponent(p.id), {
			goalFromHub: true,
			goalHubScroll: hubScroll
		});
		scrollTopNow();
		tick().then(() => headingEl?.focus({ preventScroll: true }));
	}

	function openNew(preset: HubPresetId = 'blank', triggerEl?: HTMLElement | null) {
		lastHubTrigger = triggerEl ?? null;
		const sc = getScrollContainer();
		hubScroll = sc ? Math.max(sc.scrollTop, window.scrollY) : window.scrollY;
		fromHub = true;
		missingNotice = null;
		selectedPlanId = null;
		viewMode = 'new';
		seedForNew(preset);
		const href =
			preset === 'dca' || preset === 'lump' ? '/goal?mode=new&preset=' + preset : '/goal?mode=new';
		safePushState(href, { goalFromHub: true, goalHubScroll: hubScroll });
		scrollTopNow();
		tick().then(() => headingEl?.focus({ preventScroll: true }));
	}

	function goHubNow() {
		const useBack = fromHub || page.state?.goalFromHub === true;
		fromHub = false;
		if (useBack && typeof history !== 'undefined') {
			bypassGuard = true;
			history.back();
			setTimeout(() => {
				bypassGuard = false;
			}, 200);
			return;
		}
		viewMode = 'hub';
		selectedPlanId = null;
		safeReplaceState('/goal', {});
		tick().then(() => {
			restoreHubScroll(hubScroll);
			lastHubTrigger?.focus({ preventScroll: true });
		});
	}

	function openDirtyDialog(opts: { toHub?: boolean; navUrl?: string | null; fromPop?: boolean }) {
		pendingBackToHub = Boolean(opts.toHub);
		pendingNavUrl = opts.navUrl ?? null;
		dirtyModalFromPop = Boolean(opts.fromPop);
		dirtyModalOpen = true;
		tick().then(() => {
			if (dirtyDialogEl && !dirtyDialogEl.open) {
				try {
					dirtyDialogEl.showModal();
				} catch {
					// fallback in environments without top-layer support
				}
			}
			stayBtnEl?.focus();
		});
	}

	function closeDirtyDialog(restoreFocus = true) {
		dirtyModalOpen = false;
		pendingBackToHub = false;
		pendingNavUrl = null;
		dirtyModalFromPop = false;
		if (dirtyDialogEl?.open) dirtyDialogEl.close();
		if (restoreFocus) {
			tick().then(() => backBtnEl?.focus({ preventScroll: true }));
		}
	}

	function confirmLeave() {
		const navUrl = pendingNavUrl;
		const toHub = pendingBackToHub;
		closeDirtyDialog(false);
		bypassGuard = true;
		if (navUrl) {
			/* eslint-disable-next-line svelte/no-navigation-without-resolve */
			goto(navUrl).finally(() => {
				bypassGuard = false;
			});
			return;
		}
		if (toHub) {
			viewMode = 'hub';
			selectedPlanId = null;
			if (fromHub && !dirtyModalFromPop) {
				history.back();
			} else {
				safeReplaceState('/goal', {});
			}
			fromHub = false;
			tick().then(() => {
				restoreHubScroll(hubScroll);
				lastHubTrigger?.focus({ preventScroll: true });
			});
			setTimeout(() => {
				bypassGuard = false;
			}, 200);
		} else {
			bypassGuard = false;
		}
	}

	function handleBackClick() {
		if (dirty) {
			openDirtyDialog({ toHub: true });
			return;
		}
		goHubNow();
	}

	try {
		afterNavigate(() => {
			if (initialView) return;
			if (typeof location !== 'undefined') syncFromUrl(location.search, false);
		});
		beforeNavigate((nav) => {
			if (bypassGuard || !dirty) return;
			if (nav.type === 'leave') return;
			const toHref = nav.to?.url ? nav.to.url.pathname + nav.to.url.search : null;
			if (toHref && nav.to?.url.pathname === '/goal') return;
			nav.cancel();
			openDirtyDialog({ navUrl: toHref });
		});
	} catch {
		// standalone unit test render without SvelteKit router
	}

	onMount(() => {
		if (!initialView && typeof location !== 'undefined') {
			syncFromUrl(location.search, false);
		}
		const onPop = () => {
			if (bypassGuard) {
				syncFromUrl(location.search, true);
				return;
			}
			if (dirtyModalOpen) {
				closeDirtyDialog(true);
				safePushState(currentDetailHref(), { goalFromHub: fromHub, goalHubScroll: hubScroll });
				return;
			}
			if (dirty && viewMode !== 'hub') {
				safePushState(currentDetailHref(), { goalFromHub: fromHub, goalHubScroll: hubScroll });
				openDirtyDialog({ toHub: true, fromPop: true });
				return;
			}
			syncFromUrl(location.search, true);
		};
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (dirty) {
				e.preventDefault();
				e.returnValue = '';
			}
		};
		window.addEventListener('popstate', onPop);
		window.addEventListener('beforeunload', onBeforeUnload);
		return () => {
			window.removeEventListener('popstate', onPop);
			window.removeEventListener('beforeunload', onBeforeUnload);
		};
	});

	// 디바운스 계산
	$effect(() => {
		const snap: GoalFormRaw = { ...form };
		const t = setTimeout(() => (committed = snap), 200);
		return () => clearTimeout(t);
	});

	let run = $state.raw<HistoryRun | null>(null);
	let extra = $state.raw<GoalSeries[]>([]);
	let failed = $state.raw<string[]>([]);
	let loadingKey = $state<string | null>(null);
	const merged = $derived<GoalSeriesState>(
		series.status === 'ready' && extra.length > 0
			? { ...series, series: [...series.series, ...extra] }
			: series
	);
	const wantKey = $derived.by(() => {
		const h = allHoldings.find((x) => x.id === committed.holdingId);
		return h ? seriesKeyForHolding(h) : null;
	});
	const selectedHasSeries = $derived(
		merged.status === 'ready' &&
			wantKey !== null &&
			(merged.series.some((s) => s.series_key === wantKey) ||
				(merged.onRequest?.includes(wantKey) ?? false))
	);
	$effect(() => {
		const k = wantKey;
		if (!k || series.status !== 'ready' || !series.onRequest?.includes(k)) return;
		if (extra.some((s) => s.series_key === k) || failed.includes(k)) return;
		loadingKey = k;
		fetchGoalSeries(k).then((s) => {
			if (s) extra = [...extra, s];
			else failed = [...failed, k];
			if (loadingKey === k) loadingKey = null;
		});
	});
	const view = $derived(
		buildGoalView({
			raw: committed,
			today,
			holdings: allHoldings,
			series: merged,
			run,
			seriesLoading: loadingKey,
			weights,
			weightRegistry,
			factorInputs,
			protection
		})
	);
	const parsedForm = $derived(parseGoalForm(committed));
	const monthly = $derived(parsedForm.parsed.monthly);
	const parsedRules = $derived(parseRules(rules).rules);
	const lastResult = $derived<Record<string, string>>(
		view.status === 'ok'
			? {
					required: view.kpi.required.text.slice(0, 80),
					probability: view.kpi.probability.text.slice(0, 80),
					worst: view.kpi.worst.text.slice(0, 80),
					asOf: today
				}
			: {}
	);
	$effect(() => {
		const req = view.historyRequest;
		if (!req || run?.key === req.key) return;
		let live = true;
		computeHistory(req).then((r) => {
			if (live) run = r;
		});
		return () => {
			live = false;
		};
	});

	// 현재 열린 목표 기준 논지 점검 상태(§35-4-2 첫 목표 버그 수정)
	const activeThesis = $derived<ThesisState>(
		!currentPlan
			? { status: 'none' }
			: thesisByPlan[currentPlan.id]
				? { status: 'ready', planId: currentPlan.id, items: thesisByPlan[currentPlan.id] }
				: thesis.status === 'ready' && thesis.planId === currentPlan.id
					? thesis
					: thesis.status === 'unavailable'
						? { status: 'unavailable' }
						: { status: 'ready', planId: currentPlan.id, items: [] }
	);

	// 고급 설정 커스텀 여부
	const customAdv = $derived(hasCustomAdvancedValues(form, rules, weights, protection));

	// 저장 가능 여부 & 비활성 이유(§35-3-4)
	const prevDraftForLock = $derived<PlanDraft | null>(
		currentPlan
			? {
					title: currentPlan.title,
					form: currentPlan.form,
					rules: currentPlan.rules,
					instruments: currentPlan.instruments,
					...(currentPlan.weights ? { weights: currentPlan.weights } : {}),
					...(currentPlan.protection ? { protection: currentPlan.protection } : {})
				}
			: null
	);
	const changeKind = $derived(classifyPlanChange(prevDraftForLock, draft));
	const locked = $derived(isLocked(currentPlan?.lockedUntil ?? null, today));
	const needReason = $derived(
		dirty &&
			Boolean(currentPlan) &&
			(changeKind === 'conservative' || changeKind === 'strategy_change')
	);
	const lockBlocked = $derived(Boolean(currentPlan) && locked && changeKind === 'strategy_change');
	const check = $derived(checkPlanDraft(draft, lastResult));

	const saveBlockInfo = $derived.by<{ reason: string | null; focusId: string | null }>(() => {
		if (!available) return { reason: '계획 저장은 준비 중이에요.', focusId: null };
		const titleEmpty = !planTitle.trim();
		const targetEmpty = !form.targetValue.trim();
		if (titleEmpty && targetEmpty) {
			return { reason: '목표 이름과 금액을 입력해 주세요', focusId: 'gb-title' };
		}
		if (titleEmpty) return { reason: '목표 이름을 입력해 주세요', focusId: 'gb-title' };
		if (targetEmpty) return { reason: '목표 금액을 입력해 주세요', focusId: 'gb-target' };
		if (!form.start.trim() || !form.monthly.trim()) {
			return {
				reason: '시작 자금과 월 적립액을 입력해 주세요',
				focusId: !form.start.trim() ? 'gb-start' : 'gb-monthly'
			};
		}
		if (!form.targetDate.trim()) {
			return { reason: '투자 기간을 입력해 주세요', focusId: 'gb-years' };
		}
		if (!check.ok) return { reason: check.message, focusId: null };
		if (viewMode === 'edit' && !dirty) return { reason: '바뀐 내용이 없어요', focusId: null };
		if (lockBlocked) {
			const nextDate = currentPlan?.lockedUntil ?? nextQuarterStart(today);
			return {
				reason: '분기 잠금 중이에요. ' + nextDate + '부터 전략을 바꿀 수 있어요.',
				focusId: null
			};
		}
		if (needReason && !isValidChangeReason(changeReason)) {
			return { reason: '바꾸는 이유를 입력해 주세요', focusId: 'gb-reason' };
		}
		return { reason: null, focusId: null };
	});

	const canSave = $derived(saveBlockInfo.reason === null && !saveBusy);

	function sortPlans(list: SavedPlan[]): SavedPlan[] {
		return [...list].sort((a, b) => {
			const oa = GOAL_STATUS_ORDER[normalizePlanStatus(a.status)];
			const ob = GOAL_STATUS_ORDER[normalizePlanStatus(b.status)];
			if (oa !== ob) return oa - ob;
			return b.updatedAt.localeCompare(a.updatedAt);
		});
	}

	async function handleSaveSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (saveBusy) return;
		if (saveBlockInfo.reason) {
			liveMsg = saveBlockInfo.reason;
			if (saveBlockInfo.focusId) {
				const el = document.getElementById(saveBlockInfo.focusId);
				el?.focus();
				el?.scrollIntoView({ block: 'center' });
			}
			return;
		}
		const formEl = e.currentTarget as HTMLFormElement;
		saveBusy = true;
		saveErr = null;
		const wasNew = viewMode === 'new';
		const sentJson = draftJson;
		try {
			const { postPlan } = await import('./planSave');
			const res = await postPlan(formEl);
			if (res.type === 'success' && res.data && (res.data as { ok?: boolean }).ok) {
				const d = res.data as {
					id: string;
					version: number;
					updatedAt: string;
					lockedUntil: string | null;
					status?: GoalPlanStatus;
				};
				const savedObj: SavedPlan = {
					...draft,
					id: d.id,
					version: d.version,
					updatedAt: d.updatedAt,
					lockedUntil: d.lockedUntil,
					status: d.status ?? currentPlan?.status ?? 'pending_review',
					aiReviewedVersion: currentPlan?.aiReviewedVersion ?? null,
					latestCheckAt: currentPlan?.latestCheckAt ?? null,
					checkCount: currentPlan?.checkCount ?? 0
				};
				const idx = plans.findIndex((x) => x.id === d.id);
				plans = sortPlans(
					idx >= 0 ? plans.map((x, i) => (i === idx ? savedObj : x)) : [savedObj, ...plans]
				);
				selectedPlanId = d.id;
				baselineJson = sentJson;
				changeReason = '';
				fromPresetNotice = false;
				isDefaultDraft = false;
				if (wasNew) {
					viewMode = 'edit';
					safeReplaceState('/goal?id=' + encodeURIComponent(d.id), {
						goalFromHub: fromHub,
						goalHubScroll: hubScroll
					});
					loadDetailBundle();
					saveFeedback =
						'저장 완료 (v' +
						d.version +
						') · 다음 AI 점검 때 이 목표와 월 적립 기준으로 달성 가능성을 점검해요.';
				} else {
					saveFeedback =
						'저장 완료 (v' +
						d.version +
						') · 변경 이력에 쌓였어요. 다음 AI 점검 때 바뀐 목표 기준으로 다시 점검해요.';
				}
				historyRefreshKey += 1;
				liveMsg = saveFeedback;
			} else if (res.type === 'failure') {
				const d = (res.data ?? {}) as {
					code?: string;
					message?: string;
					savedPlan?: SavedPlanState;
				};
				if (d.code === 'CONFLICT' && d.savedPlan?.status === 'ready') {
					const fresh = d.savedPlan.plan;
					plans = sortPlans(
						plans.some((x) => x.id === fresh.id)
							? plans.map((x) => (x.id === fresh.id ? fresh : x))
							: [fresh, ...plans]
					);
					seedFromPlan(fresh);
				}
				saveErr = d.message ?? '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
			} else {
				saveErr = '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
			}
		} catch {
			saveErr = '네트워크 오류로 저장하지 못했어요.';
		} finally {
			saveBusy = false;
		}
	}

	function openAdvancedAndScroll() {
		advOpen = true;
		loadDetailBundle();
		tick().then(() => advDetailsEl?.scrollIntoView({ block: 'start' }));
	}

	function handleAdvToggle(e: Event) {
		const el = e.currentTarget as HTMLDetailsElement;
		advOpen = el.open;
		if (el.open) loadDetailBundle();
	}

	function handlePreset(preset: GoalPreset) {
		const next = defaultGoalForm(today, preset);
		form = next;
		committed = { ...next };
		if (!planTitle.trim()) planTitle = preset.label + ' 목표';
		isDefaultDraft = true;
	}

	function handleClear() {
		isDefaultDraft = false;
		form = { ...EMPTY_FORM };
		committed = { ...EMPTY_FORM };
	}

	function handleAddHolding(c: TickerCandidate) {
		if (allHoldings.some((h) => h.id === c.id)) return;
		customHoldings = [
			...customHoldings,
			{ id: c.id, name: c.name, ticker: c.ticker, currency: c.currency, valueKrw: null }
		];
	}

	const savePayload = $derived(
		JSON.stringify({
			draft,
			id: currentPlan?.id ?? null,
			version: currentPlan?.version ?? null,
			lastResult,
			...(needReason ? { reason: changeReason } : {})
		})
	);

	function statusSymbol(st: GoalPlanStatus): string {
		if (st === 'tracking') return '●';
		if (st === 'reviewed') return '✓';
		if (st === 'inactive') return '–';
		return '○';
	}
</script>

<section class="goal" data-testid="goal-page">
	{#if holdingsError}
		<Banner tone="info">{holdingsError} 보유 종목 채움 제안은 쓸 수 없어요.</Banner>
	{/if}

	{#if viewMode === 'hub'}
		<GoalHub
			{plans}
			{available}
			{planError}
			{missingNotice}
			{today}
			onopen={openPlan}
			onnew={openNew}
			onplans={(next: SavedPlan[]) => (plans = next)}
		/>
	{:else}
		<div class="detail" data-testid="goal-detail">
			<div class="detail-top">
				<button
					type="button"
					class="back-btn"
					bind:this={backBtnEl}
					data-testid="goal-back-btn"
					onclick={handleBackClick}
				>
					<ArrowLeft size={18} aria-hidden="true" />
					<span>목록으로</span>
				</button>

				<div class="detail-head">
					<h2
						class="detail-h"
						tabindex="-1"
						bind:this={headingEl}
						data-testid="goal-detail-heading"
					>
						{viewMode === 'new' ? '새 목표 만들기' : currentPlan?.title || '이름 없는 목표'}
					</h2>
					{#if viewMode === 'edit' && currentPlan}
						{@const st = normalizePlanStatus(currentPlan.status)}
						<span class="gc-s" data-st={st} data-testid="goal-detail-status">
							<span aria-hidden="true">{statusSymbol(st)}</span>
							{GOAL_STATUS_LABEL[st]}
						</span>
					{/if}
					{#if dirty}
						<span class="dirty-dot" data-testid="goal-dirty-badge">● 저장하지 않은 변경</span>
					{/if}
				</div>

				{#if viewMode === 'new' && fromPresetNotice}
					<p class="preset-hint" data-testid="goal-preset-hint">
						추천 값으로 채웠어요. 원하는 대로 고친 뒤 저장하세요.
					</p>
				{/if}
			</div>

			{#if viewMode === 'edit' && currentPlan && StatusBarComp}
				<StatusBarComp
					plan={currentPlan}
					{plans}
					{available}
					onplans={(next: SavedPlan[]) => (plans = next)}
					onannounce={(msg: string) => (liveMsg = msg)}
				/>
			{/if}

			<GoalBasicForm
				bind:title={planTitle}
				bind:form
				{today}
				isExisting={viewMode === 'edit'}
				holdings={allHoldings}
				errors={parsedForm.errors}
				{initialYears}
				onprofileannounce={(msg: string) => (liveMsg = msg)}
			/>

			<GoalSummaryCard {view} {form} />

			{#if customAdv}
				<div class="adv-note" data-testid="goal-custom-adv-note">
					<span>고급 설정 값 적용 중</span>
					<button type="button" class="adv-link" onclick={openAdvancedAndScroll}>
						고급 설정 열기
					</button>
				</div>
			{/if}

			{#if view.warnings.length > 0}
				<div class="warns" data-testid="goal-warnings">
					{#each view.warnings as w (w.code)}
						<Banner tone={w.severity === 'block' ? 'err' : w.severity === 'warn' ? 'warn' : 'info'}>
							{w.message}
						</Banner>
					{/each}
				</div>
			{/if}

			{#if view.problem}<Banner tone="warn">{view.problem}</Banner>{/if}

			<form
				method="POST"
				action="?/savePlan"
				class="save-bar"
				onsubmit={handleSaveSubmit}
				data-testid="goal-save-bar"
			>
				<input type="hidden" name="plan" value={savePayload} />

				{#if needReason && !lockBlocked}
					<div class="reason-wrap">
						<label class="reason-label" for="gb-reason">
							바꾸는 이유 (필수, 최대 {CHANGE_REASON_MAX}자)
						</label>
						<input
							id="gb-reason"
							type="text"
							class="reason-input"
							maxlength={CHANGE_REASON_MAX}
							bind:value={changeReason}
							placeholder="예: 투자 기간을 늘려 위험을 줄이기 위해 변경"
							data-testid="goal-change-reason"
						/>
					</div>
				{/if}

				{#if saveErr}
					<p class="save-err" role="alert" data-testid="goal-save-err">{saveErr}</p>
				{/if}

				{#if saveBlockInfo.reason}
					<p class="save-reason" data-testid="goal-save-disabled-reason">{saveBlockInfo.reason}</p>
				{/if}

				<button type="submit" class="save-btn" aria-disabled={!canSave} data-testid="goal-save-btn">
					{#if saveBusy}
						저장 중…
					{:else if viewMode === 'new'}
						목표 저장
					{:else}
						변경 저장
					{/if}
				</button>

				{#if saveFeedback}
					<p class="save-ok" role="status" data-testid="goal-save-feedback">
						<span class="ok-mark" aria-hidden="true">✓</span>
						{saveFeedback}
					</p>
				{/if}

				{#if viewMode === 'new'}
					<p class="new-hist-hint">저장하면 변경 이력과 AI 점검 기록이 여기에 쌓여요.</p>
				{/if}
			</form>

			<details
				class="adv-details"
				bind:this={advDetailsEl}
				open={advOpen}
				ontoggle={handleAdvToggle}
				data-testid="goal-advanced-details"
			>
				<summary class="adv-summary" data-testid="goal-advanced-summary">
					<span class="adv-sum-text">
						<span class="adv-sum-title">고급 설정</span>
						<span class="adv-sum-sub">수익률·변동성·세금·환율·적립 규칙·추가 분석 6종</span>
					</span>
					<span class="adv-chev" aria-hidden="true">
						<ChevronDown size={18} />
					</span>
				</summary>
				{#if advOpen}
					{#if AdvancedComp}
						<AdvancedComp
							bind:form
							bind:rules
							bind:aiIds
							{holdings}
							{allHoldings}
							{today}
							{view}
							{isDefaultDraft}
							{selectedHasSeries}
							{merged}
							{wantKey}
							start={parsedForm.parsed.start}
							{monthly}
							lossLimit={parsedForm.parsed.lossLimit}
							{parsedRules}
							{weights}
							{weightRegistry}
							thesis={activeThesis}
							{protection}
							onpreset={handlePreset}
							onclear={handleClear}
							onaddholding={handleAddHolding}
							onconfig={(c: WeightConfig) => (weights = c)}
							onregistry={(r: WeightRegistry) => (weightRegistry = r)}
							onprotection={(p: ProtectionConfig) => (protection = p)}
						/>
					{:else if detailChunkFailed}
						<div class="adv-slot">
							<p class="adv-slot-msg">고급 설정을 불러오지 못했어요.</p>
							<button type="button" class="adv-retry" onclick={loadDetailBundle}>
								다시 시도하기
							</button>
						</div>
					{:else}
						<div class="adv-slot" aria-busy="true">불러오는 중…</div>
					{/if}
				{/if}
			</details>

			{#if viewMode === 'edit' && currentPlan}
				{#if HistoryComp}
					<HistoryComp
						planId={currentPlan.id}
						refreshKey={historyRefreshKey}
						onthesisloaded={(pid: string, items: ThesisItem[]) => {
							thesisByPlan = { ...thesisByPlan, [pid]: items };
						}}
					/>
				{:else if detailChunkFailed}
					<div class="adv-slot">
						<p class="adv-slot-msg">기록을 불러오지 못했어요.</p>
						<button type="button" class="adv-retry" onclick={loadDetailBundle}>
							다시 시도하기
						</button>
					</div>
				{:else}
					<div class="adv-slot" aria-busy="true">불러오는 중…</div>
				{/if}
			{/if}
		</div>
	{/if}

	<p class="sr-only" role="status" aria-live="polite">{liveMsg}</p>

	<dialog
		class="dirty-dlg"
		role="alertdialog"
		aria-labelledby="goal-dirty-title"
		bind:this={dirtyDialogEl}
		data-testid="goal-dirty-dialog"
		oncancel={(e) => {
			e.preventDefault();
			closeDirtyDialog(true);
		}}
		onclick={(e) => {
			if (e.target === dirtyDialogEl) closeDirtyDialog(true);
		}}
	>
		<h3 id="goal-dirty-title" class="dlg-title">
			저장하지 않은 변경이 있어요. 목록으로 돌아갈까요?
		</h3>
		<div class="dlg-acts">
			<button
				type="button"
				class="dlg-stay"
				bind:this={stayBtnEl}
				data-testid="goal-dirty-stay"
				onclick={() => closeDirtyDialog(true)}
			>
				계속 편집
			</button>
			<button type="button" class="dlg-leave" data-testid="goal-dirty-leave" onclick={confirmLeave}>
				나가기
			</button>
		</div>
	</dialog>

	<p class="disclaimer" data-testid="goal-disclaimer">{GOAL_DISCLAIMER}</p>
</section>

<style>
	.goal {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}
	.detail {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}
	.detail-top {
		display: grid;
		gap: 6px;
		justify-items: start;
	}
	.back-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 44px;
		min-width: 44px;
		margin-left: -8px;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	.back-btn:hover {
		color: var(--color-accent);
	}
	.back-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.detail-head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 10px;
		width: 100%;
		min-width: 0;
	}
	.detail-h {
		margin: 0;
		font-size: var(--text-xl);
		font-weight: 700;
		color: var(--color-text);
		line-height: 1.3;
		overflow-wrap: anywhere;
		word-break: keep-all;
	}
	.detail-h:focus {
		outline: none;
	}
	.gc-s {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 9px;
		border-radius: var(--radius-full);
		border: 1px solid var(--color-line);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
	}
	.gc-s[data-st='reviewed'] {
		color: var(--color-text);
	}
	.gc-s[data-st='tracking'] {
		color: var(--color-accent);
		border-color: var(--color-accent);
	}
	.dirty-dot {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-warn);
	}
	.preset-hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.adv-note {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 10px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.adv-link {
		min-height: 44px;
		padding: 0 4px;
		border: 0;
		background: transparent;
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}
	.adv-link:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.warns {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.save-bar {
		display: grid;
		gap: 8px;
		justify-items: stretch;
	}
	.reason-wrap {
		display: grid;
		gap: 6px;
	}
	.reason-label {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-text);
	}
	.reason-input {
		width: 100%;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-md);
	}
	.save-reason {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.save-err {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-warn);
	}
	.save-btn {
		min-height: 48px;
		padding: 0 20px;
		border: 0;
		border-radius: var(--radius-sm);
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-size: var(--text-md);
		font-weight: 700;
		cursor: pointer;
	}
	.save-btn[aria-disabled='true'] {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.save-btn:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (min-width: 768px) {
		.save-btn {
			justify-self: start;
			min-width: 160px;
		}
	}
	.save-ok {
		margin: 0;
		padding: 10px 12px;
		border-radius: var(--radius-sm);
		background: var(--color-ok-soft);
		color: var(--color-text);
		font-size: var(--text-base);
		line-height: 1.5;
		word-break: keep-all;
	}
	.ok-mark {
		color: var(--color-ok);
		font-weight: 700;
		margin-right: 4px;
	}
	.new-hist-hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	/* 주의: <details> 자체에 display:grid를 주지 않는다(모바일 크로미움 하단 빈 스크롤 버그 방지) */
	.adv-details {
		min-width: 0;
		max-width: 100%;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: var(--mw-card-bg);
		box-shadow: var(--mw-card-sh);
		padding: 0;
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.adv-summary {
		list-style: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 52px;
		padding: 10px 14px;
		cursor: pointer;
	}
	.adv-summary::-webkit-details-marker {
		display: none;
	}
	.adv-summary:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-xs);
	}
	.adv-sum-text {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.adv-sum-title {
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--color-text);
	}
	.adv-sum-sub {
		font-size: var(--text-sm);
		color: var(--color-muted);
		word-break: keep-all;
	}
	.adv-chev {
		flex: 0 0 auto;
		display: inline-flex;
		color: var(--color-muted);
		transition: transform 150ms var(--ease-out);
	}
	.adv-details[open] .adv-chev {
		transform: rotate(180deg);
	}
	.adv-slot {
		min-height: 72px;
		display: grid;
		place-items: center;
		gap: 8px;
		padding: 12px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.adv-slot-msg {
		margin: 0;
	}
	.adv-retry {
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	.dirty-dlg {
		width: min(400px, calc(100vw - 32px));
		margin: auto;
		padding: 20px;
		border: 1px solid transparent;
		border-radius: var(--radius-lg);
		background: var(--mw-card-bg);
		color: var(--color-text);
		box-shadow: var(--mw-card-in), var(--shadow-pop);
		--color-muted: var(--mw-card-sub);
		--color-subtle: var(--mw-card-sub);
		--color-chart-axis: var(--mw-card-sub);
		--color-flat: var(--mw-card-sub);
		--color-line: var(--mw-div);
	}
	.dirty-dlg::backdrop {
		background: var(--color-scrim);
	}
	.dlg-title {
		margin: 0 0 16px;
		font-size: var(--text-lg);
		font-weight: 700;
		line-height: 1.45;
		word-break: keep-all;
	}
	.dlg-acts {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	@media (min-width: 400px) {
		.dlg-acts {
			flex-direction: row-reverse;
			justify-content: flex-start;
		}
	}
	.dlg-stay {
		min-height: 44px;
		padding: 0 16px;
		border: 0;
		border-radius: var(--radius-sm);
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	.dlg-leave {
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
	}
	.dlg-stay:focus-visible,
	.dlg-leave:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.disclaimer {
		position: static;
		margin-top: 4px;
		padding: 10px 14px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		font-size: var(--text-sm);
		line-height: 1.5;
		color: var(--color-muted);
		text-align: center;
	}
	@media (prefers-reduced-motion: reduce) {
		.adv-chev {
			transition: none;
		}
	}
</style>
