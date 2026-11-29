/**
 * 테스트 전용: SvelteKit 얕은 라우팅(history)을 흉내 내는 반응형 $app/state·replaceState.
 * - replaceState(주소, state): 주소창과 page.state만 바꾼다. page.url과 항목의 원래 주소(pageurl)는 그대로.
 * - navigate(href): 새 항목(page.url = href, state 비움). back(): 이전 항목의 pageurl·state로 돌아간다
 *   (SvelteKit popstate는 주소창이 아니라 저장된 pageurl로 load·page.url을 정한다).
 */
type Entry = { url: string; addr: string; state: App.PageState };

const ORIGIN = 'http://localhost';
// page.url은 고치지 않고 통째로 바꾼다(SvelteKit의 page.url처럼) → SvelteURL 불필요
export const page = $state<{ url: URL; state: App.PageState }>({
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	url: new URL(`${ORIGIN}/realestate`),
	state: {}
});

let entries: Entry[] = [];
let idx = 0;

function apply() {
	const e = entries[idx];
	page.url = new URL(ORIGIN + e.url);
	page.state = e.state;
}
const rel = (href: string) => {
	const u = new URL(href, ORIGIN);
	return u.pathname + u.search;
};

export const hist = {
	reset(path: string) {
		entries = [{ url: path, addr: path, state: {} }];
		idx = 0;
		apply();
	},
	replaceState(addr: string, state: App.PageState) {
		entries[idx] = { ...entries[idx], addr: rel(addr), state };
		page.state = state;
	},
	navigate(href: string) {
		const path = rel(href);
		entries = [...entries.slice(0, idx + 1), { url: path, addr: path, state: {} }];
		idx++;
		apply();
	},
	back() {
		idx--;
		apply();
	},
	/** 지금 항목의 원래 주소(pageurl): 뒤로 온 항목의 load는 이 주소로 돈다 */
	get url() {
		return entries[idx].url;
	},
	/** 지금 주소창(pathname+search) */
	get address() {
		return entries[idx].addr;
	}
};
