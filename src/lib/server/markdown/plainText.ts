/**
 * 읽기 경로 대체 표시(I-6): 저장된 렌더 캐시가 아예 없을 때 body_md를 **렌더하지 않고** 평문으로 보여 준다.
 *
 * - markdown·HTML을 해석하지 않는다. `& < > " '`를 모두 이스케이프하므로 body_md의 어떤 HTML도 태그가 되지 않는다.
 * - 빈 줄로 문단(`<p>`)을 나누고, 문단 안 줄바꿈은 `<br>`로 남긴다. 그래서 R-FMT-06·08 문구도 글자 그대로 보인다.
 * - 한 번 훑는 선형 시간. 본문이 PLAIN_MAX_BYTES(UTF-8 65,536바이트)를 넘으면 앞부분만 보이고 `truncated: true`를 싣는다
 *   (I-8: 무료 Workers 요청당 CPU 10ms에 여유를 두려고. 200KB는 최악 5–9.5ms였다). 안내 문구(PLAIN_TRUNCATED_NOTE)는
 *   HTML에 넣지 않고 ReportView가 본문 밖에 흐린 안내로 따로 그린다(리뷰 Nit-15: 본문 마지막 줄처럼 읽히지 않게).
 *   그래서 HTML은 언제나 속성 없는 p·br뿐이다.
 *   자르는 곳은 원문(이스케이프 전)이라 이스케이프 시퀀스는 쪼개지지 않고, UTF-8 문자(서러게이트 쌍 포함)도 쪼개지 않으며,
 *   끝에서 TRUNCATE_LINE_WINDOW 안에 줄바꿈이 있으면 그 줄바꿈에서 자른다. 입력이 아무리 커도 앞 64KB만 훑는다.
 * - 결과는 fallback: 'plain-text'라 어디에도 캐시되지 않는다(cached-render.ts는 fallback을 저장하지 않음).
 */
import type { RenderedReport } from '$lib/markdown/types';
import { asSanitized } from './brand';
export { PLAIN_TRUNCATED_NOTE } from '$lib/markdown/plainNote';

/** 평문 대체가 보여 주는 본문 상한(UTF-8 바이트, I-8). 렌더러 상한(MAX_REPORT_BYTES 200KB)과 따로 둔다 */
export const PLAIN_MAX_BYTES = 64 * 1024;
/** 자를 때 이 바이트 안쪽(끝에서 거꾸로)에 줄바꿈이 있으면 줄바꿈에서 자른다 */
export const TRUNCATE_LINE_WINDOW = 2048;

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

/** UTF-16 코드 단위 i에서 시작하는 문자의 UTF-8 바이트 수와 코드 단위 수(TextEncoder와 같은 계산: 외톨이 서러게이트는 U+FFFD 3바이트) */
function charAt(s: string, i: number): [bytes: number, units: number] {
	const c = s.charCodeAt(i);
	if (c < 0x80) return [1, 1];
	if (c < 0x800) return [2, 1];
	if (c >= 0xd800 && c <= 0xdbff) {
		const d = s.charCodeAt(i + 1);
		if (d >= 0xdc00 && d <= 0xdfff) return [4, 2];
	}
	return [3, 1];
}

/**
 * 원문 앞에서 UTF-8 PLAIN_MAX_BYTES 이하로 들어가는 길이(코드 단위). 전부 들어가면 null.
 * 문자를 쪼개지 않고, 끝에서 TRUNCATE_LINE_WINDOW바이트 안에 줄바꿈이 있으면 그 줄바꿈 앞에서 끊는다.
 */
export function plainCutIndex(source: string): number | null {
	let bytes = 0;
	let i = 0;
	let lastNl = -1;
	let lastNlBytes = 0;
	while (i < source.length) {
		const [b, u] = charAt(source, i);
		if (bytes + b > PLAIN_MAX_BYTES) {
			return lastNl >= 0 && bytes - lastNlBytes <= TRUNCATE_LINE_WINDOW ? lastNl : i;
		}
		if (source.charCodeAt(i) === 10) {
			lastNl = i;
			lastNlBytes = bytes;
		}
		bytes += b;
		i += u;
	}
	return null;
}

export function renderPlainText(source: string): RenderedReport {
	const cut = plainCutIndex(source);
	const shown = cut === null ? source : source.slice(0, cut);
	const html = toParagraphs(shown.replace(/\r\n?/g, '\n'));
	return {
		a: asSanitized(html),
		b: asSanitized(''),
		hasSplit: false,
		toc: [],
		fallback: 'plain-text',
		...(cut !== null ? { truncated: true as const } : {})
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
