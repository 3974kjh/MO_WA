<script lang="ts">
	/**
	 * 종목 리포트 차트 자리: 시세·지수 배열을 상세 data가 아니라 GET /stocks/[ticker]/chart에서 받아 그린다
	 * (서버 직렬화 CPU 보호). 자리 높이는 고정(레이아웃 흔들림 0).
	 * 상태: 불러오는 중(빈 자리) · 성공(차트) · 자료 부족(안내) · 실패(안내 + 다시 시도, 같은 칸 안).
	 * 서버 렌더에서는 요청하지 않는다($effect).
	 */
	import { untrack, type Component } from 'svelte';
	import ChartFailBody from '$lib/components/charts/ChartFailBody.svelte';
	import { fetchStockChart } from '$lib/stocks/chartFetch';
	import type { StockChartData } from '$lib/stocks/profile';

	let {
		ticker,
		version,
		load,
		height,
		minRows,
		chartProps = {},
		withBench = false,
		fetchFn
	}: {
		ticker: string;
		/** 리포트 생성 시각(요청 주소의 v) */
		version: string;
		load: () => Promise<{ default: Component<any> }>; // eslint-disable-line @typescript-eslint/no-explicit-any
		height: number;
		/** 이보다 봉이 적으면 '자료 부족' 안내 */
		minRows: number;
		/** 차트에 그대로 넘기는 값(rows·bench는 응답에서 채운다) */
		chartProps?: Record<string, unknown>;
		/** 지수 비교선이 필요한 차트만 true */
		withBench?: boolean;
		fetchFn?: typeof fetch;
	} = $props();

	type State =
		| { s: 'loading' }
		| { s: 'ok'; Comp: Component<any>; data: StockChartData } // eslint-disable-line @typescript-eslint/no-explicit-any
		| { s: 'short' }
		| { s: 'fail' };
	let state = $state<State>({ s: 'loading' });
	let seq = 0;

	async function run() {
		const my = ++seq;
		state = { s: 'loading' };
		try {
			const [mod, data] = await Promise.all([load(), fetchStockChart(ticker, version, fetchFn)]);
			if (my !== seq) return;
			state = data.rows.length < minRows ? { s: 'short' } : { s: 'ok', Comp: mod.default, data };
		} catch {
			if (my === seq) state = { s: 'fail' };
		}
	}
	// 종목·리포트 버전이 바뀌면(같은 상세 라우트 안에서 다른 종목으로 이동·다시 읽기) 새로 받는다. 서버 렌더에서는 돌지 않는다.
	$effect(() => {
		void ticker;
		void version;
		untrack(() => void run());
		return () => {
			seq++;
		};
	});
</script>

{#if state.s === 'ok'}
	{@const C = state.Comp}
	<C {...chartProps} rows={state.data.rows} {...withBench ? { bench: state.data.bench } : {}} />
{:else if state.s === 'loading'}
	<div
		class="slot"
		style:min-height="{height}px"
		aria-busy="true"
		data-testid="chart-loading"
	></div>
{:else if state.s === 'short'}
	<div class="slot center" style:min-height="{height}px" data-testid="chart-short">
		<p class="msg">차트를 그릴 시세 자료가 아직 부족해요</p>
	</div>
{:else}
	<div class="slot center" style:min-height="{height}px" data-testid="chart-fail">
		<ChartFailBody onretry={run} />
	</div>
{/if}

<style>
	.slot {
		border-radius: 8px;
		background: var(--color-surface-2);
	}
	.center {
		display: flex;
		flex-direction: column;
		gap: 8px;
		align-items: center;
		justify-content: center;
	}
	.msg {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
</style>
