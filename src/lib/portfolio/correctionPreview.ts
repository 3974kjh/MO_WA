/**
 * PPMB-52 기록 수정·고쳐서 반영 시트의 '수정 전·후' 미리보기(순수 계산, 읽기 전용).
 * - 저장된 값(지금 보유 기록·최근 종가)과 사용자가 입력한 값만 쓴다. 없으면 null → 화면은 '없음'.
 * - 계산은 두 값의 곱·나눗셈뿐이다(수량 × 평균 단가, 종가 ÷ 평균 단가 − 1). 화면은 모두 '계산'으로 표시한다.
 * - 통화가 다르면 계산하지 않는다(환산하지 않음).
 * - 손익분기는 이 수정으로 바뀌지 않는 저장값이라 그대로 보여 준다(BE-19 apply_user_correction은 breakeven을 쓰지 않음).
 */
export type Ccy = 'KRW' | 'USD';
export type Side = { qty: number | null; avg: number | null; currency: Ccy | null };
export type PreviewQuote = { close: number; currency: string } | null;

export type CorrectionPreview = {
	avg: { before: number | null; after: number | null; pct: number | null };
	cost: { before: number | null; after: number | null };
	ret: { before: number | null; after: number | null };
	/** 수익률 계산에 쓴 종가가 없거나 통화가 달라 계산하지 못한 이유 */
	retNote: string | null;
	changed: boolean;
};

const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

/** 입력 글자 → 숫자. 쉼표·공백만 허용, 그 밖이면 null(근사하지 않음) */
export function parseNum(s: string | number | null | undefined): number | null {
	const t = String(s ?? '')
		.replace(/[,\s]/g, '')
		.trim();
	return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

export function correctionPreview(
	before: Side,
	after: Side,
	quote: PreviewQuote
): CorrectionPreview {
	const same = !!before.currency && before.currency === after.currency;
	const avgPct =
		same && ok(before.avg) && ok(after.avg) && before.avg > 0
			? (after.avg / before.avg - 1) * 100
			: null;
	const cost = (s: Side) => (ok(s.qty) && ok(s.avg) ? s.qty * s.avg : null);
	const qc = quote && ok(quote.close) && quote.close > 0 ? quote : null;
	const ret = (s: Side) =>
		qc && ok(s.avg) && s.avg > 0 && s.currency === qc.currency
			? (qc.close / s.avg - 1) * 100
			: null;
	let retNote: string | null = null;
	if (!qc) retNote = '최근 종가가 없어 수익률은 계산하지 않아요';
	else if (after.currency && after.currency !== qc.currency)
		retNote = '종가와 통화가 달라 수익률은 계산하지 않아요';
	return {
		avg: { before: before.avg, after: after.avg, pct: avgPct },
		cost: { before: cost(before), after: cost(after) },
		ret: { before: ret(before), after: ret(after) },
		retNote,
		changed:
			before.qty !== after.qty || before.avg !== after.avg || before.currency !== after.currency
	};
}
