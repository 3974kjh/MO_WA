<script lang="ts">
	/**
	 * PPMB-52 기록 수정·고쳐서 반영 시트의 '참고' 칸(시트 청크 안, 패널은 다시 지연 로드).
	 * - 수정 전·후 미리보기: 지금 보유 값과 입력값으로만 계산하고 '계산'으로 표시한다. 없으면 '없음'.
	 * - 아래는 일지 쓰기와 같은 참고 패널(GET /journal/ref, JournalRefPanel). [넣기]를 눌렀을 때만 평균 단가 칸을 채운다.
	 * - 읽기 전용: 보유 기록을 바꾸지 않고, 이 컴포넌트는 어떤 쓰기 요청도 보내지 않는다.
	 */
	import { untrack, type Component } from 'svelte';
	import { formatMoney } from '$lib/format/money';
	import { formatSigned } from '$lib/format/number';
	import { upDownClass } from '$lib/format/updown';
	import type { JournalRef } from '$lib/journal/ref';
	import { resolve } from '$app/paths';
	import { correctionPreview, type Side } from '$lib/portfolio/correctionPreview';
	import TabLoading from '$lib/components/ui/TabLoading.svelte';

	let {
		instrumentId,
		before,
		after,
		assetType = null,
		open = false,
		onput
	}: {
		instrumentId: string | null | undefined;
		before: Side;
		after: Side;
		assetType?: string | null;
		/** 참고 패널을 펼친 채로 시작(PC 오른쪽 칼럼) */
		open?: boolean;
		onput: (price: number) => void;
	} = $props();

	type PanelComp = Component<{
		ref: JournalRef;
		kind: 'review';
		onpickprice: (p: number) => void;
		open?: boolean;
		target?: string;
	}>;
	let Panel = $state<PanelComp | null>(null);
	let panelOpen = $state(untrack(() => open));
	// 일지 refClient와 같은 GET(읽기 전용). 일지 첫 화면 청크를 쪼개지 않으려고 여기서 직접 부른다.
	// 화면에 그리지 않는 조회 결과 보관(반응성 불필요)
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- 값이 바뀌어도 다시 그릴 일이 없어 SvelteMap은 무게만 더한다
	const cache = new Map<string, JournalRef>();
	async function fetchRef(id: string): Promise<JournalRef> {
		const hit = cache.get(id);
		if (hit) return hit;
		const ctl = new AbortController();
		const t = setTimeout(() => ctl.abort(), 12_000);
		try {
			const r = await fetch(`${resolve('/journal/ref')}?i=${encodeURIComponent(id)}`, {
				headers: { accept: 'application/json' },
				signal: ctl.signal
			});
			if (!r.ok) throw new Error(`ref ${r.status}`);
			const j = (await r.json()) as JournalRef;
			cache.set(id, j);
			return j;
		} finally {
			clearTimeout(t);
		}
	}
	let ref = $state<JournalRef | null>(null);
	let status = $state<'idle' | 'loading' | 'ok' | 'error'>('idle');
	let token = 0;

	async function load(id: string | null | undefined) {
		const my = ++token;
		if (!id) {
			ref = null;
			status = 'idle';
			return;
		}
		status = 'loading';
		try {
			const [r, m] = await Promise.all([
				fetchRef(id),
				Panel ? null : import('$lib/components/journal/JournalRefPanel.svelte')
			]);
			if (m) Panel = m.default as unknown as PanelComp;
			if (my !== token) return;
			ref = r;
			status = 'ok';
		} catch {
			if (my === token) status = 'error';
		}
	}
	$effect(() => {
		const id = instrumentId;
		untrack(() => void load(id));
	});

	let quote = $derived(ref?.quote ?? null);
	let pv = $derived(correctionPreview(before, after, quote));
	let breakeven = $derived(ref?.holding?.breakeven ?? null);

	const NONE = '없음';
	function money(v: number | null | undefined, c: Side['currency']): string {
		if (v == null || !Number.isFinite(v) || !c) return NONE;
		const f = formatMoney(v, c, 'unit');
		return `${f.text}${f.unit}`;
	}
	const pct = (v: number | null) => (v == null ? NONE : `${formatSigned(v, 2)}%`);
	// 입력 그대로 보인다(반올림하지 않음)
	const qty = (v: number | null) =>
		v == null
			? NONE
			: `${v.toLocaleString('ko-KR', { maximumFractionDigits: 8 })}${assetType === 'stock' || assetType === 'etf' ? '주' : ''}`;
</script>

