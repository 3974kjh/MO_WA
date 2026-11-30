/**
 * R-FMT-14 리치 블록 시간 예산(코드 리뷰 M-2 선형 시간, PM 200KB 상한까지 선형) — richReview.spec.ts에서 옮김.
 * 시간 측정이라 CPU 부하에 민감해 기본 vitest 스위트에서 뺐다(리뷰 Info-2, I-10과 같은 방식).
 * `pnpm test:perf`로 돌린다(vite.config.ts의 perf 프로젝트, MOWA_PERF=1일 때만 생김, 재시도 2회). 게이트 스크립트도 돌린다.
 */
import { describe, expect, it } from 'vitest';
import { buildWriteTimeCachedRender } from '$lib/server/mcp/tools/cached-render';
import { MAX_REPORT_BYTES, renderReport } from './render';
import { htmlClassesAllowed } from './richClasses';

/** 같은 입력을 n번 렌더한 가장 빠른 시간(ms). 다른 테스트 워커 간섭을 줄인다 */
function minMs(src: string, n = 3, fn: (s: string) => unknown = renderReport): number {
	fn(src); // 첫 실행(JIT·GC 준비)은 버린다
	let best = Infinity;
	for (let i = 0; i < n; i++) {
		const t = performance.now();
		fn(src);
		best = Math.min(best, performance.now() - t);
	}
	return best;
}
const fill = (bytes: number, unit: string) =>
	unit.repeat(Math.floor(bytes / new TextEncoder().encode(unit).length));

describe('M-2 선형 시간 분리: 시간', () => {
	it('공백 20KB 항목(kpi·갈래) 렌더 < 50ms', () => {
		const ws = ' '.repeat(20 * 1024);
		expect(minMs(`:::kpi\n- a${ws}b\n:::`)).toBeLessThan(50);
		expect(minMs(`:::flow\n- ? q\n  - a${ws}b\n:::`)).toBeLessThan(50);
		expect(minMs(`:::kpi\n- a${ws}: b\n:::`)).toBeLessThan(50);
	});
	it('upsert_report 쓰기 경로(buildWriteTimeCachedRender)도 같은 입력에서 < 50ms', () => {
		const ws = ' '.repeat(20 * 1024);
		const w = (s: string) => buildWriteTimeCachedRender({ id: 'r1', version: 1, body_md: s });
		expect(w(`:::kpi\n- a${ws}b\n:::`)).not.toBeNull();
		expect(minMs(`:::kpi\n- a${ws}b\n:::`, 3, w)).toBeLessThan(50);
		expect(minMs(`:::flow\n- ? q\n  - a${ws}b\n:::`, 3, w)).toBeLessThan(50);
	});
});

/** 리치 문법 최악 입력의 읽기 경로 목표. RERENDER_BUDGET_MS(로그 기준, 60)와 별개로 원래 30ms를 지킨다 */
const READ_PATH_TARGET_MS = 30;
/** 리치 문법을 노린 최악 입력. 24KB(읽기 경로 상한)와 200KB(쓰기 경로 상한) */
const WORST: Record<string, (bytes: number) => string> = {
	'공백 kpi': (n) => `:::kpi\n- a${' '.repeat(n - 20)}b\n:::`,
	'공백 갈래': (n) => `:::flow\n- ? q\n  - a${' '.repeat(n - 40)}b\n:::`,
	'전각 공백 kpi': (n) => `:::kpi\n- a${fill(n - 20, '\u3000')}b\n:::`,
	'닫지 않은 ::: 반복': (n) => fill(n, ':::flow x\n- a | b\n'),
	'긴 화살표 줄': (n) => `:::flow\n- ? q\n  - ${fill(n - 30, '→ ')}\n:::`,
	'긴 콜론 줄': (n) => `:::kpi\n- ${fill(n - 20, ': ')}\n:::`,
	'| 반복 회차': (n) => `:::tranche\n- ${fill(n - 30, '| ')}\n:::`
};

describe('최악 입력 시간 예산(PM: 200KB 상한까지 선형)', () => {
	it.each(Object.keys(WORST))('%s: 24KB < 30ms(로그 기준 60ms보다 엄격), 200KB < 200ms', (k) => {
		const small = minMs(WORST[k](24 * 1024));
		const big = minMs(WORST[k](MAX_REPORT_BYTES - 64), 2);
		console.log(`[R-FMT-14 worst] ${k}: 24KB ${small.toFixed(1)}ms · 200KB ${big.toFixed(1)}ms`);
		expect(small).toBeLessThan(READ_PATH_TARGET_MS);
		expect(big).toBeLessThan(200);
	});
	it('요소가 많은 입력(흐름 노드·KPI 행·체크리스트·표·[[)은 크기에 비례(200KB/50KB < 10배, 이차면 16배)', () => {
		const dense: Record<string, (n: number) => string> = {
			'흐름 노드': (n) => `:::flow\n${fill(n - 20, '- s | d\n')}:::`,
			'KPI 행': (n) => `:::kpi\n${fill(n - 20, '- a: 1\n')}:::`,
			체크리스트: (n) => fill(n, '- [ ] x\n'),
			// markdown-it 자체가 `[`마다 링크를 시도한다(기존 파이프라인 비용, 선형)
			'[[ 반복': (n) => fill(n, '[['),
			'숫자 표': (n) => `| a | b |\n|---|---|\n${fill(n - 30, '| +1% | — |\n')}`
		};
		for (const [k, g] of Object.entries(dense)) {
			const a = minMs(g(50 * 1024), 2);
			const b = minMs(g(MAX_REPORT_BYTES - 64), 2);
			const small = minMs(g(24 * 1024), 2);
			console.log(
				`[R-FMT-14 dense] ${k}: 24KB ${small.toFixed(0)}ms · 50KB ${a.toFixed(0)}ms · 200KB ${b.toFixed(0)}ms · 비율 ${(b / a).toFixed(1)}`
			);
			expect(b / a).toBeLessThan(10);
		}
	}, 120_000);
});

describe('L-2 캐시 class 검사: 시간', () => {
	it('400KB 검사도 선형(< 50ms)', () => {
		const t = performance.now();
		htmlClassesAllowed(fill(400 * 1024, '<p title="a>b" class="tbl">'));
		expect(performance.now() - t).toBeLessThan(50);
	});
});
