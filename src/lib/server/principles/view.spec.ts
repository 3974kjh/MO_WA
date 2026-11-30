/**
 * IP-1 buildPrinciplesView: 원문은 필요한 판만 읽는다(review Info-1), 화면 데이터에 원문·id 없음.
 */
import { describe, expect, it, vi } from 'vitest';
import { fixturePrincipleRows } from '$lib/fixtures/principles';
import { renderReport } from '$lib/server/markdown/render';
import {
	APPENDIX_SEARCH_LIMIT,
	REDIRECT_TO_CURRENT,
	SHAPE_MEMO_MAX,
	SHAPE_MEMO_MAX_BYTES,
	buildPrinciplesView,
	clearShapeMemo,
	shapeMemoSize
} from './view';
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

describe('절 나누기 메모(후속 4 L-4)', () => {
	const ok = (v: Awaited<ReturnType<typeof buildPrinciplesView>>) => {
		if (v === REDIRECT_TO_CURRENT) throw new Error('unexpected');
		return v;
	};
	it('같은 판·같은 렌더면 다시 나누지 않고(조각이 같은 값), 받은 쪽이 바꿔도 메모는 그대로', async () => {
		clearShapeMemo();
		const { meta, readBodies, readBody } = setup(3);
		const v1 = ok(await buildPrinciplesView(meta, null, readBody, readBodies));
		const v2 = ok(await buildPrinciplesView(meta, null, readBody, readBodies));
		expect(v2).toEqual(v1);
		// 다시 파싱하지 않음: 조각 글자는 같은 값, body 객체는 사본(Nit-1: 받은 쪽 변이가 메모로 새지 않게)
		expect(v2.doc!.sections[0].body.a).toBe(v1.doc!.sections[0].body.a);
		expect(v2.doc!.sections[0].body).not.toBe(v1.doc!.sections[0].body);
		expect(v2.appendix?.section.body).toEqual(v1.appendix?.section.body);
		if (v2.appendix) expect(v2.appendix.section.body).not.toBe(v1.appendix!.section.body);
		const snap = structuredClone(v2);
		v1.doc!.sections[0].changed = !v1.doc!.sections[0].changed;
		(v1.doc!.sections[0].body as { a: string }).a = 'MUTATED';
		if (v1.appendix) (v1.appendix.section.body as { a: string }).a = 'MUTATED';
		v1.doc!.sections.pop();
		if (v1.doc!.memo) v1.doc!.memo.lines = -1;
		const v3 = ok(await buildPrinciplesView(meta, null, readBody, readBodies));
		expect(v3).toEqual(snap);
	});
	it('같은 판 id라도 렌더 결과가 다르면(렌더러 교체·평문 대체) 다시 나눈다; changed가 다르면 따로', async () => {
		clearShapeMemo();
		const { meta, readBodies } = setup(3);
		const md = (await readBodies([cur.id])).get(cur.id)!;
		const plain = vi.fn(async () => ({ ...renderReport(md), fallback: 'plain-text' as const }));
		const rich = vi.fn(async () => renderReport(md));
		const a = ok(await buildPrinciplesView(meta, null, rich, readBodies));
		const b = ok(await buildPrinciplesView(meta, null, plain, readBodies));
		expect(b.doc!.plain).toBe(true);
		expect(a.doc!.plain).toBe(false);
		const past = ok(await buildPrinciplesView(meta, '2026-10-12', rich, readBodies));
		expect(past.doc!.sections.some((s) => s.changed)).toBe(true);
		// 같은 지난 판·같은 렌더라도 현행이 같아져 changed가 비면 따로 계산
		const sameBodies = vi.fn(async (ids: string[]) => {
			const m = await readBodies(ids);
			const oldMd = (await readBodies(['old-0'])).get('old-0')!;
			return new Map([...m].map(([id]) => [id, oldMd]));
		});
		const oldRender = vi.fn(async () => renderReport((await readBodies(['old-0'])).get('old-0')!));
		const p1 = ok(await buildPrinciplesView(meta, '2026-10-12', oldRender, readBodies));
		const p2 = ok(await buildPrinciplesView(meta, '2026-10-12', oldRender, sameBodies));
		expect(p1.doc!.sections.some((s) => s.changed)).toBe(true);
		expect(p2.doc!.sections.some((s) => s.changed)).toBe(false);
		const again = ok(await buildPrinciplesView(meta, null, rich, readBodies));
		expect(again).toEqual(a);
	});
	it('크기는 상한까지(오래된 것부터 버림)', async () => {
		clearShapeMemo();
		const { meta, readBodies, readBody } = setup(SHAPE_MEMO_MAX * 2);
		for (const r of meta.slice(1))
			await buildPrinciplesView(meta, r.report_date, readBody, readBodies);
		expect(shapeMemoSize()).toBeLessThanOrEqual(SHAPE_MEMO_MAX * 2);
		expect(shapeMemoSize()).toBeGreaterThan(0);
		clearShapeMemo();
		expect(shapeMemoSize()).toBe(0);
	});
	it('렌더 결과가 SHAPE_MEMO_MAX_BYTES(추정)보다 크면 기억하지 않는다(리뷰 Info: 격리당 메모리 상한)', async () => {
		clearShapeMemo();
		const { meta, readBodies } = setup(3);
		const md = (await readBodies([cur.id])).get(cur.id)!;
		const base = renderReport(md);
		const pad = '<p>x</p>'.repeat(Math.ceil(SHAPE_MEMO_MAX_BYTES / 2 / 8) + 1);
		const big = vi.fn(async () => ({ ...base, a: (base.a + pad) as typeof base.a }));
		await buildPrinciplesView(meta, null, big, readBodies);
		expect(shapeMemoSize()).toBe(0);
		await buildPrinciplesView(
			meta,
			null,
			vi.fn(async () => base),
			readBodies
		);
		expect(shapeMemoSize()).toBeGreaterThan(0);
		clearShapeMemo();
	});
});
