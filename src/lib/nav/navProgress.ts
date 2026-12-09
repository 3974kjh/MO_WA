/**
 * 메뉴 이동 로딩 진행률 (프레임워크 비의존 상태 기계).
 *
 * 퍼센트는 실제 신호에 묶는다. 신호 사이는 상한 있는 완만한 증가이고, 완료 신호 전에는 100%가 되지 않는다.
 *  - begin   : 이동 시작(SvelteKit이 목적지 load 요청을 보낸 때). 4%에서 시작해 상한 58%를 향해 완만히 오른다.
 *  - received: 목적지 데이터 응답을 받음(`__data.json` 응답 관측). 72%로 올리고 상한 94%를 향해 오른다.
 *  - finish  : 이동 완료. 100%를 채우고 잠깐 둔 뒤 사라진다. 취소·에러는 cancel()로 100% 없이 바로 정리한다.
 * 문구 단계(step)는 퍼센트 구간으로 정한다. 0=요청 중, 1=서버 응답이 길어질 때, 2=응답 받고 화면 구성 중.
 * 1단계(둘째 문구)는 서버 응답 대기가 길어질 때만 보이는 추정 단계다(실제 신호 아님).
 * 실측: 응답 관측(received)은 이동 완료와 거의 동시에 온다(수십 ms). 2단계가 눈에 띄는 때는 응답 뒤에 화면 코드(청크)가
 * 늦게 올 때뿐이다. 서버 load 안의 실제 중간 단계는 클라이언트만으로는 알 수 없다(제안: 스트리밍 load).
 * 짧은 이동(SHOW_DELAY_MS 안에 끝남)은 아무것도 보이지 않는다(깜빡임 방지).
 *
 * t527 한 번에 하나만: 이동 종류(NavKind)가 표시를 정한다. 두 표시가 차례로 겹쳐 뜨지 않는다.
 *  - 'menu'    : 다른 메뉴로 이동. SHOW_DELAY_MS 뒤 곧바로 오버레이(카드를 거치지 않는다).
 *  - 'in-menu' : 같은 메뉴 안(탭·항목·쿼리·상세). SHOW_DELAY_MS 뒤 카드. 오래 걸려도 오버레이로 바뀌지 않는다.
 * t506 오버레이: 본문 영역 오버레이(아이콘 + 막대 4개). 카드는 퍼센트.
 * 오버레이의 진행은 퍼센트가 아니라 실제 단계 4개다: ① 이동 시작 ② 화면 코드 도착 ③ 데이터 응답 ④ 화면 구성 완료.
 * ②는 코드 청크 응답을 관측한 때(관측이 없으면 ③과 함께 채운다). 막대는 줄어들지 않는다.
 * 한 번 뜨면 완료 연출(pop)은 뜬 지 OVERLAY_MIN_BEFORE_POP_MS 뒤에야 시작해 깜빡이지 않는다.
 * 완료: pop(OVERLAY_POP_MS) → 사라짐(OVERLAY_FADE_MS, leaving) → 정리.
 */
export const SHOW_DELAY_MS = 180;
export const FINISH_HOLD_MS = 250;
export const TICK_MS = 60;
export const OVERLAY_MIN_BEFORE_POP_MS = 300;
export const OVERLAY_POP_MS = 220;
export const OVERLAY_FADE_MS = 180;

export const REQ_FLOOR = 4;
export const REQ_CAP = 58;
export const REQ_TAU_MS = 1200;
export const RECV_FLOOR = 72;
export const RECV_CAP = 94;
export const RECV_TAU_MS = 600;
export const STEP1_AT = 22;
export const STEP2_AT = 70;

/** 이동 종류: 메뉴 간(오버레이만) / 같은 메뉴 안(카드만) */
export type NavKind = 'menu' | 'in-menu';
export type NavPhase = 'idle' | 'request' | 'received' | 'done';
export type NavStep = 0 | 1 | 2;
/** 오버레이 단계 수(막대 개수) */
export const OVERLAY_BARS = 4;
export type NavBars = 0 | 1 | 2 | 3 | 4;

