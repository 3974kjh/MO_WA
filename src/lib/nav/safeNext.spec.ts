import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safeNext';

/** B17 P1: 오픈 리다이렉트 표. 입력 = 서버가 `searchParams.get('next')`로 받은 값(한 번 디코딩된 뒤). */
const BLOCKED: [string, string][] = [
	['/..//evil.com', '정규화 뒤 //evil.com (리뷰 재현값)'],
	['/.//evil.com', '정규화 뒤 //evil.com'],
	['/%2e%2e//evil.com', '%2e%2e = .. → //evil.com'],
	['/%2E%2E/%2Fevil.com', '대문자 인코딩 + %2F'],
	['/\\evil.com', '역슬래시'],
	['/%5Cevil.com', '인코딩된 역슬래시'],
	['/%255Cevil.com', '이중 인코딩된 역슬래시'],
	['//evil.com', '프로토콜 상대 주소'],
	['/%2F%2Fevil.com', '인코딩된 //'],
	['/%252F%252Fevil.com', '이중 인코딩된 //'],
	['/%2F/evil.com', '디코딩하면 //로 시작'],
	['https://evil.com', '절대 주소'],
	['javascript:', '스킴'],
	['javascript:alert(1)', '스킴 + 코드'],
	['/javascript:alert(1)', '경로 안 스킴 표시'],
	['/\t/evil.com', '탭(파서가 지움)'],
	['/%09/evil.com', '인코딩된 탭'],
	['/%0a/evil.com', '인코딩된 줄바꿈'],
	['portfolio', '/로 시작 안 함'],
	['/', '홈'],
	['/login', '로그인'],
	['/logout', '로그아웃'],
	['/api/mcp', 'API'],
	['/%E0%A4%A', '깨진 인코딩'],
	['/' + 'a'.repeat(600), '512자 초과'],
	// B18(B17 L-3): 삼중 인코딩 — '2단계만 디코딩' 변형을 잡는다
	['/%25252F%25252Fevil.com', '삼중 인코딩된 //'],
	['/%25255Cevil.com', '삼중 인코딩된 역슬래시'],
	['/%25252e%25252e//evil.com', '삼중 인코딩된 .. + //'],
	// B18(B17 L-2): 3단계 뒤에도 바뀌는 사중 인코딩은 거부
	['/%2525252F%2525252Fevil.com', '사중 인코딩 — 3단계 뒤에도 바뀜'],
	['/%2525252e%2525252e', '사중 인코딩된 ..'],
	['/a%2525252561', '사중 인코딩된 평범한 글자도'],
	['/%252e%252e//evil.com', '이중 인코딩된 .. + //'],
	['/JavaScript:alert(1)', '대소문자 섞은 스킴 세그먼트'],
	['/%6Aavascript:alert(1)', '인코딩으로 숨긴 스킴 세그먼트'],
	['/data:text/html,x', 'data 스킴 세그먼트'],
	['/a/%2e%2e/%2e%2e//evil.com', '여러 .. 뒤 //'],
	['/%E0%A4%A?q=1', '깨진 인코딩(경로) + 쿼리']
];
const ALLOWED: [string, string][] = [
	['/portfolio?tab=x#y', '/portfolio?tab=x#y'],
	['/assets', '/assets'],
	['/journal?kind=buy', '/journal?kind=buy'],
	['/realestate?tab=map&at=09:30', '/realestate?tab=map&at=09:30'],
	['/stocks/005930', '/stocks/005930'],
	['/portfolio/../assets', '/assets'],
	// B18(B17 L-1): 쿼리·해시는 원문 그대로, 경로 안 `:`는 스킴 모양이 아닐 때 통과
	['/search?q=100%25', '/search?q=100%25'],
	['/search?q=%2F%2Fevil.com', '/search?q=%2F%2Fevil.com'],
	['/journal?q=a%5Cb#x%25y', '/journal?q=a%5Cb#x%25y'],
	['/stocks/BRK:B', '/stocks/BRK:B'],
	['/stocks/BRK%3AB?tab=chart', '/stocks/BRK%3AB?tab=chart'],
	['/briefings?at=09:30#t:1', '/briefings?at=09:30#t:1'],
	['/search/100%25', '/search/100%25']
];

describe('safeNextPath — 막혀야 하는 것', () => {
	it.each(BLOCKED)('%s (%s) → null', (raw) => {
		expect(safeNextPath(raw)).toBeNull();
	});
});
describe('safeNextPath — 통과해야 하는 것', () => {
	it.each(ALLOWED)('%s → %s', (raw, out) => {
		expect(safeNextPath(raw)).toBe(out);
	});
	it('통과한 값은 다시 넣어도 같고(고정점), 우리 origin을 벗어나지 않는다', () => {
		for (const [raw] of ALLOWED) {
			const out = safeNextPath(raw)!;
			expect(safeNextPath(out)).toBe(out);
			expect(new URL(out, 'https://mo-wa.example').origin).toBe('https://mo-wa.example');
		}
	});
});
