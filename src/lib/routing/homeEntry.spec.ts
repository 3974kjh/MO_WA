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
	const pushedState: string[] = [];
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
			href: `https://mo-wa.pages.dev${env.path}${env.search ?? ''}`,
			replace: (u: string) => void replaced.push(u)
		},
		history: {
			state: null,
			replaceState: (_s: unknown, _t: string, u: string) => void pushedState.push(u)
		}
	};
	new Function(
		'window',
		'navigator',
		'sessionStorage',
		'performance',
		'location',
		'history',
		guard!
	)(g.window, g.navigator, g.sessionStorage, g.performance, g.location, g.history);
	return { replaced, pushedState, queries, launched: store.get('mowa-launched') === '1' };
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

	it('t526 바로가기(?shortcut=1)로 연 설치 앱은 홈으로 바꾸지 않고, 주소창 표시만 지운다', () => {
		const sa = { displayMode: 'standalone' as const };
		const a = launch({ ...sa, path: '/portfolio', search: '?shortcut=1' });
		expect(a.replaced).toEqual([]);
		expect(a.launched).toBe(true);
		expect(a.pushedState).toEqual(['/portfolio']);
		const b = launch({ ...sa, path: '/realestate', search: '?tab=map&shortcut=1' });
		expect(b.replaced).toEqual([]);
		expect(b.pushedState).toEqual(['/realestate?tab=map']);
		expect(launch({ standalone: true, path: '/journal', search: '?shortcut=1' }).replaced).toEqual(
			[]
		);
	});

	it('t526 비로그인 바로가기: /login?next=(인코딩된 표시)는 그대로 둬서 로그인 뒤 그 메뉴로', () => {
		const a = launch({
			displayMode: 'standalone',
			path: '/login',
			search: `?next=${encodeURIComponent('/journal?shortcut=1')}`
		});
		expect(a.replaced).toEqual([]);
		expect(a.pushedState).toEqual([]);
		expect(a.launched).toBe(true);
	});

	it('t526 표시 없는 /login?next= 새 실행은 예전처럼 홈으로', () => {
		const a = launch({ displayMode: 'standalone', path: '/login', search: '?next=%2Fjournal' });
		expect(a.replaced).toEqual(['/']);
		expect(a.pushedState).toEqual([]);
	});
});

describe('t526 manifest 바로가기', () => {
	it('여섯 메뉴를 정해진 순서로, 같은 출처·범위 안 주소와 96/192 아이콘으로', () => {
		const sc = manifest.shortcuts as Array<{
			name: string;
			short_name: string;
			url: string;
			icons: Array<{ src: string; sizes: string; type: string }>;
		}>;
		expect(sc.map((s) => s.name)).toEqual([
			'브리핑',
			'포트폴리오',
			'매매일지',
			'부동산',
			'종목',
			'설정'
		]);
		expect(sc.map((s) => s.url)).toEqual(
			['/briefings', '/portfolio', '/journal', '/realestate', '/stocks', '/settings'].map(
				(p) => `${p}?shortcut=1`
			)
		);
		for (const s of sc) {
			expect(s.short_name).toBe(s.name);
			expect(s.icons.some((i) => i.sizes === '96x96' && i.type === 'image/png')).toBe(true);
			for (const i of s.icons) {
				expect(i.src.startsWith('/shortcuts/')).toBe(true);
				expect(() => readFileSync(new URL(`static${i.src}`, root))).not.toThrow();
			}
		}
	});
});
