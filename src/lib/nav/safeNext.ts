/**
 * B17 P1: `?next=`(로그인 뒤 도착지) 오픈 리다이렉트 방지 — 서버(로그인·가드)와 브라우저(화면 보관 pageCache)가 같이 쓰는 한 규칙.
 * 원본만 보고 정규화된 값을 돌려주면 `/..//evil.com` → `//evil.com`(다른 사이트)이 빠져나갔다. 그래서
 *  1) 원본, 2) 퍼센트 디코딩한 각 단계(이중 인코딩까지), 3) URL 정규화를 끝낸 최종 결과를 모두 같은 규칙으로 다시 검사한다.
 * 하나라도 걸리면 null(→ 부르는 쪽이 안전한 기본 경로로).
 */
const BASE = 'http://mo-wa.invalid';

/** 경로 부분(? # 앞)이 이 사이트 안 경로 모양인가: `/`로 시작, `//`·`/\`로 시작 안 함, `\`·제어문자·`:`(스킴) 없음. */
function plainPath(s: string): boolean {
	const path = s.split(/[?#]/, 1)[0];
	if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return false;
	if (path.includes('\\') || path.includes(':')) return false;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c < 0x20 || c === 0x7f) return false; // URL 파서가 몰래 지우는 탭·줄바꿈 포함
	}
	return true;
}

/** URL 정규화(`..`·`.`·%2e) 결과가 우리 origin 안의 경로 모양인가. */
function normalizedOk(s: string): boolean {
	let u: URL;
	try {
		u = new URL(s, BASE);
	} catch {
		return false;
	}
	return u.origin === BASE && plainPath(`${u.pathname}${u.search}${u.hash}`);
}

/** 퍼센트 디코딩을 3단계(이중·삼중 인코딩)까지 풀며 각 단계와 그 정규화 결과도 경로 모양인가. 깨진 인코딩은 거부. */
function decodedOk(s: string): boolean {
	let d = s;
	for (let i = 0; i < 3; i++) {
		let n: string;
		try {
			n = decodeURIComponent(d);
		} catch {
			return false;
		}
		if (n === d) return true;
		if (!plainPath(n) || !normalizedOk(n)) return false;
		d = n;
	}
	return true;
}

/**
 * 이 사이트 안의 보호 페이지 경로일 때만 정규화된 `경로+쿼리+#`을 돌려준다. 홈·로그인·로그아웃·API는 받지 않는다(null).
 */
export function safeNextPath(raw: string | null | undefined): string | null {
	if (!raw || raw.length > 512 || !plainPath(raw) || !decodedOk(raw)) return null;
	let u: URL;
	try {
		u = new URL(raw, BASE);
	} catch {
		return null;
	}
	if (u.origin !== BASE) return null;
	const out = `${u.pathname}${u.search}${u.hash}`;
	// 정규화(`..`·`.`·%2e 처리) 뒤 최종 결과를 다시 검사: `/..//evil.com` → `//evil.com`을 여기서 막는다(디코딩 형태까지).
	if (!plainPath(out) || !normalizedOk(out) || !decodedOk(out)) return null;
	const p = u.pathname;
	if (p === '/' || p === '/login' || p === '/logout' || p.startsWith('/api/')) return null;
	return out;
}
