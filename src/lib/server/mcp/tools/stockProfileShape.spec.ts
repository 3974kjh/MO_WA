/**
 * 묶음5c — 읽기용 가벼운 모양 검사(isRenderableProfile)가 쓰기 스키마(zod)와 타입 구조에서 어긋나지 않는지 지킨다.
 * 타입 변이 대조: 샘플 payload의 모든 노드를 "다른 종류" 값으로 바꿔 보고(원래 문자열 → 숫자·불리언·null·객체·배열 …),
 * zod가 받으면 가벼운 검사도 받고 zod가 거부하면 가벼운 검사도 거부해야 한다(길이·범위·정규식 같은 내용 규칙은
 * 종류가 같은 값에서만 갈리므로 이 대조에 안 걸린다). 읽기에서 안 보는 규칙은 아래 "내용 규칙" 시험이 못 박는다.
 */
import { describe, expect, it } from 'vitest';
import { sampleKrProfile, sampleSgovProfile } from '$lib/fixtures/stockProfile';
import { isRenderableProfile } from '$lib/stocks/profileShape';
import { normalizePayload, STOCK_PROFILE_SCHEMA_VERSION } from '$lib/stocks/profile';
import { stockProfilePayloadSchema } from './stockProfileSchema';

type Node = unknown;
const clone = <T>(v: T): T => structuredClone(v);
const kind = (v: Node): string =>
	v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v;

/** 모든 노드의 경로(루트 포함) */
function paths(v: Node, base: (string | number)[] = [], out: (string | number)[][] = []) {
	out.push(base);
	if (Array.isArray(v)) v.forEach((x, i) => paths(x, [...base, i], out));
	else if (v && typeof v === 'object')
		for (const k of Object.keys(v)) paths((v as Record<string, Node>)[k], [...base, k], out);
	return out;
}
function setAt(root: Node, path: (string | number)[], val: Node): Node {
	if (path.length === 0) return val;
	const r = clone(root) as Record<string | number, Node>;
	let cur = r;
	for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]] as Record<string | number, Node>;
	cur[path[path.length - 1]] = val;
	return r;
}
function getAt(root: Node, path: (string | number)[]): Node {
	let cur = root as Record<string | number, Node>;
	for (const k of path) cur = cur[k] as Record<string | number, Node>;
	return cur;
}

const REPLACEMENTS: Node[] = [null, 'x', 7, true, {}, [], [null]];

