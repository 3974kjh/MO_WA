/**
 * 서버 load가 기다리지 않고 내려준 값(SvelteKit 스트리밍 Promise)을 화면 상태로 바꾼다.
 * - 도착 전 `value`는 undefined → 화면은 같은 자리를 잡는 스켈레톤을 보인다(SSR HTML도 스켈레톤).
 * - reject되면 fallback 값으로 바꿔 그 카드만 조용한 오류 상태가 된다(처리 안 된 rejection 없음).
 * - Promise가 아닌 값(테스트·이미 풀린 값)은 바로 쓴다.
 * - 같은 화면에서 load가 다시 돌아 새 Promise가 오면 앞의 결과는 버린다(늦게 온 옛 값이 덮지 않음).
 * - retry(load): 그 값만 다시 읽는다(도착 전엔 다시 undefined → 스켈레톤). 앞선 요청 결과는 버린다.
 *   다시 시도가 이미 진행 중이면 겹쳐 부르지 않는다(연타해도 요청 1건).
 */
function isThenable<T>(v: T | PromiseLike<T>): v is PromiseLike<T> {
	return v != null && typeof (v as { then?: unknown }).then === 'function';
}

export class Streamed<T> {
	#value = $state<T | undefined>(undefined);
	#gen = 0;
	/** 진행 중인 retry의 세대(없으면 null). load가 새로 돌면 #gen이 바뀌어 자연히 풀린다. */
	#retryGen: number | null = null;
	#fallback: () => T;

	constructor(source: () => T | PromiseLike<T>, fallback: () => T) {
		this.#fallback = fallback;
		$effect.pre(() => {
			const src = source();
			this.#follow(src);
			return () => {
				this.#gen++;
			};
		});
	}

	#follow(src: T | PromiseLike<T>) {
		const gen = ++this.#gen;
		if (!isThenable(src)) {
			this.#value = src;
			return;
		}
		this.#value = undefined;
		src.then(
			(v) => {
				if (gen === this.#gen) this.#value = v;
			},
			() => {
				if (gen === this.#gen) this.#value = this.#fallback();
			}
		);
	}

	/** 도착 전이면 undefined. */
	get value(): T | undefined {
		return this.#value;
	}

	/** 이 값만 다시 읽는다. load가 reject해도 fallback으로 바꾼다(처리 안 된 rejection 없음). */
	retry(load: () => PromiseLike<T>): void {
		if (this.#retryGen === this.#gen) return;
		let p: PromiseLike<T>;
		try {
			p = load();
		} catch {
			p = Promise.reject(new Error('retry failed'));
		}
		this.#follow(p);
		const gen = this.#gen;
		this.#retryGen = gen;
		const done = () => {
			if (this.#retryGen === gen) this.#retryGen = null;
		};
		p.then(done, done);
	}
}
