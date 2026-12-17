/**
 * G8 — 확률 계산 웹 워커. 메인 스레드(입력·스크롤)를 막지 않도록 부트스트랩 10,000경로를 여기서 돈다.
 * 메시지: { id, req: HistoryRequest } → { id, run: HistoryRun } (버퍼는 transfer)
 */
import { runHistory, transferablesOf, type HistoryRequest } from './engine';

const scope = self as unknown as {
	onmessage: ((e: MessageEvent<{ id: number; req: HistoryRequest }>) => void) | null;
	postMessage: (msg: unknown, transfer: ArrayBuffer[]) => void;
};

scope.onmessage = (e) => {
	const { id, req } = e.data;
	try {
		const run = runHistory(req);
		scope.postMessage({ id, run }, transferablesOf(run));
	} catch (err) {
		scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) }, []);
	}
};
