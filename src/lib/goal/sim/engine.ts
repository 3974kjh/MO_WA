/**
 * G8 — 과거 데이터 확률 엔진 진입점(웹 워커와 메인 스레드 대체 경로가 같이 쓴다). 순수 함수.
 * 입력은 이미 원화 월 수익률로 바꾼 배열이다(plan.ts). 비용·세금은 여기서 넣지 않는다 —
 * 세후 금액은 만기 금액이 클수록 커지므로(같은 계획에서 단조 증가) '세후 목표에 닿는 세전 만기 금액'을 한 번 구해
 * 분포와 비교하면 모든 경로에 비용·세금을 넣은 것과 같은 확률이 나온다(view.ts).
 */
import { blockBootstrap, BOOT_PATHS, BOOT_SEED } from './bootstrap';
import type { PathProtection } from '../glidePath';
import type { PathStats } from './paths';
import type { MonthlyReturns } from './series';
import { rollingWindows } from './windows';

export interface HistoryRequest {
	/** 같은 요청인지 가리는 글자(시리즈·해시·기간·금액·코어위성 설정) */
	key: string;
	months: number;
	start: number;
	monthly: number;
	target: MonthlyReturns;
	/** 코어·위성 섞은 수익률(없으면 null) */
	coresat: MonthlyReturns | null;
	paths?: number;
	seed?: number;
	/** G12 글라이드 패스 + 조기 달성 이익 실현(없으면 G8/G9과 동일) */
	protection?: PathProtection | null;
}

export interface HistoryStats {
	/** 블록 부트스트랩(고정 시드) */
	boot: PathStats | null;
	/** 같은 길이 과거 구간 전부(한 달씩 밀기) */
	windows: PathStats | null;
}

export interface HistoryRun extends HistoryStats {
	key: string;
	coresat: HistoryStats | null;
	/** 계산에 걸린 시간(ms, 표시·성능 확인용) */
	ms: number;
}

function statsOf(r: MonthlyReturns, req: HistoryRequest): HistoryStats {
	const base = {
		r: r.r,
		months: req.months,
		start: req.start,
		monthly: req.monthly,
		protection: req.protection
	};
	return {
		boot: blockBootstrap({ ...base, paths: req.paths ?? BOOT_PATHS, seed: req.seed ?? BOOT_SEED }),
		windows: rollingWindows(base)
	};
}

export function runHistory(req: HistoryRequest): HistoryRun {
	const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const main = statsOf(req.target, req);
	const coresat = req.coresat ? statsOf(req.coresat, req) : null;
	const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
	return { key: req.key, ...main, coresat, ms: t1 - t0 };
}

/** 워커로 돌려보낼 때 옮길(transfer) 버퍼들 */
export function transferablesOf(run: HistoryRun): ArrayBuffer[] {
	const out: ArrayBuffer[] = [];
	const add = (s: PathStats | null) => {
		if (!s) return;
		for (const a of [s.dcaSorted, s.lumpSorted, s.cagrSorted, s.drawdowns])
			out.push(a.buffer as ArrayBuffer);
	};
	add(run.boot);
	add(run.windows);
	add(run.coresat?.boot ?? null);
	add(run.coresat?.windows ?? null);
	return out;
}
