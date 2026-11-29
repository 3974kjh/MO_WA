import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { RenderedReport } from '$lib/markdown/types';
import { asSanitized } from './brand';
import {
	PREVIOUS_RENDERER_VERSIONS,
	RENDERER_VERSION,
	RERENDER_BUDGET_MS,
	RERENDER_MAX_BYTES,
	reportCacheKey
} from './cacheRead';
import { READ_RERENDER, resolveReportRender, type StaleRenderDeps } from './staleRender';

const root = new URL('../../../../', import.meta.url).pathname;
const PREV = PREVIOUS_RENDERER_VERSIONS[0];

function cols(id: string, version: number, rv: string, html = '<p>옛 결과</p>') {
	return {
		body_blocks: {
			key: reportCacheKey({ id, version }, {}, rv),
			bodyBlocks: { a: html, b: '', hasSplit: false }
		},
		toc: []
	};
}
const fresh = (text = '새 결과'): RenderedReport => ({
	a: asSanitized(`<p>${text}</p>`),
	b: asSanitized(''),
	hasSplit: false,
	toc: []
});

function deps(over: Omit<Partial<StaleRenderDeps>, 'log'> = {}) {
	const log = vi.fn<(m: string, d: Record<string, unknown>) => void>();
	return {
		loadBody: vi.fn(async (): Promise<string | null> => '## 본문'),
		render: vi.fn<(s: string) => RenderedReport>(() => fresh()),
		persist: vi.fn<(r: RenderedReport) => Promise<void>>(async () => {}),
		now: vi.fn(() => 0),
		plain: vi.fn<(s: string) => RenderedReport>(() => ({
			...fresh('평문'),
			fallback: 'plain-text'
		})),
		// 이 describe들은 스위치를 켠 이전 동작(Q-6)을 검사한다. 꺼진 기본 동작은 아래 I-6 describe
		readRerender: true,
		...over,
		log
	};
}
const R = { id: 'r1', version: 3 };

