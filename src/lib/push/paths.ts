/** 알림을 눌렀을 때 열 경로: 같은 사이트 안의 경로만(외부 주소·프로토콜 상대 주소는 홈으로). 서비스 워커와 서버가 함께 쓴다. */
export function safePushPath(u: unknown): string {
	if (typeof u !== 'string' || !u.startsWith('/') || u.startsWith('//') || u.includes('\\'))
		return '/';
	if ([...u].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) return '/';
	return u.slice(0, 200);
}