export interface NavProgressState {
	/** 이동 중이거나 완료 연출 중 */
	active: boolean;
	/** 로딩 패널을 보이는 중(SHOW_DELAY_MS 이후) */
	visible: boolean;
	phase: NavPhase;
	/** 0~100 정수. 100은 phase==='done'일 때만 */
	percent: number;
	step: NavStep;
	key: string | null;
	/** 오버레이 모드(0.4초 넘김). 이 동안은 카드를 보이지 않는다 */
	overlay: boolean;
	/** 오버레이에서 채워진 단계(막대) 수 0~4. 4는 완료 연출 때만 */
	bars: NavBars;
	/** 완료 pop이 끝나고 사라지는 중 */
	leaving: boolean;
}

export const IDLE_STATE: NavProgressState = Object.freeze({
	active: false,
	visible: false,
	phase: 'idle',
	percent: 0,
	step: 0,
	key: null,
	overlay: false,
	bars: 0,
	leaving: false
});

export function stepForPercent(percent: number): NavStep {
	return percent < STEP1_AT ? 0 : percent < STEP2_AT ? 1 : 2;
}

const approach = (from: number, cap: number, tau: number, elapsed: number) =>
	from + (cap - from) * (1 - Math.exp(-Math.max(0, elapsed) / tau));

export interface NavProgressOptions {
	onChange: (state: NavProgressState) => void;
	now?: () => number;
}

export interface NavProgress {
	begin(key: string, kind?: NavKind): void;
	received(): void;
	finish(): void;
	/** 목적지 화면 코드(청크)를 받았다는 신호 */
	codeLoaded(): void;
	cancel(): void;
	dispose(): void;
	readonly state: NavProgressState;
}

