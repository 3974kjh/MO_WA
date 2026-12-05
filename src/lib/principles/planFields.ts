/**
 * IP-1 '계획서 필수 항목' 블록 데이터(handoff §27-5, §26 D-3 재사용).
 * - `rule` 모드: 원칙에 적힌 **기준·예시값**(코드 상수, 기준 판 2026-10-28). 실제 종목 값 아님.
 * - `plan` 모드: Q-33 계획서 meta(readBuyPlanMeta 결과)를 같은 모양으로 바꿔 계획서 상세에서 쓴다(화면 표시만, 저장·계산값 저장 없음).
 */
import type { BuyPlanFields } from '$lib/schemas/buyPlanMeta';
import type { FlowItem } from '$lib/diagram/layout';

export type PlanKpi = {
	label: string;
	value: string;
	/** 부호 붙은 수익률 기준값만 ▲▼ + 상승 적·하락 청(§26 D-2) */
	sign?: 'up' | 'down';
	sub?: string;
};
export type PlanRow = { label: string; value: string; since?: string };
export type PlanFieldsView = {
	kpis: PlanKpi[];
	tranche: { title: string; note?: string; weights: number[] } | null;
	rows: PlanRow[];
};

/** 이 정리가 따르는 원칙 판(현행 판 날짜와 다르면 블록 머리에 안내 한 줄) */
export const PRINCIPLE_PLAN_BASIS = '2026-10-28';

/** 원칙 8~12절의 계획서 항목 정리(값은 원문에 적힌 예시·제안값). `**`는 굵게 */
export const PRINCIPLE_PLAN_FIELDS: PlanFieldsView = {
	kpis: [
		{ label: '투자 기간', value: '종목별', sub: '단기·장기 구분' },
		{ label: '최대 비중', value: '종목별', sub: '시드 대비 %' },
		{ label: '목표 수익률 T', value: '+30%', sign: 'up', sub: '예시 · 10절 계산 예' },
		{ label: '가격 손절선', value: '−20%', sign: 'down', sub: '장기 · 단기 −8% (제안)' }
	],
	tranche: {
		title: '분할매수 회차 비중',
		note: '예시 · 9절 정규분포형',
		weights: [10, 20, 40, 20, 10]
	},
	rows: [
		{
			label: '회차 간 최소 간격',
			value: '종목별로 정해요. 날짜가 와도 그날 마감 기준 조건이 맞을 때만 그 회차를 사요.'
		},
		{
			label: '회차 집행 조건',
			value:
				'직전 매수가보다 낮음 **또는** 외국인·기관 동시 순매수. 안 맞으면 다음 주로 미뤄요(앞당기기·합치기 금지).'
		},
		{
			label: '매도 계획',
			value:
				'T 도달 시 50% 매도(이때 가격 P1). 나머지는 **P1×(1+T)** 도달 또는 **P1×(1−max(T/3, 7%))** 하락 시 매도.'
		},
		{ label: '논지', value: '매수 근거 한두 문장과 근거 링크.' },
		{
			label: '논지가 깨지는 신호',
			value: '하나라도 확인되면 12절 논리 손절. 뉴스 하루 하락은 신호가 아니에요.'
		},
		{
			label: '시장관 일치 점검',
			value:
				'같은 방향인지 반대 방향인지, 같은 테마 보유와 합친 비중. 반대면 독립 근거를 한 줄로 쓰고, 못 쓰면 사지 않아요.',
			since: '10-28 추가'
		}
	]
};

/**
 * 원칙 9·10절 규칙의 흐름도(t479, 화면 표시만). 글은 위 rows(회차 집행 조건·매도 계획)와 같은 내용을 그림으로 옮긴 것이다
 * — 규칙 문구가 바뀌면 rows와 함께 고친다(planFields.spec이 핵심 낱말이 양쪽에 다 있는지 본다).
 */
export const PRINCIPLE_PLAN_FLOWS: ReadonlyArray<{ title: string; items: FlowItem[] }> = [
	{
		title: '회차 집행 흐름',
		items: [
			{ kind: 'step', title: '회차 예정일 도래', sub: '회차 간 최소 간격이 지난 날', n: 1 },
			{
				kind: 'decision',
				title: '그날 마감 기준 직전 매수가보다 낮음 또는 외국인·기관 동시 순매수?',
				branches: [
					{ label: '예', title: '그 회차 매수', accent: true },
					{ label: '아니오', title: '다음 주로 미룸', sub: '앞당기기·합치기 금지', end: true }
				]
			}
		]
	},
	{
		title: '매도 흐름',
		items: [
			{ kind: 'step', title: '보유', sub: '목표 수익률 T 점검', n: 1 },
			{
				kind: 'decision',
				title: 'T 도달?',
				branches: [
					{ label: '예', title: '50% 매도', sub: '이때 가격 P1' },
					{ label: '아니오', title: '계속 보유', sub: '손절선·논지 신호 점검', end: true }
				]
			},
			{
				kind: 'step',
				title: '나머지 매도',
				sub: 'P1×(1+T) 도달 또는 P1×(1−max(T/3, 7%)) 하락 시',
				accent: true,
				end: true
			}
		]
	}
];

const pct = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`;
const MARKET_VIEW: Record<string, string> = {
	aligned: '같은 방향',
	partial: '일부 같은 방향',
	conflict: '반대 방향',
	unchecked: '아직 점검 안 함'
};

/** Q-33 계획서 meta → 같은 블록 모양(plan 모드). 없는 값은 '—'(채우지 않음) */
export function planViewFromMeta(f: BuyPlanFields): PlanFieldsView {
	const dash = '—';
	const sp = f.stop_line;
	return {
		kpis: [
			{
				label: '투자 기간',
				value: f.horizon ? (f.horizon.term === 'long' ? '장기' : '단기') : dash,
				sub: f.horizon?.period
			},
			{
				label: '최대 비중',
				value: f.max_weight_pct !== undefined ? `${f.max_weight_pct}%` : dash,
				sub: '시드 대비'
			},
			f.target_return_pct !== undefined
				? { label: '목표 수익률 T', value: pct(f.target_return_pct), sign: 'up' }
				: { label: '목표 수익률 T', value: dash },
			sp?.pct !== undefined
				? {
						label: '가격 손절선',
						value: pct(sp.pct),
						sign: 'down',
						sub: sp.price ? `가격 ${sp.price.toLocaleString('ko-KR')}` : undefined
					}
				: {
						label: '가격 손절선',
						value: sp?.price ? sp.price.toLocaleString('ko-KR') : dash
					}
		],
		tranche: f.tranches?.length
			? { title: '분할매수 회차 비중', weights: f.tranches.map((t) => t.weight_pct) }
			: null,
		rows: [
			{
				label: '회차 간 최소 간격',
				value: f.min_interval_days !== undefined ? `${f.min_interval_days}일` : dash
			},
			{
				label: '회차 집행 조건',
				value: f.tranches?.length
					? f.tranches
							.map(
								(t, i) =>
									`${i + 1}회차${t.scheduled_date ? ` ${t.scheduled_date}` : ''}: ${t.condition ?? dash}`
							)
							.join(' / ')
					: dash
			},
			{ label: '논지', value: f.theses?.join(' / ') ?? dash },
			{ label: '논지가 깨지는 신호', value: f.thesis_break_signals?.join(' / ') ?? dash },
			{
				label: '시장관 일치 점검',
				value: f.market_view
					? `${MARKET_VIEW[f.market_view.alignment]}${f.market_view.note ? ` · ${f.market_view.note}` : ''}`
					: dash
			}
		]
	};
}
