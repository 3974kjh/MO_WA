/**
 * 목표 전략(/goal) 화면 문구. G1 뼈대: 숫자 칸은 자리만 두고 '데이터 준비 중'으로 둔다(근거 없는 숫자 금지).
 * 면책 문구는 계획서 확정본 그대로(모든 목표 전략 화면 하단 고정).
 */
export const GOAL_TITLE = '목표 전략';
export const GOAL_DISCLAIMER = '투자 권유가 아니에요 · 과거 성과는 미래를 보장하지 않아요';
export const GOAL_PENDING = '데이터 준비 중';

export type GoalKpi = {
	key: 'required' | 'probability' | 'worst';
	label: string;
	foot: string;
	explainTitle: string;
	explain: readonly string[];
};

export const GOAL_KPIS: readonly GoalKpi[] = [
	{
		key: 'required',
		label: '필요 연수익률',
		foot: '세금·수수료·물가를 뺀 뒤 기준',
		explainTitle: '필요 연수익률이 뭐예요?',
		explain: [
			'목표일까지 목표 금액에 닿으려면 해마다 평균 몇 %씩 불어나야 하는지예요.',
			'세금, 수수료, 환전 비용, 물가 상승을 모두 뺀 뒤의 수익률로 계산해요.',
			'시작 금액과 월 적립액을 넣으면 계산돼요.'
		]
	},
	{
		key: 'probability',
		label: '달성 확률',
		foot: '하나의 숫자가 아니라 범위로 보여 줘요',
		explainTitle: '달성 확률이 뭐예요?',
		explain: [
			'과거 비슷한 조건에서 같은 기간 동안 이 전략을 썼다면, 비용·세금을 뺀 뒤 목표에 도달한 경우의 비율이에요.',
			'범위는 가정과 데이터에 따라 얼마나 틀릴 수 있는지를 보여 줘요.',
			'보장이 아니에요. 달성하지 못한 경우도 함께 있다는 뜻이에요.',
			'과거 데이터가 들어오기 전에는 숫자를 보여 주지 않아요.'
		]
	},
	{
		key: 'worst',
		label: '하위 5% 경로',
		foot: '나쁜 쪽 경계에서 남는 금액',
		explainTitle: '하위 5% 경로가 뭐예요?',
		explain: [
			'가정한 경로를 여러 번 돌렸을 때, 나쁜 쪽 5% 경계에서 목표일에 남는 금액이에요. 이보다 더 나쁜 경우도 있을 수 있어요.',
			'정해 둔 최대 손실 한도를 넘는 전략은 비교표에서 회색으로 보여요.'
		]
	}
] as const;

export const GOAL_SECTIONS = {
	fan: {
		title: '경로 차트',
		desc: '목표일과 금액, 기대 연수익률과 변동성 가정을 넣으면 그려져요.',
		explainTitle: '경로 차트가 뭐예요?',
		explain: [
			'오늘부터 목표일까지 금액이 갈 수 있는 길을 부채꼴로 그려요.',
			'가운데 선은 중간 경로, 부채꼴의 위아래 끝은 상위 10%·하위 10% 경로예요. 폭이 넓을수록 결과가 불확실해요.',
			'내가 넣은 기대 연수익률과 변동성 가정으로 그린 경로예요. 과거 데이터로 계산한 확률이 아니에요.'
		]
	},
	strategy: {
		title: '전략 비교',
		desc: '가정을 넣으면 거치식·적립식·코어·위성 전략을 나란히 보여 드려요.',
		explainTitle: '전략 비교가 뭐예요?',
		explain: [
			'거치식은 시작 금액만 한 번에 넣고 그대로 두는 방식, 적립식은 시작 금액에 매달 같은 금액을 더하는 방식, 코어·위성은 지수 중심에 개별 종목을 조금 섞는 방식이에요.',
			'나쁜 쪽은 가정 기준 하위 5% 경로의 만기 금액이에요.',
			'최대 손실 한도(고점 대비 하락)를 넘는 경로가 5% 이상이면 그 전략은 회색으로 두고 이유를 적어요.',
			'낙폭은 적립을 뺀 투자 수익률 기준이에요. 코어와 위성은 같은 방향으로 움직인다고 보고 계산해요(분산 효과를 인정하지 않는 보수적 가정).'
		]
	},
	waterfall: {
		title: '손에 남는 돈',
		desc: '수수료·세금을 모두 넣으면 세전 금액에서 비용과 세금을 뺀 순서를 보여 드려요.',
		explainTitle: '손에 남는 돈이 뭐예요?',
		explain: [
			'가정한 중간 경로에서 목표일에 전부 팔았을 때, 수수료·환전 비용·세금을 뺀 뒤 원화로 남는 금액이에요.',
			'해외주식 양도소득세는 연 250만원 공제 후 22%, 배당 원천징수는 미국 15%, 국내 15.4%, 그 밖의 나라는 직접 입력한 세율로 계산하고, 국내 주식은 증권거래세만 반영해요. 기준: 2026년 세법(사용자 확인).',
			'금융소득이 연 2천만원을 넘으면 종합과세 대상이 될 수 있어요. 계산에는 넣지 않고 경고만 해요.'
		]
	}
} as const;

export const VERDICT_LABEL = {
	realistic: '현실적',
	challenging: '도전적',
	unrealistic: '비현실적',
	hold: '판단 보류',
	pending: '준비 중'
} as const;

export const VERDICT_PENDING_TEXT = '과거 데이터가 들어오면 판정해요';

export const VERDICT_HOLD_REASON: Record<string, string> = {
	SHORT_HISTORY: '과거 기간이 짧아요',
	FLAGGED_OVER_2PCT: '출처 간 값 차이가 커요',
	STALE: '데이터가 오래됐어요',
	FEW_INDEPENDENT_WINDOWS: '겹치지 않는 과거 구간이 모자라요'
};

export const GOAL_FORM = {
	targetLabel: {
		amount: '목표 금액',
		annualReturn: '목표 연 수익률',
		totalReturn: '목표 총 수익률'
	},
	costLabel: {
		buyFeeRate: '매수 수수료율',
		sellFeeRate: '매도 수수료율',
		fxSpreadRate: '환전 스프레드',
		fxPreferentialRate: '환율 우대율',
		sellExchangeFeeRate: '매도 거래소 비용',
		domesticTxTaxRate: '증권거래세율',
		fx_change: '환율 연 변화',
		dividend_origin: '배당 나라',
		dividend_tax_rate: '배당 원천징수 세율'
	}
} as const;
