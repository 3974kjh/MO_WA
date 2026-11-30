import { describe, expect, it } from 'vitest';
import { tickerDisplay, tickerLabel, tickerNameMap, tickerOptions } from './tickerLabel';

const names = tickerNameMap([
	{ ticker: '035420', name: 'NAVER' },
	{ ticker: 'googl', name: '알파벳 A' },
	{ ticker: '005930', name: '' },
	{ ticker: 'TSLA', name: 'TSLA' },
	{ ticker: '035420', name: '두 번째는 무시' },
	{ ticker: null, name: '코드 없음' }
]);

describe('묶음 5 종목 코드 → 이름 표시', () => {
	it('이름이 있으면 이름', () => {
		expect(tickerLabel('035420', names)).toBe('NAVER');
		expect(tickerLabel('GOOGL', names)).toBe('알파벳 A'); // 대소문자 무시
		expect(tickerDisplay(' 035420 ', names)).toEqual({ label: 'NAVER', code: '035420' });
	});
	it('이름이 없으면 코드 그대로(빈 이름·코드와 같은 이름·표 없음)', () => {
		expect(tickerLabel('005930', names)).toBe('005930');
		expect(tickerLabel('TSLA', names)).toBe('TSLA');
		expect(tickerLabel('ZZZQ')).toBe('ZZZQ');
		expect(tickerDisplay('005930', names)).toEqual({ label: '005930', code: null });
		expect(names.size).toBe(2);
	});
	it('셀렉트 option: 값은 코드 그대로(URL·필터 값 불변), 글자만 이름', () => {
		const opts = tickerOptions(['035420', '005930', 'GOOGL'], names);
		expect(opts.map((o) => o.value)).toEqual(['035420', '005930', 'GOOGL']);
		expect(opts.map((o) => o.label)).toEqual(['NAVER', '005930', '알파벳 A']);
	});
	it('같은 이름 두 종목은 option에서 코드로 구분', () => {
		const dup = tickerNameMap([
			{ ticker: 'A1', name: '같은이름' },
			{ ticker: 'B2', name: '같은이름' }
		]);
		expect(tickerOptions(['A1', 'B2', 'C3'], dup).map((o) => o.label)).toEqual([
			'같은이름 (A1)',
			'같은이름 (B2)',
			'C3'
		]);
	});
});
