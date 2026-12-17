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
		label: '최악의 경우',
		foot: '나쁜 쪽 결과에서 남는 금액',
		explainTitle: '최악의 경우가 뭐예요?',
		explain: [
			'과거 흐름을 바탕으로 한 결과 중 나쁜 쪽에서 목표일에 남는 금액이에요.',
			'정해 둔 최대 손실 한도를 넘는 전략은 비교표에서 회색으로 보여요.'
		]
	}
] as const;

export const GOAL_SECTIONS = {
	fan: {
		title: '경로 차트',
		desc: '낙관·중간·비관 경로가 목표일까지 어떻게 퍼지는지 보여 줄 자리예요.',
		explainTitle: '경로 차트가 뭐예요?',
		explain: [
			'오늘부터 목표일까지 금액이 갈 수 있는 길을 부채꼴로 그려요.',
			'가운데 선은 중간 경로, 위아래 끝은 낙관·비관 경로예요. 폭이 넓을수록 결과가 불확실해요.'
		]
	},
	strategy: {
		title: '전략 비교',
		desc: '거치식·적립식·코어·위성 전략을 나란히 비교할 자리예요.',
		explainTitle: '전략 비교가 뭐예요?',
		explain: [
			'거치식은 한 번에 몰아 사기, 적립식은 매달 같은 금액 사기, 코어·위성은 지수 ETF 중심에 개별 종목을 조금 섞는 방식이에요.',
			'최대 손실 한도를 넘는 전략은 회색으로 보여요.'
		]
	}
} as const;
