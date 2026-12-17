import type { PageServerLoad } from './$types';
import { forUser, listPositionCards, loadDashboardValuation } from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { GOAL_TITLE } from '$lib/components/goal/copy';
import type { HoldingChoice, ReturnDataState } from '$lib/goal/view';

/**
 * 목표 전략 `/goal` (G4). 읽기만 한다 — 보유 종목(이름·통화·평가금액)을 '시작 금액 채움 제안'과 대상 종목 선택에 쓴다.
 * 평가금액은 홈·포트폴리오와 같은 valuation(최신가 × 수량, 달러는 오늘 환율). 가격이나 환율이 없으면 null(합계에서 뺀다).
 * 계산(필요 수익률·경로·전략 비교)은 모두 브라우저에서 한다(Workers CPU 10ms).
 * 과거 수익률 시리즈(G7b return_series)는 아직 없다 → returns는 항상 unavailable. 착지 후 여기서 읽어 ready로 바꾼다.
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

	const returns: ReturnDataState = { status: 'unavailable' };
	return { title: GOAL_TITLE, holdings, holdingsError, returns };
};
