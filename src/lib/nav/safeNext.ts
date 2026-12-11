/**
 * B17 P1: `?next=`(로그인 뒤 도착지) 오픈 리다이렉트 방지 — 서버(로그인·가드)와 브라우저(화면 보관 pageCache)가 같이 쓰는 한 규칙.
 * 원본만 보고 정규화된 값을 돌려주면 `/..//evil.com` → `//evil.com`(다른 사이트)이 빠져나갔다. 그래서
 *  1) 원본, 2) 경로 부분을 퍼센트 디코딩한 각 단계(삼중 인코딩까지, 그 뒤에도 바뀌면 거부), 3) URL 정규화를 끝낸 최종 결과를
 *  모두 같은 규칙으로 다시 검사한다. 하나라도 걸리면 null(→ 부르는 쪽이 안전한 기본 경로로).
 * B18(B17 L-1): 디코딩·`:` 검사는 경로 부분에만 — 쿼리·해시(`?q=100%25`, `#a:b`)는 원문 그대로 둔다.
 *   경로 안 `:`는 맨 앞 세그먼트가 스킴처럼 보일 때(`/javascript:…`)만 막는다(`/stocks/BRK:B`는 통과).
 */
const BASE = 'http://mo-wa.invalid';
/** 경로 디코딩 최대 단계. 이 뒤에도 값이 바뀌면(4중 이상 인코딩) 거부한다(B17 L-2). */
const MAX_DECODE = 3;

/** `경로` / `?쿼리#해시`로 나눈다. */
function splitPath(s: string): [string, string] {
	const i = s.search(/[?#]/);
	return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i)];
}

function hasControl(s: string): boolean {
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c < 0x20 || c === 0x7f) return true; // URL 파서가 몰래 지우는 탭·줄바꿈 포함
	}
	return false;
}

/** 경로가 이 사이트 안 경로 모양인가: `/`로 시작, `//`·`/\`로 시작 안 함, `\`·제어문자 없음, 맨 앞 세그먼트가 스킴(`x:`) 모양 아님. */
function pathOk(path: string): boolean {
	if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return false;
	if (path.includes('\\') || hasControl(path)) return false;
	return !/^\/[a-z][a-z0-9+.-]*:/i.test(path);
}

/** URL 정규화(`..`·`.`·%2e) 결과가 우리 origin 안의 경로 모양인가. */
function normalizedOk(s: string): boolean {
	let u: URL;
	try {
		u = new URL(s, BASE);
	} catch {
		return false;
	}
	return u.origin === BASE && pathOk(u.pathname);
}

/**
 * 경로를 퍼센트 디코딩하며 각 단계와 그 정규화 결과도 경로 모양인가. 처음부터 깨진 인코딩은 거부.
 * 디코딩된 단계에 남은 `%`(예: `100%25` → `100%`)는 더 풀리지 않는 값이라 거기서 멈춘다.
 * MAX_DECODE 단계 뒤에도 더 바뀌면 거부.
 */
function decodedPathOk(path: string): boolean {
	let d = path;
	for (let i = 0; i <= MAX_DECODE; i++) {
		let n: string;
		try {
			n = decodeURIComponent(d);
		} catch {
			return i > 0;
		}
		if (n === d) return true;
		if (i === MAX_DECODE) return false;
		if (!pathOk(n) || !normalizedOk(n)) return false;
		d = n;
	}
	return false;
}

/**
 * 이 사이트 안의 보호 페이지 경로일 때만 정규화된 `경로+쿼리+#`을 돌려준다. 홈·로그인·로그아웃·API는 받지 않는다(null).
 */
export function safeNextPath(raw: string | null | undefined): string | null {
	if (!raw || raw.length > 512 || hasControl(raw)) return null;
	const [path] = splitPath(raw);
	if (!pathOk(path) || !decodedPathOk(path)) return null;
	let u: URL;
	try {
		u = new URL(raw, BASE);
	} catch {
		return null;
	}
	if (u.origin !== BASE) return null;
	const out = `${u.pathname}${u.search}${u.hash}`;
	// 정규화 뒤 최종 결과를 다시 검사: `/..//evil.com` → `//evil.com`을 여기서 막는다(디코딩 형태까지).
	if (!pathOk(u.pathname) || !decodedPathOk(u.pathname) || hasControl(out)) return null;
	try {
		if (new URL(out, BASE).origin !== BASE) return null;
	} catch {
		return null;
	}
	const p = u.pathname;
	if (p === '/' || p === '/login' || p === '/logout' || p.startsWith('/api/')) return null;
	return out;
}
