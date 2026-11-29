/**
 * FE-04 브리핑·분석 상세 본문 연결(운영 load 전용).
 *
 * 기본은 `reports.body_blocks`·`toc`에 저장된 렌더 캐시를 읽는다. 키(id + reports.version + RENDERER_VERSION + 옵션 지문)와
 * 형태·목차·class 검사를 모두 통과할 때만 돌려준다.
 * I-6(READ_RERENDER = false, staleRender.ts): 이 경로는 렌더러를 부르지 않는다(무료 Workers CPU 10ms 한도).
 * 렌더러 버전만 다르면 직전 캐시(fe15-r4)를 그대로, 쓸 캐시가 없으면 그 리포트의 body_md를 이스케이프 평문으로 보인다.
 * READ_RERENDER = true면 이전 Q-6 동작(그 리포트 하나만 재렌더, 24KB 초과·실패면 직전 캐시).
 * 웹 경로는 캐시를 쓰지 않는다(service_role RPC만) — upsert_report와 PM 백필이 새 캐시를 쓴다.
 * 행 없음·DB 오류·메타와 version 불일치·본문 읽기 실패는 null(준비 중 문구).
 */
import type { RenderedReport } from '$lib/markdown/types';
import { renderPlainText } from '$lib/server/markdown/plainText';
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
	meta: { id: string; version: number },
	/** 테스트 전용 덮어쓰기. 운영은 생략(READ_RERENDER 상수) */
	opts: { readRerender?: boolean } = {}
): Promise<RenderedReport | null> {
	try {
		const { data, error } = await getReportRenderColumns(repo, meta.id);
		if (error) {
			logReadFailure(error);
			return null;
		}
		// 메타를 읽은 뒤 리포트가 바뀌었으면(version 다름) 쓰지 않는다
		if (!data || data.version !== meta.version) return null;
		// 캐시 적중이면 그대로(렌더 0회). 나머지 판단(직전 캐시·평문·재렌더 스위치)은 resolveReportRender 안에서 한 번
		return await resolveReportRender(data, meta, STORED_RENDER_OPTIONS, {
			loadBody: async () => {
				const r = await getReportBodyForRerender(repo, meta.id, meta.version);
				if (r.error) {
					logReadFailure(r.error);
					return null;
				}
				return r.data;
			},
			render: (src) => renderReport(src, STORED_RENDER_OPTIONS),
			plain: renderPlainText,
			readRerender: opts.readRerender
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
