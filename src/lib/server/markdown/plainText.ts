/**
 * 읽기 경로 대체 표시(I-6): 저장된 렌더 캐시가 아예 없을 때 body_md를 **렌더하지 않고** 평문으로 보여 준다.
 *
 * - markdown·HTML을 해석하지 않는다. `& < > " '`를 모두 이스케이프하므로 body_md의 어떤 HTML도 태그가 되지 않는다.
 * - 빈 줄로 문단(`<p>`)을 나누고, 문단 안 줄바꿈은 `<br>`로 남긴다. 그래서 R-FMT-06·08 문구도 글자 그대로 보인다.
 * - 한 번 훑는 선형 시간(정규식 없음). MAX_REPORT_BYTES(200KB)를 넘으면 렌더러와 같은 고정 문구.
 * - 결과는 fallback: 'plain-text'라 어디에도 캐시되지 않는다(cached-render.ts는 fallback을 저장하지 않음).
 */
import type { RenderedReport } from '$lib/markdown/types';
import { asSanitized } from './brand';

/** render.ts MAX_REPORT_BYTES와 같은 값(이 모듈은 렌더러를 import하지 않는다 — plainText.spec.ts가 값 일치를 검사) */
export const PLAIN_MAX_BYTES = 200 * 1024;
export const PLAIN_TOO_LARGE_MESSAGE = '본문이 너무 길어 표시할 수 없어요.';

function escapeText(s: string): string {
	let out = '';
	let last = 0;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		let rep: string | null = null;
		if (c === 38) rep = '&amp;';
		else if (c === 60) rep = '&lt;';
		else if (c === 62) rep = '&gt;';
		else if (c === 34) rep = '&quot;';
		else if (c === 39) rep = '&#39;';
		if (rep !== null) {
			out += s.slice(last, i) + rep;
			last = i + 1;
		}
	}
	return out + s.slice(last);
}

function tooLarge(source: string): boolean {
	if (source.length > PLAIN_MAX_BYTES) return true;
	return new TextEncoder().encode(source).length > PLAIN_MAX_BYTES;
}

export function renderPlainText(source: string): RenderedReport {
	const html = tooLarge(source)
		? `<p>${PLAIN_TOO_LARGE_MESSAGE}</p>`
		: toParagraphs(source.replace(/\r\n?/g, '\n'));
	return {
		a: asSanitized(html),
		b: asSanitized(''),
		hasSplit: false,
		toc: [],
		fallback: 'plain-text'
	};
}

function toParagraphs(text: string): string {
	const parts: string[] = [];
	let lines: string[] = [];
	const flush = () => {
		if (lines.length) parts.push(`<p>${lines.join('<br>')}</p>`);
		lines = [];
	};
	for (const line of text.split('\n')) {
		if (line.trim() === '') flush();
		else lines.push(escapeText(line));
	}
	flush();
	return parts.join('\n');
}
