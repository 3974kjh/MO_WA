import { describe, expect, it } from 'vitest';
import { GOAL_KPIS, GOAL_SECTIONS } from './copy';

describe('G4 문구(L-3·N-3)', () => {
	it('손에 남는 돈 도움말: 배당 세율을 미국 15%·국내 15.4%·그 밖의 나라 직접 입력으로 쓴다(예전 "배당은 15% 원천징수"는 없다)', () => {
		const text = GOAL_SECTIONS.waterfall.explain.join(' ');
		expect(text).toContain('미국 15%');
		expect(text).toContain('국내 15.4%');
		expect(text).toContain('그 밖의 나라는 직접 입력');
		expect(text).not.toContain('배당은 15% 원천징수');
		expect(text).toContain('가정한 중간 경로');
	});
	it('KPI "최악의 경우"는 실제 값(하위 5% 경로)에 맞게 이름 붙인다', () => {
		const w = GOAL_KPIS.find((k) => k.key === 'worst')!;
		expect(w.label).toBe('하위 5% 경로');
		expect(JSON.stringify(w)).not.toContain('최악');
	});
});
