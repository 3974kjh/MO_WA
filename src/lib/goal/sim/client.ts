/**
 * G8 — 화면에서 확률 계산을 부르는 곳. 웹 워커가 있으면 워커에서, 없거나 실패하면 메인 스레드에서 같은 함수를 돈다.
 * 최신 요청만 의미가 있으므로 화면은 결과의 key가 지금 요청과 같을 때만 쓴다(view.ts).
 */
import { runHistory, type HistoryRequest, type HistoryRun } from './engine';

let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, { resolve: (r: HistoryRun) => void; req: HistoryRequest }>();

function getWorker(): Worker | null {
	if (worker !== undefined) return worker;
	try {
		worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = (e: MessageEvent<{ id: number; run?: HistoryRun; error?: string }>) => {
			const w = waiting.get(e.data.id);
			if (!w) return;
			waiting.delete(e.data.id);
			w.resolve(e.data.run ?? runHistory(w.req));
		};
		worker.onerror = () => {
			// 워커를 못 쓰면 남은 요청을 메인 스레드에서 끝내고 앞으로도 메인 스레드로
			worker?.terminate();
			worker = null;
			for (const [id, w] of waiting) {
				waiting.delete(id);
				w.resolve(runHistory(w.req));
			}
		};
	} catch {
		worker = null;
	}
	return worker;
}

export function computeHistory(req: HistoryRequest): Promise<HistoryRun> {
	const w = typeof Worker === 'undefined' ? null : getWorker();
	if (!w) return Promise.resolve(runHistory(req));
	const id = ++seq;
	return new Promise((resolve) => {
		waiting.set(id, { resolve, req });
		try {
			w.postMessage({ id, req });
		} catch {
			// 복제할 수 없는 값 등: 이 요청은 메인 스레드에서
			waiting.delete(id);
			resolve(runHistory(req));
		}
	});
}
