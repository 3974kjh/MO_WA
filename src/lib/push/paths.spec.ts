import { describe, expect, it } from 'vitest';
import { safePushPath } from './paths';

describe('safePushPath', () => {
	it('같은 사이트 경로는 그대로', () => {
		expect(safePushPath('/stocks/005930')).toBe('/stocks/005930');
		expect(safePushPath('/stocks')).toBe('/stocks');
	});
	it.each([
		['https://evil.example/x'],
		['//evil.example/x'],
		['/\\evil.example'],
		['javascript:alert(1)'],
		['/a\nb'],
		[42],
		[null]
	])('외부·이상한 값 %s → 홈', (u) => {
		expect(safePushPath(u)).toBe('/');
	});
});
