/**
 * 메뉴 이동 로딩 상태 기계(프레임워크 비의존).
 *
 * B9(사용자 요청): 로딩 표시의 움직임은 진행률(완료 비율)에 묶지 않는다. 이동하는 동안에는 CSS 반복 애니메이션이
 * 자연스럽게 돌고(오버레이: 막대 물결, 카드: 쓸고 가는 막대), 이동이 끝나면 한 번 가라앉았다가 사라진다.
 * 이 파일은 "보이는지·어떤 표시인지·문구 단계·끝났는지"만 정한다(퍼센트·막대 수·60ms 틱 없음).
 *
 *  - begin   : 이동 시작. SHOW_DELAY_MS 안에 끝나면 아무것도 보이지 않는다(깜빡임 방지).
 *  - 문구 단계(step): 0 = 요청 중 → 1 = 화면 코드가 왔거나 STEP1_AFTER_MS 넘게 기다림 → 2 = 데이터 응답을 받음. 줄어들지 않는다.
 *  - finish  : 이동 완료. 이미 보인 것만 마무리한다(보이기 전이면 흔적 없이 정리).
 *      카드  : done(반복 멈추고 막대가 차오르며 흐려짐) → FINISH_HOLD_MS 뒤 정리.
 *      오버레이: 뜬 지 OVERLAY_MIN_BEFORE_POP_MS가 지나야(최소 표시) done 연출 OVERLAY_POP_MS → leaving OVERLAY_FADE_MS → 정리.
 *  - cancel  : 취소·실패. 완료 연출 없이 바로 정리.
 *
 * t527 한 번에 하나만: 이동 종류(NavKind)가 표시를 정한다.
 *  - 'menu'    : 다른 메뉴로 이동 → 오버레이.
 *  - 'in-menu' : 같은 메뉴 안(탭·항목·쿼리·상세) → 카드. 오래 걸려도 오버레이로 바뀌지 않는다.
 */
export const SHOW_DELAY_MS = 180;
export const FINISH_HOLD_MS = 250;
export const OVERLAY_MIN_BEFORE_POP_MS = 300;
export const OVERLAY_POP_MS = 220;
export const OVERLAY_FADE_MS = 180;
/** 응답이 이만큼 늦으면 둘째 문구(보조 확인)로 바꾼다 — 예전 퍼센트 22% 도달 시점과 같은 때 */
export const STEP1_AFTER_MS = 480;

/** 이동 종류: 메뉴 간(오버레이만) / 같은 메뉴 안(카드만) */
export type NavKind = 'menu' | 'in-menu';
export type NavPhase = 'idle' | 'request' | 'received' | 'done';
export type NavStep = 0 | 1 | 2;

export interface NavProgressState {
	/** 이동 중이거나 완료 연출 중 */
	active: boolean;
	/** 로딩 표시를 보이는 중(SHOW_DELAY_MS 이후) */
	visible: boolean;
	phase: NavPhase;
	/** 문구 단계 0~2 */
	step: NavStep;
	key: string | null;
	/** 오버레이(메뉴 간 이동) 표시 */
	overlay: boolean;
	/** 완료 연출이 끝나고 사라지는 중(오버레이) */
	leaving: boolean;
}

export const IDLE_STATE: NavProgressState = Object.freeze({
	active: false,
	visible: false,
	phase: 'idle',
	step: 0,
	key: null,
	overlay: false,
	leaving: false
});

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
	let shownAt = -1;
	/** 이번 이동이 오버레이를 쓰는지(메뉴 간, 또는 이미 오버레이가 떠 있어 이어 쓰는 경우) */
	let useOverlay = true;
	let showTimer: ReturnType<typeof setTimeout> | null = null;
	let stepTimer: ReturnType<typeof setTimeout> | null = null;
	let holdTimer: ReturnType<typeof setTimeout> | null = null;

	function clearTimers() {
		for (const t of [showTimer, stepTimer, holdTimer]) if (t !== null) clearTimeout(t);
		showTimer = stepTimer = holdTimer = null;
	}
	function set(next: NavProgressState) {
		const same = (Object.keys(next) as (keyof NavProgressState)[]).every(
			(k) => next[k] === state[k]
		);
		state = next;
		if (!same) onChange(state);
	}
	function reset() {
		clearTimers();
		shownAt = -1;
		set(IDLE_STATE);
	}
	const raise = (step: NavStep) => {
		if (step > state.step) set({ ...state, step });
	};

	return {
		get state() {
			return state;
		},
		begin(key, kind = 'menu') {
			// 연속 클릭: 이미 보이는 중이면 표시는 유지한 채 새 목적지로 다시 시작한다(뜬 시각은 이어 쓴다).
			// 오버레이가 떠 있으면 같은 메뉴 안 이동이어도 오버레이를 이어 쓰고,
			// 카드가 떠 있다가 메뉴 간 이동이 시작되면 이미 기다린 뒤라 바로 오버레이로 바꾼다.
			const keepVisible = state.visible;
			const keepOverlay = state.overlay;
			useOverlay = kind === 'menu' || keepOverlay;
			const overlay = keepOverlay || (useOverlay && keepVisible);
			clearTimers();
			// 최소 표시 시간은 지금 표시(오버레이)가 처음 뜬 때부터 센다. 카드 → 오버레이로 바뀌면 지금부터.
			if (!keepVisible) shownAt = -1;
			else if (overlay && !keepOverlay) shownAt = now();
			set({
				active: true,
				visible: keepVisible,
				phase: 'request',
				step: 0,
				key,
				overlay,
				leaving: false
			});
			if (!keepVisible)
				showTimer = setTimeout(() => {
					showTimer = null;
					shownAt = now();
					set({ ...state, visible: true, overlay: useOverlay });
				}, SHOW_DELAY_MS);
			stepTimer = setTimeout(() => {
				stepTimer = null;
				if (state.phase === 'request') raise(1);
			}, STEP1_AFTER_MS);
		},
		received() {
			if (!state.active || state.phase !== 'request') return;
			set({ ...state, phase: 'received', step: 2 });
		},
		codeLoaded() {
			if (!state.active || state.phase !== 'request') return;
			raise(1);
		},
		finish() {
			if (!state.active || state.phase === 'done') return;
			clearTimers();
			// t514: 완료 시점에 표시를 새로 켜지 않는다. 실제로 이미 보인 것만 마무리한다.
			if (!state.visible) return reset();
			if (!state.overlay) {
				set({ ...state, phase: 'done', step: 2 });
				holdTimer = setTimeout(reset, FINISH_HOLD_MS);
				return;
			}
			// 오버레이: 최소 표시 시간을 채운 뒤 완료 연출 → 사라짐
			const wait = Math.max(0, shownAt + OVERLAY_MIN_BEFORE_POP_MS - now());
			holdTimer = setTimeout(() => {
				set({ ...state, phase: 'done', step: 2, leaving: false });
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
