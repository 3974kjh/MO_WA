/**
 * 읽기(GET) 경로의 렌더 캐시 해석(DESIGN §3-10).
 *
 * READ_RERENDER = false(기본, I-6): 읽기 경로는 **렌더러를 절대 부르지 않는다**(무료 Workers CPU 10ms 한도).
 * a) 현재 키 캐시가 맞으면 그대로.
 * b) 렌더러 버전만 다르면 PREVIOUS_RENDERER_VERSIONS 안의 직전 캐시(형태·class 검사 통과)를 그대로.
 * c) 쓸 캐시가 아예 없으면(행에 캐시 없음·리포트 version 불일치·형태 오류·목록 밖 버전) 같은 리포트(id·version)의
 *    body_md를 읽어 plain(이스케이프 평문, plainText.ts)으로 보인다. 본문을 못 읽으면 null(준비 중).
 * 렌더는 쓰기 시점(upsert_report)과 PM 일회성 백필 스크립트에서만 한다.
 *
 * READ_RERENDER = true(이전 동작, Q-6): **요청 단위로 그 리포트 하나만** 다시 렌더한다.
 * 렌더 함수·본문 읽기·저장은 주입받는다(이 모듈은 render.ts를 import하지 않는다). 규칙:
 * 1) 현재 키 캐시가 맞으면 그대로(렌더 0회).
 * 2) 렌더러 버전만 다른 경우에만 재렌더한다. 캐시 없음·리포트 version 불일치는 null(호출부 준비 중 문구).
 * 3) 대체 표시용 직전 캐시는 PREVIOUS_RENDERER_VERSIONS 안의 버전 + 형태·class 검사 통과만.
 * 4) 본문이 RERENDER_MAX_BYTES를 넘으면 렌더하지 않는다: 직전 캐시가 있으면 그것, 없으면 null(준비 중).
 * 5) 렌더 예외·대체 문구 결과 → 직전 캐시, 없으면 대체 문구(예외면 null).
 * 6) 성공이 RERENDER_BUDGET_MS를 넘어도 새 결과를 보이고 로그 한 줄(id·바이트·ms, 본문 없음).
 * 7) 저장(persist)은 있으면 시도만 하고 실패해도 응답은 그대로. 일괄 재렌더·백필은 하지 않는다.
 */
import type { RenderedReport } from '$lib/markdown/types';
import {
	type CacheKeyOptions,
	RERENDER_BUDGET_MS,
	RERENDER_MAX_BYTES,
	isRendererVersionMismatch,
	readStaleStoredRender,
	readStoredRender
} from './cacheRead';

/**
 * 읽기 경로 재렌더 스위치(I-6). 무료 Workers 플랜은 요청당 CPU 10ms라 24KB 재렌더(최악 ~55ms)가 한도를 넘을 수 있다.
 * 유료 플랜(CPU 한도 상향)이 확인되면 true로 바꿔 Q-6 재렌더를 다시 켠다. 켜도 RERENDER_MAX_BYTES·RERENDER_BUDGET_MS는 그대로.
 */
export const READ_RERENDER: boolean = false;

export interface StaleRenderDeps {
	/** 같은 리포트(id·version)의 body_md. 없거나 version이 바뀌었으면 null */
	loadBody: () => Promise<string | null>;
	render: (source: string) => RenderedReport;
	/** READ_RERENDER가 꺼졌을 때 캐시가 없으면 쓰는 평문 대체(렌더하지 않음) */
	plain: (source: string) => RenderedReport;
	/** 테스트·운영 전환용. 생략하면 READ_RERENDER */
	readRerender?: boolean;
	persist?: (rendered: RenderedReport) => Promise<void>;
	now?: () => number;
	log?: (message: string, data: Record<string, unknown>) => void;
}

const defaultLog = (message: string, data: Record<string, unknown>) => console.warn(message, data);

function utf8Bytes(s: string): number {
	return new TextEncoder().encode(s).length;
}

export async function resolveReportRender(
	columns: { body_blocks: unknown; toc: unknown },
	report: { id: string; version: number },
	opts: CacheKeyOptions,
	deps: StaleRenderDeps
): Promise<RenderedReport | null> {
	const current = readStoredRender(columns, report, opts);
	if (current) return current;
	const log = deps.log ?? defaultLog;
	const mismatch = isRendererVersionMismatch(columns, report, opts);
	const stale = mismatch ? readStaleStoredRender(columns, report, opts) : null;

	if (!(deps.readRerender ?? READ_RERENDER)) {
		if (stale) return stale;
		let body: string | null;
		try {
			body = await deps.loadBody();
		} catch {
			log('[report-render] plain body read failed', { id: report.id });
			return null;
		}
		return typeof body === 'string' ? deps.plain(body) : null;
	}

	if (!mismatch) return null;
	let body: string | null;
	try {
		body = await deps.loadBody();
	} catch {
		log('[report-render] rerender body read failed', { id: report.id });
		return stale;
	}
	if (typeof body !== 'string') return stale;
	const bytes = utf8Bytes(body);
	// 24KB를 넘으면 읽기 경로에서는 렌더하지 않는다: 직전 캐시가 있으면 그것, 없으면 null(준비 중). 코드 리뷰 L-1
	if (bytes > RERENDER_MAX_BYTES) return stale;

	const now = deps.now ?? (() => performance.now());
	const t0 = now();
	let rendered: RenderedReport;
	try {
		rendered = deps.render(body);
	} catch {
		log('[report-render] rerender failed', { id: report.id, bytes });
		return stale;
	}
	const ms = now() - t0;
	if (rendered.fallback) return stale ?? rendered;
	if (ms > RERENDER_BUDGET_MS) {
		log('[report-render] rerender over budget', { id: report.id, bytes, ms: Math.round(ms) });
	}
	if (deps.persist) {
		try {
			await deps.persist(rendered);
		} catch {
			log('[report-render] rerender persist failed', { id: report.id });
		}
	}
	return rendered;
}
