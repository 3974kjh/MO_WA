/**
 * B6 예산 탭 서버 쪽 자료 만들기(순수). 읽기만 한다 — DB 쓰기·스키마 변경 없음.
 * - 가계 요약: `/assets`(예전 `/portfolio/household`)와 같은 계산(latestBalances·totals·monthCash)을 서버에서 한 번 돌려 숫자만 내려 보낸다.
 * - 후보 단지: 관심 단지(없어진 매물 제외)의 최신 실거래 중앙값(med_price)과 호가 하단(ask_min), 만 원 단위.
 */
import { cellMap, latestBalances, monthCash, totals } from '$lib/household/calc';
import {
	addMonths,
	type HhAccount,
	type HhCell,
	type HhFlow,
	type HhSettings,
	type Month
} from '$lib/household/model';
import {
	buildComplexMapModel,
	latestSnapshots,
	type ComplexRow,
	type SnapshotRow
} from '$lib/maps/points';
import type { Candidate, HhBudget } from './budget';

export function buildHhBudget(
	hh: {
		accounts: readonly HhAccount[];
		flows: readonly HhFlow[];
		balances: readonly HhCell[];
		settings: HhSettings;
	},
	stockKrw: number | null,
	month: Month
): HhBudget {
	const latest = latestBalances(hh.accounts, cellMap(hh.balances), month);
	const t = totals(hh.accounts, latest, null);
	const next = monthCash(hh.flows, new Map(), addMonths(month, 1), 'plan');
	return {
		month,
		netKrw: t.net,
		homeKrw: t.byKind.real_estate ?? 0,
		stockKrw: stockKrw != null && stockKrw > 0 ? stockKrw : null,
		stockDefaultOn: hh.settings.include_stocks,
		savingKrw: next.saving,
		surplusKrw: Math.max(0, next.left),
		surplusPct: hh.settings.surplus_save_pct,
		missing: t.missing,
		oldest: t.oldest
	};
}

/** 호가가 정수 만 원이고 0보다 클 때만 쓴다(실거래 중앙값과 같은 규칙) */
const manOrNull = (v: unknown): number | null => {
	const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
	return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
};

export function buildCandidates(
	rows: readonly ComplexRow[],
	snaps: readonly SnapshotRow[],
	syncAsOf: string | null
): { items: Candidate[]; priceAsOf: string | null } {
	const model = buildComplexMapModel(rows, snaps, syncAsOf);
	const latest = latestSnapshots(snaps);
	return {
		priceAsOf: model.priceAsOf,
		items: model.items
			.filter((i) => !i.gone)
			.map((i) => ({
				id: i.id,
				name: i.name,
				region: i.region,
				households: i.households,
				medMan: i.medPrice,
				askMan: manOrNull(latest.get(i.id)?.ask_min),
				priceAsOf: i.priceAsOf
			}))
	};
}

/** 예산 탭 서버 응답(탭을 열 때만 읽는다) */
export interface BudgetPageData {
	/** 가계 요약. 표가 없거나 못 읽으면 null(화면은 자기자금을 직접 넣게 안내) */
	hh: HhBudget | null;
	hhState: 'ok' | 'missing' | 'error';
	candidates: Candidate[];
	/** 후보 단지를 못 읽음(일반 문구) */
	candError: string | null;
	priceAsOf: string | null;
}
