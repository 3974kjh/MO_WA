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

/**
 * t524u 이 기기에만 위젯 주소 보관(서버는 해시만 가진다). 키: mowa.widgetUrl.<bot id>.
 * 주소는 localStorage와 클립보드에만 쓴다. 저장소를 못 쓰는 환경에서는 조용히 넘어간다.
 */
const URL_KEY = 'mowa.widgetUrl.';

export function saveWidgetUrl(id: string, url: string): void {
	try {
		localStorage.setItem(URL_KEY + id, widgetUrlWithoutAmt(url));
	} catch {
		// 저장 불가(사생활 모드 등)
	}
}

export function removeWidgetUrl(id: string): void {
	try {
		localStorage.removeItem(URL_KEY + id);
	} catch {
		// 무시
	}
}

/** 살아 있는 id의 주소만 돌려주고, 목록에 없는(폐기·삭제된) id의 항목은 지운다. */
export function syncWidgetUrls(liveIds: readonly string[]): Record<string, string> {
	const out: Record<string, string> = {};
	try {
		const live = new Set(liveIds);
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const k = localStorage.key(i);
			if (!k?.startsWith(URL_KEY)) continue;
			const id = k.slice(URL_KEY.length);
			const v = localStorage.getItem(k);
			if (live.has(id) && v) out[id] = v;
			else localStorage.removeItem(k);
		}
	} catch {
		// 무시
	}
	return out;
}

function widgetUrlWithoutAmt(url: string): string {
	return url.replace(/&amt=0(?=&|$)/, '');
}
