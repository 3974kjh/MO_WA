import { describe, expect, it } from 'vitest';
import { checkThesis, thesisItemFrom, thesisOutcome } from './thesis';

describe('논지 점검표', () => {
	it('모두 예 → 적립 유지(노트 선택), 하나라도 아니요 → 일시 중지 권고(노트 필수)', () => {
		expect(thesisOutcome({ core: 'yes', finance: 'yes', premise: 'yes' })).toBe('keep');
		expect(thesisOutcome({ core: 'yes', finance: 'no', premise: 'yes' })).toBe('pause_extra');
		expect(checkThesis({ core: 'yes', finance: 'yes', premise: 'yes' }, '  ')).toEqual({
			ok: true,
			answers: { core: 'yes', finance: 'yes', premise: 'yes' },
			outcome: 'keep',
			note: null
		});
		expect(checkThesis({ core: 'no', finance: 'yes', premise: 'yes' }, '').ok).toBe(false);
		expect(
			checkThesis({ core: 'no', finance: 'yes', premise: 'yes' }, ' 가이던스 하향 ')
		).toMatchObject({
			ok: true,
			outcome: 'pause_extra',
			note: '가이던스 하향'
		});
	});
	it('빈 답·모르는 값·긴 노트·NUL은 거절', () => {
		expect(checkThesis({ core: 'yes', finance: 'yes' }, '').ok).toBe(false);
		expect(checkThesis({ core: 'yes', finance: 'yes', premise: 'maybe' }, '').ok).toBe(false);
		expect(checkThesis({ core: 'yes', finance: 'yes', premise: 'yes' }, '가'.repeat(1001)).ok).toBe(
			false
		);
		expect(checkThesis({ core: 'yes', finance: 'yes', premise: 'yes' }, 'a\u0000').ok).toBe(false);
	});
	it('저장된 결과는 너그럽게 읽는다', () => {
		expect(
			thesisItemFrom({
				id: 1,
				as_of: '2026-12-18',
				result: { core: 'yes', finance: 'x', premise: 'no', outcome: 'pause_extra' },
				note: 'n',
				source_bot_id: null
			})
		).toEqual({
			id: 1,
			asOf: '2026-12-18',
			outcome: 'pause_extra',
			answers: { core: 'yes', premise: 'no' },
			note: 'n',
			byBot: false
		});
		expect(
			thesisItemFrom({ id: 2, as_of: '2026-12-18', result: [], note: null, source_bot_id: 'b' })
		).toMatchObject({ outcome: null, answers: {}, byBot: true });
	});
});
