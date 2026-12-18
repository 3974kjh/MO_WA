import { renderReport, sanitizeFragment } from '$lib/server/markdown/render';
import type { SanitizedHtml } from '$lib/markdown/types';

/**
 * §30 P0-2 일지 메모 마크다운 — 리포트와 같은 서버 렌더러(renderReport: markdown-it html:false → sanitize → rich 후처리)를 쓴다.
 * - 평문 메모의 줄바꿈을 살린다: 빈 줄이 아닌 한 줄 바꿈은 마크다운 강제 줄바꿈(줄 끝 공백 2칸)으로 바꾼 뒤 렌더한다.
 *   코드 울타리(```) 안은 건드리지 않는다.
 * - 렌더러 파일(render.ts 등)은 바꾸지 않으므로 RENDERER_VERSION은 그대로다(메모는 캐시에 저장하지 않음).
 * - 상한 초과·렌더 실패(fallback)면 null → 화면은 평문을 유지한다(§26 D-6).
 */
export function preserveMemoBreaks(src: string): string {
	const lines = src.replace(/\r\n?/g, '\n').split('\n');
	let fence = false;
	return lines
		.map((line, i) => {
			if (/^\s{0,3}(```|~~~)/.test(line)) {
				fence = !fence;
				return line;
			}
			const next = lines[i + 1];
			if (fence || next === undefined || next.trim() === '' || line.trim() === '') return line;
			if (/^\s{0,3}(```|~~~)/.test(next)) return line;
			return line.replace(/\s+$/, '') + '  ';
		})
		.join('\n');
}

export function renderJournalMemo(memo: string | null | undefined): SanitizedHtml | null {
	if (typeof memo !== 'string' || !memo.trim()) return null;
	const r = renderReport(preserveMemoBreaks(memo));
	if (r.fallback) return null;
	// A/B 구분이 있는 메모는 두 부분을 이어 붙인다(둘 다 sanitize된 결과)
	return (r.hasSplit && r.b ? sanitizeFragment(r.a + r.b) : r.a) || null;
}
