/**
 * t516u KWGT 홈 화면 위젯용 읽기 전용 요약 JSON.
 *   GET /api/widget/summary?k=<위젯 키>[&amt=0]
 * - 키는 설정에서 만든 위젯 전용 키(권한 widget:summary 하나, 해시만 DB 저장, 언제든 폐기).
 *   KWGT의 $wg()는 헤더를 못 붙이므로 주소(?k=)로 받는다. Authorization: Bearer도 받는다.
 * - 틀린·없는 키 401, 위젯 권한이 없는 키 403, 분당 한도 초과 429, 인증 서버·DB 문제 503.
 * - 쿠키 로그인은 쓰지 않는다(hooks에서 건너뜀). CORS 없음. 쓰기 없음.
 */
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { authenticate } from '$lib/server/mcp/auth';
import { getLatestIndicator, listWidgetHoldings } from '$lib/server/repo';
import { buildWidgetSummary } from '$lib/server/web/widgetSummary';
import { WIDGET_SCOPE } from '$lib/widget/scope';

const BASE_HEADERS = {
	'content-type': 'application/json; charset=utf-8',
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'no-referrer',
	'x-robots-tag': 'noindex, nofollow'
} as const;

const fail = (status: number, error: string, extra: Record<string, string> = {}) =>
	new Response(JSON.stringify({ error }), {
		status,
		headers: { ...BASE_HEADERS, 'cache-control': 'no-store', ...extra }
	});

export const GET: RequestHandler = async ({ request, url }) => {
	const k = url.searchParams.get('k')?.trim();
	const headers = new Headers();
	const ip = request.headers.get('cf-connecting-ip');
	if (ip) headers.set('cf-connecting-ip', ip);
	if (k) headers.set('authorization', `Bearer ${k}`);
	else {
		const bearer = request.headers.get('authorization');
		if (bearer) headers.set('authorization', bearer);
	}
	if (!headers.has('authorization')) return fail(401, 'unauthorized');

	const auth = await authenticate(new Request(url, { headers }), {
		MCP_KEY_PEPPER: env.MCP_KEY_PEPPER,
		MCP_AUTH_MODE: env.MCP_AUTH_MODE,
		MCP_SPIKE_KEY_PREFIX: env.MCP_SPIKE_KEY_PREFIX,
		MCP_SPIKE_KEY_HASH: env.MCP_SPIKE_KEY_HASH
	});
	if (!auth.ok) {
		if (auth.status === 401) return fail(401, 'unauthorized');
		if (auth.status === 429)
			return fail(429, 'rate_limited', { 'retry-after': String(auth.retryAfter ?? 60) });
		console.warn(JSON.stringify({ evt: 'widget_auth_unavailable', reason: auth.reason }));
		return fail(503, 'unavailable');
	}
	// 위젯 키는 DB 모드에서만 존재한다. 환경 변수 방식(env) 키나 다른 권한의 키는 쓸 수 없다.
	if (auth.ctx.mode !== 'db' || !auth.repo) return fail(401, 'unauthorized');
	if (!auth.ctx.scopes.includes(WIDGET_SCOPE)) return fail(403, 'forbidden');

	const [holdings, fx] = await Promise.all([
		listWidgetHoldings(auth.repo),
		getLatestIndicator(auth.repo, 'usdkrw')
	]);
	if (holdings.error || fx.error) {
		console.warn(JSON.stringify({ evt: 'widget_read_error' }));
		return fail(503, 'unavailable');
	}

	const body = buildWidgetSummary(
		holdings.data,
		fx.data ? { value: fx.data.value, as_of: fx.data.as_of } : null,
		{ amounts: url.searchParams.get('amt') !== '0' }
	);
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { ...BASE_HEADERS, 'cache-control': 'private, max-age=60' }
	});
};