export function createNavProgress({
	onChange,
	now = () => performance.now()
}: NavProgressOptions): NavProgress {
	let state: NavProgressState = IDLE_STATE;
	let code = false;
	let overlayAt = -1;
	/** 이번 이동이 오버레이를 쓰는지(메뉴 간, 또는 이미 오버레이가 떠 있어 이어 쓰는 경우) */
	let useOverlay = true;
	let startAt = 0;
	let receivedAt = 0;
	let tickTimer: ReturnType<typeof setTimeout> | null = null;
	let holdTimer: ReturnType<typeof setTimeout> | null = null;

	function clearTimers() {
		if (tickTimer !== null) clearTimeout(tickTimer);
		if (holdTimer !== null) clearTimeout(holdTimer);
		tickTimer = holdTimer = null;
	}
	function set(next: NavProgressState) {
		const same =
			next.active === state.active &&
			next.visible === state.visible &&
			next.phase === state.phase &&
			next.percent === state.percent &&
			next.step === state.step &&
			next.key === state.key &&
			next.overlay === state.overlay &&
			next.bars === state.bars &&
			next.leaving === state.leaving;
		state = next;
		if (!same) onChange(state);
	}
	function reset() {
		clearTimers();
		code = false;
		overlayAt = -1;
		set(IDLE_STATE);
	}
	/** 오버레이 단계 수: 시작(1) + 코드 도착(1, 데이터 응답이면 함께) + 데이터 응답(1). 완료 연출 때만 4 */
	function barsFor(phase: NavPhase, codeIn: boolean): NavBars {
		if (phase === 'done') return 4;
		return (1 +
			(codeIn || phase === 'received' ? 1 : 0) +
			(phase === 'received' ? 1 : 0)) as NavBars;
	}
	function withOverlay(next: NavProgressState, t: number): NavProgressState {
		if (!next.overlay) return next;
		if (overlayAt < 0) overlayAt = t;
		return { ...next, visible: true, bars: barsFor(next.phase, code) };
	}
	function compute(): NavProgressState {
		const t = now();
		const shown = t - startAt >= SHOW_DELAY_MS;
		const raw =
			state.phase === 'received'
				? approach(RECV_FLOOR, RECV_CAP, RECV_TAU_MS, t - receivedAt)
				: approach(REQ_FLOOR, REQ_CAP, REQ_TAU_MS, t - startAt);
		// 단조 증가, 완료 전에는 99를 넘지 않는다.
		const percent = Math.min(99, Math.max(state.percent, Math.floor(raw)));
		return withOverlay(
			{
				...state,
				visible: state.visible || shown,
				overlay: state.overlay || (useOverlay && shown),
				percent,
				step: stepForPercent(percent)
			},
			t
		);
	}
	function tick() {
		tickTimer = null;
		if (!state.active || state.phase === 'done') return;
		set(compute());
		tickTimer = setTimeout(tick, TICK_MS);
	}

	return {
		get state() {
			return state;
		},
		begin(key, kind = 'menu') {
			// 연속 클릭: 이미 보이는 중이면 패널은 유지한 채 새 목적지로 다시 시작한다.
			// 오버레이가 떠 있으면 같은 메뉴 안 이동이어도 오버레이를 이어 쓴다(표시가 바뀌며 겹치지 않게).
			// 카드가 떠 있다가 메뉴 간 이동이 시작되면 이미 기다린 뒤라 바로 오버레이로 바꾼다.
			const keepVisible = state.visible;
			const keepOverlay = state.overlay;
			useOverlay = kind === 'menu' || keepOverlay;
			const overlay = keepOverlay || (useOverlay && keepVisible);
			clearTimers();
			startAt = now();
			code = false;
			if (!keepOverlay) overlayAt = -1;
			set({
				active: true,
				visible: keepVisible,
				phase: 'request',
				percent: REQ_FLOOR,
				step: 0,
				key,
				overlay,
				bars: overlay ? 1 : 0,
				leaving: false
			});
			tickTimer = setTimeout(tick, TICK_MS);
		},
		received() {
			if (!state.active || state.phase !== 'request') return;
			receivedAt = now();
			const percent = Math.max(state.percent, RECV_FLOOR);
			const next = { ...state, phase: 'received' as const, percent, step: stepForPercent(percent) };
			set(state.overlay ? { ...next, bars: barsFor('received', code) } : next);
		},
		codeLoaded() {
			if (!state.active || state.phase !== 'request' || code) return;
			code = true;
			if (state.overlay) set({ ...state, bars: barsFor('request', true) });
		},
		finish() {
			if (!state.active || state.phase === 'done') return;
			clearTimers();
			const t = now();
			// t514: 완료 시점에 '지금까지 지난 시간'으로 패널·오버레이를 새로 켜지 않는다. 실제로 이미 보인 것만 마무리한다.
			// (예전: 틱(60ms) 사이·새 화면 그리기로 늦게 불린 finish가 0.18/0.4초를 넘겼다며 카드·오버레이를 새로 띄워
			//  새 화면이 그려진 뒤에 로딩이 다시 뜨고 사라지는 이중 표시가 났다)
			if (!state.visible) return reset();
			const overlay = state.overlay;
			if (!overlay) {
				set({ ...state, visible: true, phase: 'done', percent: 100, step: 2 });
				holdTimer = setTimeout(reset, FINISH_HOLD_MS);
				return;
			}
			// 오버레이: 뜬 지 MIN 뒤에 pop → 사라짐
			const shown = withOverlay({ ...state, visible: true, overlay: true }, t);
			set(shown);
			const wait = Math.max(0, overlayAt + OVERLAY_MIN_BEFORE_POP_MS - t);
			holdTimer = setTimeout(() => {
				set({ ...state, phase: 'done', percent: 100, step: 2, bars: 4, leaving: false });
				holdTimer = setTimeout(() => {
					set({ ...state, leaving: true });
					holdTimer = setTimeout(reset, OVERLAY_FADE_MS);
				}, OVERLAY_POP_MS);
			}, wait);
		},
		cancel() {
			reset();
		},
		dispose() {
			reset();
		}
	};
}
