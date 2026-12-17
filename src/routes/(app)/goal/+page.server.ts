import type { PageServerLoad } from './$types';
import {
	forUser,
	listPositionCards,
	listReturnSeries,
	loadDashboardValuation
} from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { GOAL_TITLE } from '$lib/components/goal/copy';
import type { HoldingChoice } from '$lib/goal/view';
import type { GoalSeriesState } from '$lib/goal/sim/plan';
import {
	assessHold,
	BENCHMARK_SERIES_KEYS,
	FX_SERIES_KEY,
	seriesKeyForHolding
} from '$lib/goal/returnSeries';
import { kstDateOf } from '$lib/goal/math';

/**
 * G8: 과거 시계열은 표가 있고 행이 있을 때만 값(levels)까지 넘긴다 — 확률·경로 계산은 브라우저 웹 워커가 한다(Workers CPU 10ms).
 * 표가 없거나(마이그레이션 전)·못 읽으면 'unavailable', 행이 없으면 'empty' → 화면은 '과거 데이터 준비 중' 그대로(오류 없음).
 * 읽는 시리즈는 보유 종목 + 환율 + 기준 지수뿐(RLS 자기 행). hold는 오늘(KST)로 다시 계산(저장값을 믿지 않는다).
 */
export type { GoalSeriesState };

/**
 * 목표 전략 `/goal` (G4). 읽기만 한다 — 보유 종목(이름·통화·평가금액)을 '시작 금액 채움 제안'과 대상 종목 선택에 쓴다.
 * 평가금액은 홈·포트폴리오와 같은 valuation(최신가 × 수량, 달러는 오늘 환율). 가격이나 환율이 없으면 null(합계에서 뺀다).
 * 계산(필요 수익률·경로·전략 비교)은 모두 브라우저에서 한다(Workers CPU 10ms).
 */
export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	const repo = forUser(locals.supabase, user.id);

	const cards = await listPositionCards(repo);
	let holdings: HoldingChoice[] = [];
	let holdingsError: string | null = publicListError(
		'goal.positions',
		cards.error,
		INFO_LOAD_ERROR
	);
	if (!cards.error) {
		const held = cards.data.filter((p) => p.status === 'holding' && p.qty != null && p.qty > 0);
		const valuation = await loadDashboardValuation(repo, cards.data);
		holdingsError = publicListError('goal.valuation', valuation.error, INFO_LOAD_ERROR);
		const valueById = new Map((valuation.data?.positions ?? []).map((v) => [v.id, v.valueKrw]));
		holdings = held.map((p) => ({
			id: p.id,
			name: p.label?.name?.trim() || p.label?.ticker?.trim() || '이름 없는 종목',
			ticker: p.label?.ticker?.trim() || null,
			currency: p.currency,
			valueKrw: valueById.get(p.id) ?? null
		}));
	}

	// 선택된 보유 종목 + 환율 + 기준 지수만 읽는다(RLS 자기 행). 표가 없으면 missing → 준비 중 그대로.
	const keys = [
		...new Set([
			...holdings.map((h) => seriesKeyForHolding(h)).filter((k): k is string => k !== null),
			FX_SERIES_KEY,
			...BENCHMARK_SERIES_KEYS
		])
	];
	const returnSeries = await loadGoalSeries(repo, keys);

	return { title: GOAL_TITLE, holdings, holdingsError, returnSeries };
};

async function loadGoalSeries(
	repo: ReturnType<typeof forUser>,
	keys: readonly string[]
): Promise<GoalSeriesState> {
	try {
		const r = await listReturnSeries(repo, { keys });
		if (r.missing) return { status: 'unavailable' };
		if (r.error) {
			publicListError('goal.return_series', r.error, INFO_LOAD_ERROR);
			return { status: 'unavailable' };
		}
		if (r.data.length === 0) return { status: 'empty' };
		const asOf = kstDateOf(new Date());
		return {
			status: 'ready',
			asOf,
			series: r.data.map((s) => ({
				series_key: s.series_key,
				name: s.name,
				asset_class: s.asset_class,
				currency: s.currency,
				basis: s.basis,
				dividends_included: s.dividends_included,
				first_month: s.first_month,
				last_month: s.last_month,
				levels: s.levels,
				fetchedAt: s.fetched_at,
				primary: s.source?.primary ?? '',
				crossCheck: s.source?.cross_check ?? null,
				krxRegularClose: s.source?.krx_regular_close === true,
				sha8: s.sha256.slice(0, 8),
				hold: assessHold(s, asOf)
			}))
		};
	} catch (e) {
		console.error('[goal.return_series] load threw', e instanceof Error ? e.message : String(e));
		return { status: 'unavailable' };
	}
}
