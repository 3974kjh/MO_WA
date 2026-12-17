import { describe, expect, it } from 'vitest';
import {
	canonicalReturnSeriesJson,
	canonicalReturnSeriesSha256,
	pyFloat
} from './returnSeriesHash';

// fdr-batch(Python)의 json.dumps(sort_keys=True, separators=(',', ':'), ensure_ascii=False) 결과와 sha256을 고정한다(G7b L-1).
const PY_ITEM = {
	series_key: 'US:TEST',
	currency: 'USD' as const,
	basis: 'price' as const,
	first_month: '2020-01',
	levels: [100, 1e-5, 1.5e16, 123.456, null, 0.0001, 9999999999999998, 12345678, 3]
};
const PY_JSON =
	'{"basis":"price","currency":"USD","first_month":"2020-01","levels":[100.0,1e-05,1.5e+16,123.456,null,0.0001,9999999999999998.0,12345678.0,3.0],"series_key":"US:TEST","v":1}';
const PY_SHA = '9abd07d555f0ab62728c5e101c2fac0be2a26ce4421a9173f4089e3a30afae70';

describe('return_series 해시 — Python 기준과 같다', () => {
	it('pyFloat: 정수는 .0, 아주 작거나 큰 수는 지수 표기(e-05, e+16)', () => {
		expect(pyFloat(100)).toBe('100.0');
		expect(pyFloat(1e-5)).toBe('1e-05');
		expect(pyFloat(0.0001)).toBe('0.0001');
		expect(pyFloat(1.5e16)).toBe('1.5e+16');
		expect(pyFloat(9999999999999998)).toBe('9999999999999998.0');
		expect(pyFloat(123.456)).toBe('123.456');
	});
	it('정규화 JSON과 sha256이 Python 결과와 글자 하나까지 같다', async () => {
		expect(canonicalReturnSeriesJson(PY_ITEM)).toBe(PY_JSON);
		expect(await canonicalReturnSeriesSha256(PY_ITEM)).toBe(PY_SHA);
	});
});