<div class="pref" data-testid="position-ref">
	<section class="pv" aria-labelledby="pv-h" data-testid="correction-preview">
		<h4 id="pv-h">수정하면 이렇게 바뀌어요 <span class="calc">계산</span></h4>
		<p class="guide">
			증권사 앱의 수량·평균 단가와 맞는지 먼저 확인해요. 아래 가격은 참고용이고, <b>[넣기]</b>를
			눌러야 평균 단가 칸에 들어가요.
		</p>
		<div class="grid" role="table" aria-label="수정 전·후 비교">
			<div role="row" class="r head">
				<span role="columnheader">항목</span>
				<span role="columnheader">지금</span>
				<span role="columnheader">입력</span>
			</div>
			<div role="row" class="r">
				<span role="rowheader">수량</span>
				<span role="cell" class="num">{qty(before.qty)}</span>
				<span role="cell" class="num" class:chg={before.qty !== after.qty}>{qty(after.qty)}</span>
			</div>
			<div role="row" class="r">
				<span role="rowheader">평균 단가</span>
				<span role="cell" class="num">{money(pv.avg.before, before.currency)}</span>
				<span role="cell" class="num" class:chg={pv.avg.before !== pv.avg.after}
					>{money(pv.avg.after, after.currency)}{#if pv.avg.pct != null && pv.avg.pct !== 0}<small
							class={upDownClass(pv.avg.pct)}>{pct(pv.avg.pct)}</small
						>{/if}</span
				>
			</div>
			<div role="row" class="r">
				<span role="rowheader">매입 원가 <small>수량×평단</small></span>
				<span role="cell" class="num">{money(pv.cost.before, before.currency)}</span>
				<span role="cell" class="num">{money(pv.cost.after, after.currency)}</span>
			</div>
			<div role="row" class="r">
				<span role="rowheader">수익률 <small>최근 종가 기준</small></span>
				<span role="cell" class="num"
					>{#if status === 'loading'}…{:else}<b class={upDownClass(pv.ret.before)}
							>{pct(pv.ret.before)}</b
						>{/if}</span
				>
				<span role="cell" class="num"
					>{#if status === 'loading'}…{:else}<b class={upDownClass(pv.ret.after)}
							>{pct(pv.ret.after)}</b
						>{/if}</span
				>
			</div>
			<div role="row" class="r">
				<span role="rowheader">손익분기 <small>저장값</small></span>
				<span role="cell" class="num">{money(breakeven, ref?.holding?.currency ?? null)}</span>
				<span role="cell" class="same">바뀌지 않아요</span>
			</div>
		</div>
		<p class="foot">
			{#if quote}최근 종가 <b class="num"
					>{money(quote.close, quote.currency === 'USD' ? 'USD' : 'KRW')}</b
				>
				({quote.as_of.slice(5, 10).replace('-', '.')}) ·
			{/if}{#if status === 'ok' && pv.retNote}{pv.retNote} ·
			{/if}손익분기는 봇이 기록하는 값이라 이 수정으로 바뀌지 않아요.
		</p>
	</section>

	{#if !instrumentId}
		<p class="muted">종목 정보가 없어 참고 자료를 보여 줄 수 없어요.</p>
	{:else if status === 'loading' || (status === 'ok' && !Panel)}
		<TabLoading label="참고 자료 불러오는 중" minHeight="96px" />
	{:else if status === 'error'}
		<div class="err" role="alert">
			<span>참고 자료를 불러오지 못했어요</span>
			<button
				type="button"
				class="btn preset-outlined-surface-500 btn-sm"
				onclick={() => load(instrumentId)}>다시 시도</button
			>
		</div>
	{:else if status === 'ok' && ref && Panel}
		<Panel {ref} kind="review" onpickprice={onput} target="평균 단가 칸" bind:open={panelOpen} />
	{/if}
</div>

<style>
	.pref {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}
	.pv {
		border: 1px solid var(--color-card-line, var(--color-line));
		border-radius: var(--radius-lg, 16px);
		background: var(--mw-w);
		box-shadow: var(--mw-ws);
		padding: 12px 14px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	h4 {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
	}
	.calc {
		display: inline-flex;
		align-items: center;
		min-height: 20px;
		padding: 0 6px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--color-muted);
	}
	.guide,
	.foot,
	.muted {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
		line-height: 1.5;
	}
	.guide b {
		color: var(--color-emph, var(--color-text));
	}
	.grid {
		font-size: var(--text-sm);
	}
	.r {
		display: grid;
		grid-template-columns: minmax(84px, 1.1fr) minmax(0, 1fr) minmax(0, 1fr);
		gap: 8px;
		align-items: center;
		min-height: 34px;
		border-top: 1px solid var(--color-line);
	}
	.r.head {
		border-top: 0;
		min-height: 24px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
		font-weight: 600;
	}
	.r > span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.r > span:not(:first-child) {
		text-align: right;
	}
	[role='rowheader'] {
		color: var(--color-label, var(--color-muted));
		font-weight: 600;
	}
	[role='rowheader'] small {
		display: block;
		font-weight: 400;
		color: var(--color-subtle);
		font-size: var(--text-xs);
	}
	.num {
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
		color: var(--color-text);
	}
	.chg {
		font-weight: 700;
		color: var(--color-accent);
	}
	.num small {
		display: block;
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.same {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.err {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 14px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-lg, 16px);
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
</style>
