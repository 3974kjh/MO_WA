import { describe, expect, it } from 'vitest';
import { GOAL_KPIS, GOAL_SECTIONS } from './copy';

describe('G4 문구(L-3·N-3)', () => {
	it('손에 남는 돈 도움말: 배당 세율을 미국 15%·국내 15.4%·그 밖의 나라 직접 입력으로 쓴다(예전 "배당은 15% 원천징수"는 없다)', () => {
		const text = GOAL_SECTIONS.waterfall.explain.join(' ');
		expect(text).toContain('미국 15%');
		expect(text).toContain('국내 15.4%');
		expect(text).toContain('그 밖의 나라는 직접 입력');
		expect(text).not.toContain('배당은 15% 원천징수');
		// G8: 과거 데이터·가정 어느 쪽이든 경로 차트와 같은 중간 경로에서 계산한다(M-1)
		expect(text).toContain('중간 경로(경로 차트와 같은 기준)');
	});
	it('KPI "최악의 경우"는 실제 값(하위 5% 경로)에 맞게 이름 붙인다', () => {
		const w = GOAL_KPIS.find((k) => k.key === 'worst')!;
		expect(w.label).toBe('하위 5% 경로');
		expect(JSON.stringify(w)).not.toContain('최악');
	});
});
