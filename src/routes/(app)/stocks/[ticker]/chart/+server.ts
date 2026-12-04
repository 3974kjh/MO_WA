import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forUser, getStockInstrument, getStockProfile } from '$lib/server/repo';
import { INFO_LOAD_ERROR, publicListError } from '$lib/server/web/listError';
import { requireUser } from '$lib/server/web/requireUser';
import { normalizePayload, toChartData } from '$lib/stocks/profile';
import { isRenderableProfile } from '$lib/stocks/profileShape';
import { isStockAsset, isTickerParam } from '$lib/stocks/view';

/**
 * 종목 상세 차트용 시세·지수 배열만 따로(읽기 전용 GET). 상세 load가 이 배열을 data에 싣지 않게 되면서(직렬화 CPU),
 * 브라우저가 차트를 그릴 때 한 번 받는다. 인증은 hooks가 채운 locals(사용자 세션 RLS 클라이언트) 그대로 — 로그인 없으면 401.
 * 응답은 최소 필드(generated_at·rows·bench 하나)만 JSON으로. 없는 종목·리포트 없음은 404, 읽기 실패는 503(원문은 서버 로그만).
 * 캐시는 사용자 브라우저에만(private). 요청 주소의 v(리포트 생성 시각)가 바뀌면 새 주소라 옛 값을 쓰지 않는다.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const user = requireUser(locals.user);
	if (!isTickerParam(params.ticker)) error(404, 'Not found');
	const repo = forUser(locals.supabase, user.id);
	const inst = await getStockInstrument(repo, params.ticker);
	if (inst.error) {
		publicListError('stock.chart.instrument', inst.error, INFO_LOAD_ERROR);
		error(503, '잠시 후 다시 시도해 주세요.');
	}
	if (!inst.data || inst.data.archived_at || !isStockAsset(inst.data.asset_type))
		error(404, 'Not found');
	const prof = await getStockProfile(repo, inst.data.id);
	if (prof.error) {
		publicListError('stock.chart.profile', prof.error, INFO_LOAD_ERROR);
		error(503, '잠시 후 다시 시도해 주세요.');
	}
	const payload =
		prof.data && isRenderableProfile(prof.data.payload, prof.data.schema_version)
			? normalizePayload(prof.data.payload)
			: null;
	if (!prof.data || !payload) error(404, 'Not found');
	return json(toChartData(payload, prof.data.generated_at), {
		headers: { 'cache-control': 'private, max-age=300' }
	});
};