describe('Q-6 렌더러 버전 불일치: 요청 단위 재렌더 (DESIGN §3-10)', () => {
	it('1. 버전 불일치인 리포트만 한 번 렌더하고, 현재 버전 캐시인 다른 리포트는 0회', async () => {
		const d = deps();
		const out = await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
		expect(out?.a).toBe('<p>새 결과</p>');
		expect(d.render).toHaveBeenCalledOnce();
		const d2 = deps();
		const hit = await resolveReportRender(
			cols('r2', 1, RENDERER_VERSION, '<p>현재</p>'),
			{ id: 'r2', version: 1 },
			{},
			d2
		);
		expect(hit?.a).toBe('<p>현재</p>');
		expect(d2.render).not.toHaveBeenCalled();
		expect(d2.loadBody).not.toHaveBeenCalled();
	});
	it('2. 렌더 예외 → 직전 캐시', async () => {
		const d = deps({
			render: vi.fn(() => {
				throw new Error('boom');
			})
		});
		const out = await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
		expect(out?.a).toBe('<p>옛 결과</p>');
		expect(JSON.stringify(d.log.mock.calls)).not.toContain('boom');
	});
	it('3. 대체 문구 결과(fallback) → 직전 캐시', async () => {
		const d = deps({
			render: vi.fn(() => ({ ...fresh('표시 불가'), fallback: 'render-error' as const }))
		});
		expect((await resolveReportRender(cols('r1', 3, PREV), R, {}, d))?.a).toBe('<p>옛 결과</p>');
	});
	it('4. 24KB 초과 + 직전 캐시 있음 → 렌더 0회, 직전 캐시', async () => {
		const d = deps({
			loadBody: vi.fn(async () => '가'.repeat(Math.ceil(RERENDER_MAX_BYTES / 3) + 1))
		});
		const out = await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
		expect(out?.a).toBe('<p>옛 결과</p>');
		expect(d.render).not.toHaveBeenCalled();
	});
	it('5. 24KB 초과 + 직전 캐시 없음(목록 밖 버전) → 렌더하지 않고 null(준비 중), 코드 리뷰 L-1', async () => {
		const d = deps({ loadBody: vi.fn(async () => 'a'.repeat(RERENDER_MAX_BYTES + 1)) });
		const out = await resolveReportRender(cols('r1', 3, 'fe14-r9'), R, {}, d);
		expect(d.render).not.toHaveBeenCalled();
		expect(out).toBeNull();
		// 경계: 정확히 24KB는 렌더한다
		const d2 = deps({ loadBody: vi.fn(async () => 'a'.repeat(RERENDER_MAX_BYTES)) });
		expect((await resolveReportRender(cols('r1', 3, 'fe14-r9'), R, {}, d2))?.a).toBe(
			'<p>새 결과</p>'
		);
	});
	it('6. 목록 밖 이전 버전 캐시는 대체 표시로 쓰지 않는다', async () => {
		const d = deps({
			render: vi.fn(() => {
				throw new Error('x');
			})
		});
		expect(await resolveReportRender(cols('r1', 3, 'fe14-r9'), R, {}, d)).toBeNull();
	});
	it('7. 형태·class 검사에 실패한 직전 캐시는 쓰지 않는다', async () => {
		const bad = cols('r1', 3, PREV, '<p class="evil">x</p>');
		const d = deps({
			render: vi.fn(() => {
				throw new Error('x');
			})
		});
		expect(await resolveReportRender(bad, R, {}, d)).toBeNull();
		const shape = { ...cols('r1', 3, PREV), toc: 'nope' };
		expect(
			await resolveReportRender(
				shape,
				R,
				{},
				deps({
					render: vi.fn(() => {
						throw new Error('x');
					})
				})
			)
		).toBeNull();
	});
	it('8. 저장 실패해도 응답은 새 결과', async () => {
		const d = deps({
			persist: vi.fn(async () => {
				throw new Error('rpc down');
			})
		});
		const out = await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
		expect(out?.a).toBe('<p>새 결과</p>');
		expect(d.persist).toHaveBeenCalledOnce();
	});
	it('9. 예산(ms) 초과 성공 → 새 결과 + 로그 한 줄(id·바이트·ms, 본문 없음)', async () => {
		let t = 0;
		const d = deps({
			now: vi.fn(() => (t += RERENDER_BUDGET_MS + 5)),
			loadBody: vi.fn(async () => '비밀 본문')
		});
		const out = await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
		expect(out?.a).toBe('<p>새 결과</p>');
		expect(d.log).toHaveBeenCalledOnce();
		const [msg, data] = d.log.mock.calls[0];
		expect(msg).toBe('[report-render] rerender over budget');
		expect(Object.keys(data).sort()).toEqual(['bytes', 'id', 'ms']);
		expect(JSON.stringify(d.log.mock.calls)).not.toContain('비밀 본문');
	});
	it('9b. 로그 기준은 60ms(PM 승인 2026-11-29): 45ms 성공은 로그 없음, 61ms는 로그, 둘 다 같은 새 결과', async () => {
		expect(RERENDER_BUDGET_MS).toBe(60);
		for (const [ms, logged] of [
			[45, false],
			[60, false],
			[61, true]
		] as const) {
			let t = 0;
			const d = deps({ now: vi.fn(() => (t += ms)) });
			const out = await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
			expect(out?.a).toBe('<p>새 결과</p>');
			expect(d.log.mock.calls.length > 0).toBe(logged);
		}
	});
	it('10. 다른 리포트 캐시는 바뀌지 않는다(저장은 그 리포트 결과 하나만)', async () => {
		const other = cols('r2', 1, PREV);
		const before = JSON.stringify(other);
		const d = deps();
		await resolveReportRender(cols('r1', 3, PREV), R, {}, d);
		expect(JSON.stringify(other)).toBe(before);
		expect(d.persist).toHaveBeenCalledOnce();
		expect(d.persist).toHaveBeenCalledWith(expect.objectContaining({ a: '<p>새 결과</p>' }));
	});
	it('11. 백필은 PM 일회성 스크립트(scripts/backfill-render-cache/) 한 곳뿐이고 앱 코드는 그것을 부르지 않는다', () => {
		// v1.3: PM 요청(2026-11-29)으로 일회성 백필을 추가했다. 그 밖의 scripts/에는 재렌더·백필이 없어야 한다
		const files = readdirSync(join(root, 'scripts'), { recursive: true }).map(String);
		const hits = files.filter((f) => {
			if (!/\.(m?[jt]s|sh|sql)$/.test(f)) return false;
			if (f.startsWith('backfill-render-cache/')) return false;
			const src = readFileSync(join(root, 'scripts', f), 'utf8');
			return /resolveReportRender|staleRender|rerender|backfill.*render|render.*backfill/i.test(
				src
			);
		});
		expect(hits).toEqual([]);
		const app = readdirSync(join(root, 'src'), { recursive: true })
			.map(String)
			.filter((f) => /\.(ts|js|svelte)$/.test(f))
			.filter((f) => /backfill-render-cache/.test(readFileSync(join(root, 'src', f), 'utf8')));
		expect(app.filter((f) => !f.endsWith('staleRender.spec.ts'))).toEqual([]);
	});

	it('캐시 없음·리포트 version 불일치 → 렌더하지 않고 null(준비 중)', async () => {
		const d = deps();
		expect(await resolveReportRender({ body_blocks: null, toc: null }, R, {}, d)).toBeNull();
		expect(await resolveReportRender(cols('r1', 2, PREV), R, {}, d)).toBeNull();
		expect(d.loadBody).not.toHaveBeenCalled();
		expect(d.render).not.toHaveBeenCalled();
	});
	it('본문 읽기 실패·없음 → 직전 캐시', async () => {
		expect(
			(
				await resolveReportRender(
					cols('r1', 3, PREV),
					R,
					{},
					deps({ loadBody: vi.fn(async () => null) })
				)
			)?.a
		).toBe('<p>옛 결과</p>');
		expect(
			(
				await resolveReportRender(
					cols('r1', 3, PREV),
					R,
					{},
					deps({
						loadBody: vi.fn(async () => {
							throw new Error('db');
						})
					})
				)
			)?.a
		).toBe('<p>옛 결과</p>');
	});
});

