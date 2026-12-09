/** B1: 설치형 앱 시작 화면 배경은 디자인 시스템 어두운 바탕(src/tokens.css 캔버스)과 같아야 한다. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync('static/site.webmanifest', 'utf8')) as {
	background_color: string;
	theme_color: string;
	display: string;
};
const tokens = readFileSync('src/tokens.css', 'utf8');

describe('site.webmanifest', () => {
	it('background_color는 어두운 캔버스 토큰과 같다', () => {
		expect(manifest.background_color.toLowerCase()).toBe('#0d1017');
		expect(tokens.toLowerCase()).toContain('#0d1017');
	});
	it('설치형(standalone)이라 당겨서 새로고침이 켜지는 조건이 성립한다', () => {
		expect(manifest.display).toBe('standalone');
	});
});
