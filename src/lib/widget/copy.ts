/**
 * t521u 위젯 주소·수식 복사. 값은 화면에서 넘겨받아 클립보드에만 쓴다(로그·저장소·분석에 남기지 않는다).
 */

/** 금액 숨김(&amt=0)을 고르면 붙인다. 이미 붙어 있으면 그대로. */
export function widgetUrlWith(url: string, hideAmt: boolean): string {
	if (!hideAmt || /[?&]amt=0(&|$)/.test(url)) return url;
	return url + (url.includes('?') ? '&' : '?') + 'amt=0';
}

/** KWGT 글자 칸에 그대로 붙여 넣는 수식(주소를 큰따옴표로 직접 넣는 형태, KWGT-GUIDE 3단계 대안). */
export function kwgtFormula(url: string, field = '.total_text'): string {
	return `$wg("${url}", json, "${field}")$`;
}

/** 클립보드 복사. Clipboard API가 막힌 WebView·PWA는 textarea + execCommand로 한 번 더 시도한다. */
export async function copyText(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// 아래 대체 경로로
	}
	try {
		const ta = document.createElement('textarea');
		ta.value = text;
		ta.setAttribute('readonly', '');
		ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
		document.body.appendChild(ta);
		ta.select();
		ta.setSelectionRange(0, text.length);
		const ok = document.execCommand('copy');
		ta.remove();
		return ok;
	} catch {
		return false;
	}
}
