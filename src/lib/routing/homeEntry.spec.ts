/**
 * t497 홈 진입 회귀: 앱(홈 화면 아이콘)을 열면 하단 내비 '홈'(/)으로 들어온다.
 * - manifest start_url·scope·id가 '/'(빠지면 '추가할 때 보던 주소'가 시작 주소가 된다)
 * - 설치한 앱(iOS navigator.standalone, 안드로이드·데스크톱 display-mode standalone 등)은 새로 열 때만 '/'로 바꾸고,
 *   같은 세션·새로고침·브라우저 탭은 그대로 둔다.
 * - t501: 안드로이드 설치 앱이 설치 당시 주소(/realestate?tab=map)로 열려 지도 탭이 뜨던 회귀.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('static/site.webmanifest', root), 'utf8'));
const html = readFileSync(new URL('src/app.html', root), 'utf8');
const guard = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
	.map((m) => m[1])
	.find((s) => s.includes('mowa-launched'));

type Env = {
	standalone?: boolean;
	/** matchMedia가 맞다고 답하는 display-mode (없으면 'browser') */
	displayMode?: 'standalone' | 'fullscreen' | 'minimal-ui' | 'window-controls-overlay' | 'browser';
	noMatchMedia?: boolean;
	path: string;
	search?: string;
	navType?: string;
	launched?: boolean;
};
function launch(env: Env) {
	const store = new Map<string, string>(env.launched ? [['mowa-launched', '1']] : []);
	const replaced: string[] = [];
	const mode = env.displayMode ?? 'browser';
	const queries: string[] = [];
	const g = {
		window: env.noMatchMedia
			? {}
			: {
					matchMedia(q: string) {
						if (this !== g.window) throw new TypeError('Illegal invocation');
						queries.push(q);
						return {
							matches: q.split(',').some((part) => part.trim() === `(display-mode: ${mode})`)
						};
					}
				},
		navigator: { standalone: env.standalone },
		sessionStorage: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v)
		},
		performance: { getEntriesByType: () => [{ type: env.navType ?? 'navigate' }] },
		location: {
			pathname: env.path,
			search: env.search ?? '',
			replace: (u: string) => void replaced.push(u)
		}
	};
	new Function('window', 'navigator', 'sessionStorage', 'performance', 'location', guard!)(
		g.window,
		g.navigator,
		g.sessionStorage,
		g.performance,
		g.location
	);
	return { replaced, queries, launched: store.get('mowa-launched') === '1' };
}

describe('t497 홈 진입', () => {
	it("manifest 시작 주소·범위·id는 홈('/')", () => {
		expect(manifest.start_url).toBe('/');
		expect(manifest.scope).toBe('/');
		expect(manifest.id).toBe('/');
		expect(manifest.display).toBe('standalone');
	});

	it('app.html에 iOS 홈 화면 앱 진입 가드가 있다', () => {
		expect(guard).toBeTruthy();
	});

	it('iOS 홈 화면 앱을 새로 열면 저장된 주소(/portfolio 등)가 아니라 홈으로', () => {
		expect(launch({ standalone: true, path: '/portfolio' }).replaced).toEqual(['/']);
		expect(launch({ standalone: true, path: '/journal', search: '?kind=buy' }).replaced).toEqual([
			'/'
		]);
		expect(
			launch({ standalone: true, path: '/login', search: '?next=%2Fportfolio' }).replaced
		).toEqual(['/']);
	});

	it('이미 홈이면 그대로, 한 번 연 뒤(같은 세션)·새로고침은 바꾸지 않는다', () => {
		const home = launch({ standalone: true, path: '/' });
		expect(home.replaced).toEqual([]);
		expect(home.launched).toBe(true);
		expect(launch({ standalone: true, path: '/portfolio', launched: true }).replaced).toEqual([]);
		expect(launch({ standalone: true, path: '/portfolio', navType: 'reload' }).replaced).toEqual(
			[]
		);
		expect(
			launch({ standalone: true, path: '/portfolio', navType: 'back_forward' }).replaced
		).toEqual([]);
	});

	it('t501 안드로이드 설치 앱(display-mode standalone)을 지도 탭 주소로 새로 열어도 홈으로', () => {
		const a = launch({ displayMode: 'standalone', path: '/realestate', search: '?tab=map' });
		expect(a.replaced).toEqual(['/']);
		expect(a.launched).toBe(true);
		for (const m of ['fullscreen', 'minimal-ui', 'window-controls-overlay'] as const) {
			expect(launch({ displayMode: m, path: '/portfolio' }).replaced).toEqual(['/']);
		}
	});

	it('안드로이드 설치 앱도 같은 세션 이동·새로고침·뒤로가기·이미 홈이면 그대로', () => {
		const sa = { displayMode: 'standalone' as const };
		expect(launch({ ...sa, path: '/' }).replaced).toEqual([]);
		expect(
			launch({ ...sa, path: '/realestate', search: '?tab=map', launched: true }).replaced
		).toEqual([]);
		expect(
			launch({ ...sa, path: '/realestate', search: '?tab=map', navType: 'reload' }).replaced
		).toEqual([]);
		expect(launch({ ...sa, path: '/portfolio', navType: 'back_forward' }).replaced).toEqual([]);
	});

	it('브라우저 탭(display-mode browser)·matchMedia 없는 환경의 딥링크는 그대로', () => {
		expect(launch({ standalone: false, path: '/stocks/AAPL' }).replaced).toEqual([]);
		const tab = launch({ path: '/realestate', search: '?tab=map' });
		expect(tab.replaced).toEqual([]);
		expect(tab.launched).toBe(false);
		expect(tab.queries.length).toBe(1);
		expect(launch({ noMatchMedia: true, path: '/portfolio' }).replaced).toEqual([]);
	});
});
