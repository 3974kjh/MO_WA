import { describe, expect, it } from 'vitest';
import html from '../../app.html?raw';

/** app.html의 화면 보관 비우기 인라인 스크립트만 꺼내 가짜 location·sessionStorage에서 돌린다. */
function run(pathname: string, store: Record<string, string>) {
	const code = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
		.map((m) => m[1])
		.find((c) => c.includes("'mowa-pc'") || c.includes('mowa-pc')) as string;
	expect(code).toBeTruthy();
	const ss = {
		get length() {
			return Object.keys(store).length;
		},
		key: (i: number) => Object.keys(store)[i] ?? null,
		removeItem: (k: string) => void delete store[k]
	};
	new Function('location', 'sessionStorage', code)({ pathname }, ss);
}

describe('app.html 화면 보관 비우기(B16-3)', () => {
	it('/login 문서가 새로 열리면 이 탭의 화면 보관만 비운다(다른 키는 둔다)', () => {
		const store = { 'mowa-pc:a|/x': '1', 'mowa-pc-scope': 's', 'mowa-theme': 'dark' };
		run('/login', store);
		expect(store).toEqual({ 'mowa-theme': 'dark' });
	});
	it('다른 화면에서는 그대로 둔다', () => {
		const other = { 'mowa-pc:a|/x': '1' };
		run('/stocks', other);
		expect(other).toEqual({ 'mowa-pc:a|/x': '1' });
	});
});
