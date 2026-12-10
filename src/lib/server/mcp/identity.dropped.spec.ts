/** B8: 공용 신원 정리는 위험 키를 예전처럼 버리되, 버린 경로를 기록만 한다(다른 동작 변화 없음). */
import { describe, expect, it } from 'vitest';
import { DROPPED_KEYS_MAX, sanitizeIdentityFields } from './identity';

const ctx = {
	ownerId: '00000000-0000-4000-8000-0000000000aa',
	botClientId: '00000000-0000-4000-8000-0000000000bb'
};

describe('sanitizeIdentityFields droppedKeys', () => {
	it('버린 위험 키의 경로를 남기고, 결과 인자·규칙은 예전과 같다', () => {
		const raw = JSON.parse(
			'{"title":"t","__proto__":{"x":1},"patch":{"principle_checks":{"constructor":"kept","TR-12-STOP-LINE":"na"},"tags":[{"prototype":1}]}}'
		);
		const r = sanitizeIdentityFields(raw, ctx);
		expect(r.droppedKeys).toEqual([
			'__proto__',
			'patch.principle_checks.constructor',
			'patch.tags.0.prototype'
		]);
		expect(JSON.parse(JSON.stringify(r.args))).toEqual({
			title: 't',
			patch: { principle_checks: { 'TR-12-STOP-LINE': 'na' }, tags: [{}] }
		});
		expect(r.ruleIds).toEqual([]);
	});
	it('위험 키가 없으면 빈 목록, 아주 많아도 상한까지만', () => {
		expect(sanitizeIdentityFields({ a: 1 }, ctx).droppedKeys).toEqual([]);
		const many = { list: Array.from({ length: 100 }, () => JSON.parse('{"constructor":1}')) };
		expect(sanitizeIdentityFields(many, ctx).droppedKeys).toHaveLength(DROPPED_KEYS_MAX);
	});
});

describe('B9 L-1 신원 키 경로·빈 객체 안전망', () => {
	it('버린 신원 키의 경로(값 아님)를 남기고, 결과 인자·R-PERM-03 판단은 예전과 같다', () => {
		const r = sanitizeIdentityFields(
			{
				owner_id: ctx.ownerId,
				title: 't',
				patch: {
					principle_checks: { ownerId: 'kept', 'TR-12-STOP-LINE': 'na' },
					created_by: ctx.botClientId
				}
			},
			ctx
		);
		expect(r.droppedKeys).toEqual([
			'owner_id',
			'patch.principle_checks.ownerId',
			'patch.created_by'
		]);
		expect(JSON.stringify(r.droppedKeys)).not.toContain(ctx.ownerId);
		expect(JSON.parse(JSON.stringify(r.args))).toEqual({
			title: 't',
			patch: { principle_checks: { 'TR-12-STOP-LINE': 'na' } }
		});
		// ownerId:'kept'는 ctx와 다른 값 → 예전과 똑같이 R-PERM-03
		expect(r.identityMismatch).toBe(true);
		expect(r.ruleIds).toEqual(['R-PERM-03']);
	});

	it('키가 있던 객체가 정리 뒤 비면 그 경로를 남긴다. 원래 빈 {}·일부만 남은 객체는 남기지 않는다', () => {
		const r = sanitizeIdentityFields(
			JSON.parse(
				'{"patch":{"principle_checks":{"user_id":null,"constructor":"kept"},"meta":{}},"keep":{"a":1,"owner_id":null}}'
			),
			ctx
		);
		expect(r.emptiedPaths).toEqual(['patch.principle_checks']);
		expect(sanitizeIdentityFields({ a: { b: {} } }, ctx).emptiedPaths).toEqual([]);
	});
});
