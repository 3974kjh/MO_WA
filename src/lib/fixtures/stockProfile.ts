/**
 * 묶음5b 종목 리포트 예시(시험·계약 문서·화면 검수용). 값은 합성 — 실제 시세가 아니다.
 * 결정적(난수 없음)이라 같은 입력은 같은 sha256이 된다.
 */
import type { OhlcvRow, StockProfilePayload } from '$lib/stocks/profile';

function tradingDays(end: string, n: number): string[] {
	const out: string[] = [];
	let t = Date.parse(`${end}T00:00:00Z`);
	while (out.length < n) {
		const d = new Date(t).getUTCDay();
		if (d !== 0 && d !== 6) out.push(new Date(t).toISOString().slice(0, 10));
		t -= 86_400_000;
	}
	return out.reverse();
}

function series(end: string, n: number, start: number, drift: number, digits: number): OhlcvRow[] {
	const f = 10 ** digits;
	const r = (v: number) => Math.round(v * f) / f;
	return tradingDays(end, n).map((date, i) => {
		const c = start * (1 + drift * i + 0.04 * Math.sin(i / 6));
		const o = c * (1 - 0.004 * Math.cos(i));
		const hi = Math.max(o, c) * 1.01;
		const lo = Math.min(o, c) * 0.99;
		return [date, r(o), r(hi), r(lo), r(c), 400_000 + ((i * 7919) % 300_000)];
	});
}

export function sampleKrProfile(asOf = '2026-11-30', n = 244): StockProfilePayload {
	const rows = series(asOf, n, 200_000, -0.0008, 0);
	const kospi = rows.map((r, i) => Math.round((2500 + i * 1.2 + 20 * Math.sin(i / 9)) * 100) / 100);
	const last = rows[rows.length - 1];
	return {
		role: 'hold',
		header: {
			price: last[4],
			currency: 'KRW',
			change_pct: 0.37,
			prev_close: rows[rows.length - 2]?.[4] ?? null,
			day_high: last[2],
			day_low: last[3],
			high_52w: 308_500,
			low_52w: 144_900,
			volume: last[5],
			market_time: `${asOf}T15:30:00+09:00`
		},
		stance: { label: '유지', source: '2026-11-28 주간 리포트' },
		memo: 'AI 서비스 수혜와 결합 가능성에 주목하며 장기 수량 축적을 지향한 기록입니다.\n재검토가 155,000원은 손절 확정값과 구별합니다.',
		metrics: [
			{
				key: 'per',
				label: 'PER',
				value: 18.2,
				unit: 'x',
				sector_avg: 21.4,
				note: '주가수익비율(최근 4분기)'
			},
			{ key: 'pbr', label: 'PBR', value: 1.1, unit: 'x', sector_avg: null, note: null },
			{
				key: 'dividend_yield',
				label: '배당수익률',
				value: 0.71,
				unit: '%',
				sector_avg: null,
				note: null
			},
			{
				key: 'market_cap',
				label: '시가총액',
				value: 26_056_100_000_000,
				unit: 'KRW',
				sector_avg: null,
				note: null
			},
			{
				key: 'foreign_rate',
				label: '외인소진율',
				value: 34.9,
				unit: '%',
				sector_avg: null,
				note: null
			},
			{ key: 'beta', label: '베타', value: 1.05, unit: '', sector_avg: null, note: null }
		],
		ohlcv: { rows },
		bench: [{ key: 'KOSPI', close: kospi }],
		flows: [
			{
				date: '2026-11-24',
				foreign_net: -12_000,
				inst_net: 30_100,
				indiv_net: -18_100,
				foreign_hold_pct: 36.1
			},
			{
				date: '2026-11-25',
				foreign_net: 8_500,
				inst_net: -4_200,
				indiv_net: -4_300,
				foreign_hold_pct: 36.2
			},
			{
				date: '2026-11-26',
				foreign_net: -70_835,
				inst_net: 184_390,
				indiv_net: -105_698,
				foreign_hold_pct: 36.33
			},
			{
				date: '2026-11-27',
				foreign_net: 92_384,
				inst_net: -8_910,
				indiv_net: -35_907,
				foreign_hold_pct: 34.9
			},
			{
				date: '2026-11-30',
				foreign_net: 15_000,
				inst_net: 2_000,
				indiv_net: -17_000,
				foreign_hold_pct: 35.0
			}
		],
		flow_unit: 'shares',
		financials: {
			quarter: {
				periods: [
					{ key: '202509', label: '25.09', estimate: false },
					{ key: '202512', label: '25.12', estimate: false },
					{ key: '202603', label: '26.03', estimate: false },
					{ key: '202606', label: '26.06', estimate: false },
					{ key: '202609', label: '26.09', estimate: false },
					{ key: '202612', label: '26.12(E)', estimate: true }
				],
				rows: [
					{
						key: 'revenue',
						label: '매출액',
						unit: '억원',
						values: [31381, 31951, 32411, 33888, 34724, 35792]
					},
					{
						key: 'op_income',
						label: '영업이익',
						unit: '억원',
						values: [5706, 6010, 5418, 5203, 4513, -120]
					}
				]
			},
			annual: null
		},
		product: null,
		schedule: [
			{ date: '2026-12-10', label: '임시 주주총회', kind: 'meeting' },
			{ date: '2027-02-05', label: '4분기 실적 발표(예정)', kind: 'earnings' }
		],
		research: [
			{
				date: '2026-11-16',
				broker: '신한투자증권',
				title: 'AI에 의한 위협, AI를 통한 기회',
				target_price: null,
				opinion: null,
				url: null
			},
			{
				date: '2026-11-13',
				broker: '하나증권',
				title: 'AI 수요를 믿는다면 흔들릴 필요 없다',
				target_price: 290_000,
				opinion: '매수',
				url: 'https://finance.naver.com/research/company_read.naver?nid=98176'
			}
		],
		views: [
			{
				lens: 'social',
				label: '사회',
				mine: 'AI 지속 관점',
				text: '플랫폼 상대강도. 주간은 인프라 매도·서비스 매수 회전으로 정리.',
				status: '부분일치',
				source: '2026-11-08 주간 2·3절'
			},
			{
				lens: 'corporate',
				label: '기업',
				mine: null,
				text: '투자금 납입·지분 확정 기록.',
				status: '부분일치',
				source: '2026-11-08 주간 2절'
			},
			{
				lens: 'policy',
				label: '정책',
				mine: null,
				text: '결합 심의 일정. 승인 결론은 확인되지 않음.',
				status: '판단보류',
				source: '2026-11-08 주간 6-2'
			}
		],
		plan: {
			status: '보유 · 추가 계획 미확정',
			alignment: '부분일치',
			align_reason: 'AI 지속 관점과 서비스 수혜는 연결되지만 인프라 위험이 사라진 것은 아님.',
			fields: [
				{ label: '기간', value: '장기 수량 축적 · 2년 관점' },
				{ label: '재검토', value: '155,000원' }
			],
			steps: [
				{ label: '1차', ratio_pct: 40, filled: true, condition: null },
				{ label: '2차', ratio_pct: 30, filled: false, condition: '180,000원 회복 시' },
				{ label: '3차', ratio_pct: 30, filled: false, condition: null }
			],
			triggers: [{ price: 155_000, direction: 'below', label: '재검토가' }]
		},
		rationale: [
			{
				heading: '왜 보유하나',
				paragraphs: ['AI 서비스 수혜 관점.', '결합 가능성은 판단 보류(PER < 20 구간 유지).']
			}
		],
		sources: [
			{
				label: '네이버 증권 종목 정보',
				publisher: '네이버',
				accessed_at: `${asOf}T17:40:00+09:00`,
				url: 'https://finance.naver.com/item/main.naver?code=035420'
			},
			{
				label: '주간 리포트 2026-11-28',
				publisher: 'finance-manager',
				accessed_at: null,
				url: null
			}
		],
		disclaimer: '투자 권유 아님 · 참고 자료'
	};
}

