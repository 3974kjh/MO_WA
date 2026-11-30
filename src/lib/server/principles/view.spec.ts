/**
 * IP-1 buildPrinciplesView: 원문은 필요한 판만 읽는다(review Info-1), 화면 데이터에 원문·id 없음.
 */
import { describe, expect, it, vi } from 'vitest';
import { fixturePrincipleRows } from '$lib/fixtures/principles';
import { renderReport } from '$lib/server/markdown/render';
import { APPENDIX_SEARCH_LIMIT, REDIRECT_TO_CURRENT, buildPrinciplesView } from './view';
import type { PrincipleVersionMeta } from '$lib/principles/versions';
import { SPLIT_B_PRE_KEY } from '$lib/principles/doc';

const [cur, old] = fixturePrincipleRows();
function rows(nOlder: number) {
	const body = new Map<string, string>([[cur.id, cur.body_md!]]);
	const meta: PrincipleVersionMeta[] = [{ ...cur, summary: null }];
	for (let i = 0; i < nOlder; i++) {
		const id = `old-${i}`;
		const d = new Date(Date.UTC(2026, 9, 12 - i)).toISOString().slice(0, 10);
		meta.push({ ...old, id, report_date: d, summary: null });
		body.set(id, old.body_md!);
	}
	return { meta, body };
}
const setup = (nOlder: number) => {
	const { meta, body } = rows(nOlder);
	const readBodies = vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, body.get(id)!])));
	const readBody = vi.fn(async (r: PrincipleVersionMeta) => renderReport(body.get(r.id)!));
	return { meta, readBodies, readBody };
};

describe('IP-1 buildPrinciplesView 원문 읽기 범위(Info-1)', () => {
	it('현행: 현행 + 직전 + 부록 후보(최대 5)만 한 번에, 10판이어도', async () => {
		const { meta, readBodies, readBody } = setup(10);
		const v = await buildPrinciplesView(meta, null, readBody, readBodies);
		expect(readBodies).toHaveBeenCalledTimes(1);
		const ids = readBodies.mock.calls[0][0];
		expect(ids).toEqual([
			cur.id,
			...Array.from({ length: APPENDIX_SEARCH_LIMIT }, (_, i) => `old-${i}`)
		]);
		if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
		expect(v.history).toHaveLength(11);
		expect(v.history[0].chars).toBeGreaterThan(0);
		expect(v.history[10].chars).toBeNull();
		expect(v.changedFromPrev).toEqual(['8']);
		expect(v.appendix?.fromDate).toBe('2026-10-12');
		// 화면 데이터에 원문·행 id 없음
		const json = JSON.stringify(v);
		expect(json).not.toContain('body_md');
		expect(json).not.toContain(cur.id);
	});
	it('지난 판: 현행 + 선택 판만(부록 후보 없음)', async () => {
		const { meta, readBodies, readBody } = setup(10);
		const v = await buildPrinciplesView(meta, '2026-10-05', readBody, readBodies);
		expect(readBodies.mock.calls[0][0]).toEqual([cur.id, 'old-7']);
		if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
		expect(v.isCurrent).toBe(false);
		expect(v.doc?.sections.find((s) => s.id === 'sec-8')?.changed).toBe(true);
	});
	it('부록 끔: 현행 + 직전만', async () => {
		const { meta, readBodies, readBody } = setup(3);
		await buildPrinciplesView(meta, null, readBody, readBodies, { appendixOnCurrent: false });
		expect(readBodies.mock.calls[0][0]).toEqual([cur.id, 'old-0']);
	});
	it('원문 읽기 실패: 화면은 그대로(글자 수·바뀐 절·부록만 빠짐)', async () => {
		const { meta, readBody } = setup(1);
		const v = await buildPrinciplesView(meta, null, readBody, async () => {
			throw new Error('db');
		});
		if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
		expect(v.state).toBe('ok');
		expect(v.doc?.sections.length).toBeGreaterThan(0);
		expect(v.current?.chars).toBeNull();
		expect(v.changedFromPrev).toEqual([]);
		expect(v.appendix).toBeNull();
	});
	describe('렌더러 폴백이면 B 머리말 바뀜 키 없음(tip4 리뷰 Info-2)', () => {
		const ab = (pre: string) =>
			`# A. 요약\n\n## 1. a\n\nq\n\n# B. 상세\n\n${pre}\n\n## 2. b\n\nr\n`;
		const twoBodies = (curMd: string, oldMd: string) => {
			const meta: PrincipleVersionMeta[] = [
				{ ...cur, summary: null },
				{ ...old, id: 'info2-old', summary: null }
			];
			const body = new Map([
				[cur.id, curMd],
				['info2-old', oldMd]
			]);
			return {
				meta,
				readBodies: async (ids: string[]) => new Map(ids.map((id) => [id, body.get(id)!])),
				body
			};
		};
		it('정상 렌더: B 머리말만 바뀌면 그 키가 있다(대조)', async () => {
			const { meta, readBodies, body } = twoBodies(ab('머리 하나'), ab('머리 둘'));
			const v = await buildPrinciplesView(
				meta,
				null,
				async (r) => renderReport(body.get(r.id)!),
				readBodies,
				{ appendixOnCurrent: false }
			);
			if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
			expect(v.changedFromPrev).toEqual([SPLIT_B_PRE_KEY]);
		});
		it('렌더 오류 폴백: 키 없음', async () => {
			const { meta, readBodies, body } = twoBodies(ab('머리 하나'), ab('머리 둘'));
			const v = await buildPrinciplesView(
				meta,
				null,
				async (r) => ({ ...renderReport(body.get(r.id)!), fallback: 'render-error' as const }),
				readBodies,
				{ appendixOnCurrent: false }
			);
			if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
			expect(v.changedFromPrev).not.toContain(SPLIT_B_PRE_KEY);
		});
		it('크기 상한 초과(렌더러 too-large): 키 없음 — bHeadOf도 파싱 없이 null', async () => {
			const pad = '\n\n' + 'ㄱ'.repeat(70 * 1024); // 3바이트 × 70K > 200KB
			const { meta, readBodies, body } = twoBodies(ab('머리 하나') + pad, ab('머리 둘') + pad);
			const v = await buildPrinciplesView(
				meta,
				null,
				async (r) => renderReport(body.get(r.id)!),
				readBodies,
				{ appendixOnCurrent: false }
			);
			if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
			expect(renderReport(body.get(cur.id)!).fallback).toBe('too-large');
			expect(v.changedFromPrev).not.toContain(SPLIT_B_PRE_KEY);
		});
	});
});
