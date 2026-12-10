import { describe, expect, it } from 'vitest';
import {
	checkPrincipleChecks,
	kstDay,
	checkReviewMd,
	countBreaks,
	PRINCIPLE_CLAUSE_IDS,
	readPrincipleChecks,
	reviewState,
	toJournalReview
} from './review';
import { PRINCIPLE_CLAUSES } from '$lib/principles/clauses';

describe('B7 복기 검사', () => {
	it('조항 ID는 PRINCIPLE_CLAUSES와 같다(7개)', () => {
		expect(PRINCIPLE_CLAUSE_IDS).toEqual(Object.keys(PRINCIPLE_CLAUSES));
		expect(PRINCIPLE_CLAUSE_IDS).toHaveLength(7);
	});
	it("봇은 kept·na만, 'broken'은 R-PERM-19 · 사용자는 broken 가능 · 결과는 조항 순서", () => {
		const raw = { 'TR-12-STOP-LINE': 'kept', 'TR-08-PLAN-FIELDS': 'na' };
		const b = checkPrincipleChecks(raw, 'bot');
		expect(b.ok && Object.keys(b.value)).toEqual(['TR-08-PLAN-FIELDS', 'TR-12-STOP-LINE']);
		const x = checkPrincipleChecks({ 'TR-12-STOP-LINE': 'broken' }, 'bot');
		expect(!x.ok && x.issues.map((i) => i.rule)).toEqual(['R-PERM-19']);
		expect(checkPrincipleChecks({ 'TR-12-STOP-LINE': 'broken' }, 'user').ok).toBe(true);
	});
	it('모르는 조항·값·객체 아님은 R-VAL-J11(__proto__ 포함)', () => {
		for (const raw of [
			{ 'TR-99': 'kept' },
			{ 'TR-12-STOP-LINE': 'KEPT' },
			{ 'TR-12-STOP-LINE': null },
			JSON.parse('{"__proto__":"kept"}'),
			[],
			'x',
			null
		]) {
			const r = checkPrincipleChecks(raw, 'user');
			expect(r.ok, JSON.stringify(raw)).toBe(false);
			expect(!r.ok && r.issues[0].rule).toBe('R-VAL-J11');
		}
	});
	it('review_md: 다듬고 빈 글은 null, 4,000자(코드 포인트) 초과·문자열 아님은 R-VAL-J10', () => {
		expect(checkReviewMd('  a  ')).toEqual({ ok: true, value: 'a' });
		expect(checkReviewMd('   ')).toEqual({ ok: true, value: null });
		expect(checkReviewMd(null)).toEqual({ ok: true, value: null });
		expect(checkReviewMd('가'.repeat(4000)).ok).toBe(true);
		expect(checkReviewMd('😀'.repeat(4000)).ok).toBe(true);
		const long = checkReviewMd('a'.repeat(4001));
		expect(!long.ok && long.issues[0].rule).toBe('R-VAL-J10');
		expect(checkReviewMd(3).ok).toBe(false);
	});
	it('상태: 확정·초안·없음, 읽기는 모르는 값을 버리고 어김을 센다', () => {
		expect(reviewState({ review_md: null, reviewed_at: 'x', principle_checks: {} })).toBe('done');
		expect(reviewState({ review_md: 'a', reviewed_at: null, principle_checks: {} })).toBe('draft');
		expect(
			reviewState({
				review_md: null,
				reviewed_at: null,
				principle_checks: { 'TR-12-STOP-LINE': 'na' }
			})
		).toBe('draft');
		expect(reviewState({ review_md: null, reviewed_at: null, principle_checks: {} })).toBe('none');
		expect(
			readPrincipleChecks({ 'TR-12-STOP-LINE': 'broken', x: 'kept', 'TR-09-NO-MERGE': 1 })
		).toEqual({ 'TR-12-STOP-LINE': 'broken' });
		expect(readPrincipleChecks('[]')).toEqual({});
		const n = countBreaks([
			{ principle_checks: { 'TR-12-STOP-LINE': 'broken' } },
			{ principle_checks: { 'TR-12-STOP-LINE': 'broken', 'TR-09-NO-MERGE': 'broken' } },
			{ principle_checks: null }
		]);
		expect(n['TR-12-STOP-LINE']).toBe(2);
		expect(n['TR-09-NO-MERGE']).toBe(1);
		expect(n['TR-08-PLAN-FIELDS']).toBe(0);
		expect(toJournalReview({ id: 'a', source_bot_id: '' }).by_bot).toBe(false);
	});

	it('R1 Nit 2: 키가 조항 수보다 많으면 issue 하나, 응답은 작다(허용 목록은 한 번)', () => {
		const many = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, 'kept']));
		const r = checkPrincipleChecks(many, 'bot');
		expect(!r.ok && r.issues).toHaveLength(1);
		expect(JSON.stringify(r).length).toBeLessThan(1000);
		// 조항 수 이하의 모르는 키: 허용 목록은 첫 issue에만
		const few = checkPrincipleChecks({ a: 'kept', b: 'kept', c: 'kept' }, 'user');
		expect(!few.ok && few.issues.filter((i) => i.message.includes('allowed:'))).toHaveLength(1);
	});
	it('R1 Nit 1: __proto__·constructor 키(own)는 모르는 조항으로 거부', () => {
		for (const raw of ['{"__proto__":"kept"}', '{"constructor":"kept"}', '{"toString":"kept"}']) {
			const r = checkPrincipleChecks(JSON.parse(raw), 'user');
			expect(!r.ok && r.issues[0].rule, raw).toBe('R-VAL-J11');
		}
	});
	it('R1 L-1: 확정 시각은 KST 날짜로(UTC 15시 이후는 다음 날)', () => {
		expect(kstDay('2026-12-09T22:30:00Z')).toBe('2026-12-10'); // 07:30 KST
		expect(kstDay('2026-12-09T14:59:59Z')).toBe('2026-12-09');
		expect(kstDay('2026-12-09T15:00:00+00:00')).toBe('2026-12-10');
		expect(kstDay('2026-12-10T00:30:00+09:00')).toBe('2026-12-10');
		expect(kstDay('garbage-date')).toBe('garbage-da');
	});
});