describe('I-6 READ_RERENDER = false: 읽기 경로는 렌더러를 부르지 않는다', () => {
	const off = (over: Omit<Partial<StaleRenderDeps>, 'log'> = {}) => {
		const d = deps(over);
		delete (d as { readRerender?: boolean }).readRerender; // 상수 기본값을 그대로 쓴다
		return d;
	};
	it('상수 기본값은 false', () => {
		expect(READ_RERENDER).toBe(false);
	});
	it('캐시 적중: 렌더·본문 읽기·평문 0회', async () => {
		const d = off();
		const out = await resolveReportRender(cols('r1', 3, RENDERER_VERSION, '<p>현재</p>'), R, {}, d);
		expect(out?.a).toBe('<p>현재</p>');
		expect(d.render).not.toHaveBeenCalled();
		expect(d.loadBody).not.toHaveBeenCalled();
		expect(d.plain).not.toHaveBeenCalled();
		expect(d.persist).not.toHaveBeenCalled();
	});
	it('렌더러 버전만 다름(fe15-r4): 직전 캐시를 그대로, 렌더 0회', async () => {
		const d = off();
		const out = await resolveReportRender(cols('r1', 3, PREV, '<p>옛 결과</p>'), R, {}, d);
		expect(out?.a).toBe('<p>옛 결과</p>');
		expect(d.render).not.toHaveBeenCalled();
		expect(d.loadBody).not.toHaveBeenCalled();
		expect(d.persist).not.toHaveBeenCalled();
	});
	it('캐시 없음: 본문을 읽어 평문으로, 렌더 0회', async () => {
		const d = off();
		const out = await resolveReportRender({ body_blocks: null, toc: null }, R, {}, d);
		expect(out?.fallback).toBe('plain-text');
		expect(d.plain).toHaveBeenCalledWith('## 본문');
		expect(d.render).not.toHaveBeenCalled();
		expect(d.persist).not.toHaveBeenCalled();
	});
	it.each([
		['목록 밖 렌더러 버전', cols('r1', 3, 'fe14-r1')],
		['리포트 version 불일치(옛 본문 캐시)', cols('r1', 2, RENDERER_VERSION)],
		['형태 오류', { body_blocks: { key: reportCacheKey(R), bodyBlocks: 'x' }, toc: [] }],
		[
			'직전 버전이지만 형태 오류',
			{ body_blocks: { key: reportCacheKey(R, {}, PREV), bodyBlocks: 1 }, toc: [] }
		]
	])('쓸 캐시가 없는 경우(%s)도 평문, 렌더 0회', async (_n, c) => {
		const d = off();
		const out = await resolveReportRender(c, R, {}, d);
		expect(out?.fallback).toBe('plain-text');
		expect(d.render).not.toHaveBeenCalled();
	});
	it('24KB 초과 본문도 렌더 없이 평문', async () => {
		const big = 'x'.repeat(RERENDER_MAX_BYTES + 10);
		const d = off({ loadBody: vi.fn(async () => big) });
		const out = await resolveReportRender({ body_blocks: null, toc: null }, R, {}, d);
		expect(out?.fallback).toBe('plain-text');
		expect(d.plain).toHaveBeenCalledWith(big);
		expect(d.render).not.toHaveBeenCalled();
	});
	it('본문을 못 읽으면(null·예외) null(준비 중), 본문 없이 로그', async () => {
		const d1 = off({ loadBody: vi.fn(async () => null) });
		expect(await resolveReportRender({ body_blocks: null, toc: null }, R, {}, d1)).toBeNull();
		const d2 = off({
			loadBody: vi.fn(async () => {
				throw new Error('db');
			})
		});
		expect(await resolveReportRender({ body_blocks: null, toc: null }, R, {}, d2)).toBeNull();
		expect(d2.log).toHaveBeenCalledWith('[report-render] plain body read failed', { id: 'r1' });
		expect(d2.render).not.toHaveBeenCalled();
	});
});
