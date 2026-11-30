import { describe, expect, it } from 'vitest';
import {
	orderPrincipleVersions,
	pickPrincipleVersion,
	type PrincipleVersionMeta
} from './versions';

const v = (
	report_date: string,
	id: string,
	updated_at = '2026-11-27T12:15:00Z'
): PrincipleVersionMeta => ({
	id,
	title: '나의 매매 원칙',
	report_date,
	version: 1,
	summary: null,
	updated_at
});
// 가짜 행. 10-12판이 나중에 적재돼도(updated_at 더 늦음) 현행은 report_date로 10-28판
const R1012 = v('2026-10-12', 'a', '2026-11-27T12:15:28Z');
const R1028 = v('2026-10-28', 'b', '2026-11-27T12:15:15Z');

describe('IP-1 원칙 버전 고르기', () => {
	it('현행 = report_date 최신(DB 순서·updated_at과 무관)', () => {
		const p = pickPrincipleVersion([R1012, R1028], null);
		expect(p.kind).toBe('ok');
		if (p.kind !== 'ok') return;
		expect(p.current.report_date).toBe('2026-10-28');
		expect(p.selected.id).toBe('b');
		expect(p.isCurrent).toBe(true);
		expect(p.history.map((h) => h.report_date)).toEqual(['2026-10-28', '2026-10-12']);
	});
	it('이전 버전 보기(?v=)', () => {
		const p = pickPrincipleVersion([R1028, R1012], '2026-10-12');
		expect(p).toMatchObject({ kind: 'ok', isCurrent: false });
		if (p.kind === 'ok') {
			expect(p.selected.id).toBe('a');
			expect(p.current.id).toBe('b');
		}
	});
	it('?v=가 현행 날짜면 현행', () => {
		expect(pickPrincipleVersion([R1012, R1028], '2026-10-28')).toMatchObject({ isCurrent: true });
	});
	it('없는 날짜 → not_found, 행 없음 → empty', () => {
		expect(pickPrincipleVersion([R1012, R1028], '2026-11-01').kind).toBe('not_found');
		expect(pickPrincipleVersion([], null).kind).toBe('empty');
	});
	it('같은 날짜(키 유일이라 실제로 없음)라도 updated_at 내림차순으로 고정, 입력 배열은 그대로', () => {
		const x = v('2026-11-01', 'x', '2026-11-01T00:00:00Z');
		const y = v('2026-11-01', 'y', '2026-11-02T00:00:00Z');
		const input = [x, R1028, y];
		expect(orderPrincipleVersions(input).map((r) => r.id)).toEqual(['y', 'x', 'b']);
		expect(input.map((r) => r.id)).toEqual(['x', 'b', 'y']);
	});
});
