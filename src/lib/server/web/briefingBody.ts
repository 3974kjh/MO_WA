/**
 * FE-04 브리핑·분석 상세 본문 연결(운영 load 전용).
 *
 * 기본은 `reports.body_blocks`·`toc`에 저장된 렌더 캐시를 읽는다. 키(id + reports.version + RENDERER_VERSION + 옵션 지문)와
 * 형태·목차·class 검사를 모두 통과할 때만 돌려준다.
 * Q-6(DESIGN §3-10): 저장 키가 **렌더러 버전만** 다르면 그 리포트 하나의 body_md를 읽어 요청 안에서 한 번 다시 렌더한다
 * (staleRender.ts 규칙: 24KB 초과면 직전 캐시, 실패면 직전 캐시). 웹 경로는 캐시를 다시 쓰지 못한다(service_role RPC만) —
 * 다음 upsert_report가 새 캐시를 쓴다. 그 밖(행 없음·DB 오류·리포트 version 불일치·형태 오류)은 null(준비 중 문구).
 */
import type { RenderedReport } from '$lib/markdown/types';
import { readStoredRender } from '$lib/server/markdown/cacheRead';
import { renderReport } from '$lib/server/markdown/render';
import { resolveReportRender } from '$lib/server/markdown/staleRender';
import {
	getReportBodyForRerender,
	getReportRenderColumns,
	type RepoClient
} from '$lib/server/repo';

/**
 * 쓰기 시점 렌더(cached-render.ts buildWriteTimeCachedRender)가 기본 옵션으로 키를 만들므로
 * 읽기도 같은 옵션({})으로 키를 계산한다. 옵션을 바꾸면 양쪽을 같이 바꿔야 한다(지문이 달라 전부 미스).
 */
const STORED_RENDER_OPTIONS = {} as const;

export async function readBriefingBody(
	repo: RepoClient,
	meta: { id: string; version: number }
): Promise<RenderedReport | null> {
	try {
		const { data, error } = await getReportRenderColumns(repo, meta.id);
		if (error) {
			logReadFailure(error);
			return null;
		}
		// 메타를 읽은 뒤 리포트가 바뀌었으면(version 다름) 쓰지 않는다
		if (!data || data.version !== meta.version) return null;
		const hit = readStoredRender(data, meta, STORED_RENDER_OPTIONS);
		if (hit) return hit;
		return await resolveReportRender(data, meta, STORED_RENDER_OPTIONS, {
			loadBody: async () => {
				const r = await getReportBodyForRerender(repo, meta.id, meta.version);
				if (r.error) {
					logReadFailure(r.error);
					return null;
				}
				return r.data;
			},
			render: (src) => renderReport(src, STORED_RENDER_OPTIONS)
		});
	} catch (e) {
		logReadFailure(e);
		return null;
	}
}

/** DB 오류 원문은 서버 로그에만 남긴다(화면에는 준비 중 문구만) */
function logReadFailure(error: unknown) {
	const e = (typeof error === 'object' && error !== null ? error : {}) as {
		code?: unknown;
		message?: unknown;
	};
	console.error('[briefing-detail] render cache read failed', {
		code: e.code == null ? undefined : String(e.code),
		message: e.message == null ? String(error) : String(e.message)
	});
}