describe('5c: 읽기 모양 검사 ↔ 쓰기 스키마 타입 대조', () => {
	for (const [name, mk] of [
		['KR 샘플', () => sampleKrProfile('2026-11-20', 12)],
		['SGOV 샘플', () => sampleSgovProfile('2026-11-20', 12)]
	] as const) {
		it(`${name}: 정상 payload는 둘 다 통과, 모든 타입 변이에서 결과가 같다`, () => {
			const base = mk();
			expect(stockProfilePayloadSchema.safeParse(base).success).toBe(true);
			expect(isRenderableProfile(base, STOCK_PROFILE_SCHEMA_VERSION)).toBe(true);
			const diffs: string[] = [];
			let n = 0;
			for (const p of paths(base)) {
				const orig = getAt(base, p);
				for (const rep of REPLACEMENTS) {
					if (kind(rep) === kind(orig)) continue;
					// 원래 null인 자리에 문자열을 넣으면 내용 규칙(URL·열거형)으로 갈린다 — 종류 대조 밖
					if (orig === null && typeof rep === 'string') continue;
					const m = setAt(base, p, rep);
					const zod = stockProfilePayloadSchema.safeParse(m).success;
					const lite = isRenderableProfile(m);
					n++;
					if (zod !== lite)
						diffs.push(`${p.join('.')} → ${JSON.stringify(rep)} zod=${zod} lite=${lite}`);
				}
			}
			expect(n).toBeGreaterThan(300);
			expect(diffs).toEqual([]);
		});
	}

	it('정합성: ohlcv 순서·bench 길이·metrics 중복 key·재무표 길이는 둘 다 거부', () => {
		type Loose = {
			ohlcv: { rows: [string, ...number[]][] };
			bench: { close: unknown[] }[];
			metrics: { key: string }[];
			financials: { quarter: { rows: { values: unknown[] }[] } | null } | null;
		};
		const base = clone(sampleKrProfile('2026-11-20', 12)) as unknown as Loose;
		const cases: Array<[string, (p: Loose) => void]> = [
			['ohlcv 날짜 역순', (p) => p.ohlcv.rows.reverse()],
			['ohlcv 날짜 중복', (p) => (p.ohlcv.rows[1][0] = p.ohlcv.rows[0][0])],
			['bench 길이 불일치', (p) => p.bench[0]?.close.pop()],
			['metrics key 중복', (p) => (p.metrics[1].key = p.metrics[0].key)],
			['재무표 values 길이', (p) => p.financials?.quarter?.rows[0].values.pop()]
		];
		let ran = 0;
		for (const [label, f] of cases) {
			const p = clone(base);
			f(p);
			const zod = stockProfilePayloadSchema.safeParse(p).success;
			if (zod === true) continue; // 샘플에 해당 부분이 없으면(예: bench 없음) 건너뜀
			ran++;
			expect(isRenderableProfile(p), label).toBe(false);
		}
		expect(ran).toBeGreaterThanOrEqual(3);
	});

	it('버전: schema_version이 1이 아니면 거부, 생략하면 모양만 본다', () => {
		const p = sampleKrProfile('2026-11-20', 12);
		expect(isRenderableProfile(p, 1)).toBe(true);
		expect(isRenderableProfile(p, 2)).toBe(false);
		expect(isRenderableProfile(p, 0)).toBe(false);
		expect(isRenderableProfile(p)).toBe(true);
	});

	it('예외를 던지지 않는다: 이상한 루트·순환 아닌 깊은 값', () => {
		for (const v of [
			undefined,
			null,
			0,
			'',
			[],
			{},
			[[]],
			{ header: null },
			{ ohlcv: { rows: 'x' } }
		])
			expect(isRenderableProfile(v)).toBe(false);
	});

	it('내용 규칙은 읽기에서 보지 않는다(쓰기 몫): javascript: URL 문자열은 모양상 통과하지만 화면은 링크를 만들지 않는다', async () => {
		const p = clone(sampleKrProfile('2026-11-20', 12)) as unknown as {
			sources: { url: string | null }[];
		};
		p.sources[0].url = 'javascript:alert(1)';
		expect(isRenderableProfile(p)).toBe(true);
		expect(stockProfilePayloadSchema.safeParse(p).success).toBe(false);
		const { safeHref } = await import('$lib/stocks/profile');
		expect(safeHref(p.sources[0].url)).toBeNull();
		expect(normalizePayload(p)).not.toBeNull();
	});
	it('날짜 칸: Date로 읽을 수 없는 문자열은 거부(차트·기간 계산이 던지지 않게)', () => {
		for (const bad of ['x', '', '2026-13-45', '20261120', 'x'.repeat(300)]) {
			const a = clone(sampleKrProfile('2026-11-20', 12)) as unknown as {
				ohlcv: { rows: [string, ...number[]][] };
				flows: { date: string }[];
				schedule: { date: string }[];
				research: { date: string }[];
			};
			a.ohlcv.rows[11][0] = bad;
			expect(isRenderableProfile(a), `ohlcv ${bad.slice(0, 12)}`).toBe(false);
			for (const k of ['flows', 'schedule', 'research'] as const) {
				const b = clone(sampleKrProfile('2026-11-20', 12)) as unknown as typeof a;
				if (!b[k].length) continue;
				b[k][0].date = bad;
				expect(isRenderableProfile(b), `${k} ${bad.slice(0, 12)}`).toBe(false);
			}
		}
	});
});