export function sampleSgovProfile(asOf = '2026-11-28', n = 244): StockProfilePayload {
	const rows = series(asOf, n, 100.2, 0.00002, 2);
	const sp = rows.map((_r, i) => Math.round((5900 + i * 2.1 + 40 * Math.sin(i / 11)) * 100) / 100);
	const last = rows[rows.length - 1];
	return {
		role: 'hold',
		header: {
			price: last[4],
			currency: 'USD',
			change_pct: 0.01,
			prev_close: rows[rows.length - 2]?.[4] ?? null,
			day_high: last[2],
			day_low: last[3],
			high_52w: 100.6,
			low_52w: 100.1,
			volume: last[5],
			market_time: `${asOf}T16:00:00-05:00`
		},
		stance: { label: '유지', source: null },
		memo: '달러 현금성 대기 자금.',
		metrics: [
			{ key: 'yield', label: '분배수익률', value: 3.64, unit: '%', sector_avg: null, note: null },
			{
				key: 'expense_ratio',
				label: '총보수',
				value: 0.09,
				unit: '%',
				sector_avg: null,
				note: null
			}
		],
		ohlcv: { rows },
		bench: [{ key: 'SP500', close: sp }],
		flows: [],
		financials: null,
		product: {
			fields: [
				{ label: '운용사', value: 'iShares' },
				{ label: '분류', value: 'Ultrashort Bond' },
				{ label: '총보수', value: '0.09%' },
				{ label: '순자산', value: '약 1,168억 달러' }
			],
			lines: ['0–3개월 미국 단기 국채에 투자하는 ETF.']
		},
		schedule: [],
		research: [],
		views: [],
		plan: null,
		rationale: [],
		sources: [
			{
				label: 'Yahoo Finance quote',
				publisher: 'Yahoo',
				accessed_at: null,
				url: 'https://finance.yahoo.com/quote/SGOV'
			}
		],
		disclaimer: null
	};
}
