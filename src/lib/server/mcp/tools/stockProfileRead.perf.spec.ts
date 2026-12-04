/**
 * 묶음5c — 종목 리포트 상세 읽기 경로(모양 검사 + 정규화) CPU 경보. 무료 Workers 10ms 한도 안에서 넉넉해야 한다.
 * 리뷰 L-r1-1: 예전에는 읽을 때마다 쓰기용 zod 전체를 돌려 전형 19KB가 콜드 ~10ms·웜 1~2ms였다.
 * - "콜드" = 모듈을 새로 불러온 직후 첫 호출(vi.resetModules + 동적 import). 새 격리 환경의 첫 요청에 가깝다.
 * - 전형 = 샘플 244봉(≈19KB), 최대 = 260봉 + 본문을 DB 상한(96KB) 가까이 채운 payload.
 * 시간 측정이라 `pnpm test:perf`(MOWA_PERF=1)로만 돈다(재시도 2회).
 */
import { describe, expect, it, vi } from 'vitest';
import { sampleKrProfile } from '$lib/fixtures/stockProfile';
import { STOCK_PROFILE_MAX_BYTES } from '$lib/stocks/profile';
import { jsonbTextBytes, stockProfilePayloadSchema } from './stockProfileSchema';

/** 한글 본문으로 DB 상한 가까이 채운 최대 payload(스키마 통과) */
function maxPayload() {
	const p = structuredClone(sampleKrProfile('2026-11-20', 260)) as unknown as Record<
		string,
		unknown
	>;
	const para = '가나다라마바사아자차카타파하'.repeat(40).slice(0, 500); // 500자 ≈ 1.5KB
	p.rationale = Array.from({ length: 8 }, (_, i) => ({
		heading: `근거 ${i + 1}`,
		paragraphs: Array.from({ length: 6 }, () => para)
	}));
	return p;
}

const wire = (v: unknown) => JSON.parse(JSON.stringify(v)); // DB가 돌려주는 새 객체(공유 참조 없음)

async function measure(payload: unknown) {
	vi.resetModules();
	const shape = await import('$lib/stocks/profileShape');
	const prof = await import('$lib/stocks/profile');
	const read = (raw: unknown) => {
		const ok = shape.isRenderableProfile(raw, 1);
		return ok ? prof.normalizePayload(raw) : null;
	};
	const t0 = performance.now();
	const first = read(wire(payload));
	const cold = performance.now() - t0;
	expect(first).not.toBeNull();
	let warm = Infinity;
	for (let i = 0; i < 20; i++) {
		const raw = wire(payload);
		const t = performance.now();
		read(raw);
		warm = Math.min(warm, performance.now() - t);
	}
	return { cold, warm };
}

describe('종목 리포트 읽기 경로 CPU', () => {
	it('전형(≈19KB): 콜드 3ms 안, 웜 1ms 안', async () => {
		const p = sampleKrProfile('2026-11-20', 244);
		const bytes = jsonbTextBytes(p);
		expect(bytes).toBeGreaterThan(15_000);
		expect(bytes).toBeLessThan(25_000);
		const { cold, warm } = await measure(p);
		expect(cold).toBeLessThan(3);
		expect(warm).toBeLessThan(1);
	});
	it('최대(≈96KB): 콜드 6ms 안, 웜 2ms 안', async () => {
		const p = maxPayload();
		const bytes = jsonbTextBytes(p);
		expect(bytes).toBeGreaterThan(90_000);
		expect(bytes).toBeLessThanOrEqual(STOCK_PROFILE_MAX_BYTES);
		expect(stockProfilePayloadSchema.safeParse(p).success).toBe(true);
		const { cold, warm } = await measure(p);
		expect(cold).toBeLessThan(6);
		expect(warm).toBeLessThan(2);
	});
});
