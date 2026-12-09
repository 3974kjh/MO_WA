<script lang="ts">
	/**
	 * B3-8 관심 단지 탭 맨 위 "이번 주 변화"(지난 7일). 자료가 없는 묶음은 통째로 숨기고, 모두 비면 카드가 없다(page load가 null).
	 * 묶음: 새로 잡힌 단지 · 사라진 매물 · 호가·시세 변화(오른 것은 빨강, 내린 것은 파랑 — 부호와 글자도 같이) · 곧 시작하는 청약.
	 * 단지 줄은 누르면 그 단지의 점수 근거 시트(시세 추이 포함)가 열리고, 청약 줄은 청약 탭으로 간다. 색 배지·이모지 없음.
	 * 계산은 $lib/realestate/weekly.ts(순수). 여기서는 글자 모양만 만든다.
	 */
	import { formatWon } from '$lib/format/money';
	import { signedPct } from '$lib/realestate/history';
	import { monthDay } from '$lib/realestate/stale';
	import type { WeeklyModel, WeeklyMove } from '$lib/realestate/weekly';

	let {
		weekly,
		onopen,
		subsHref
	}: {
		weekly: WeeklyModel;
		onopen: (id: string) => void;
		subsHref: string;
	} = $props();

	const won = (v: number) => {
		const f = formatWon(v * 1e4);
		return f.text + (f.unit === '만 원' ? '만' : '');
	};
	const deltaText = (m: WeeklyMove) => {
		const f = formatWon(m.delta * 1e4, { plus: true });
		return `${f.text}${f.unit === '만 원' ? '만' : ''}`;
	};
	// L-1: 부호는 반올림 전 값으로, 아주 작으면 '+<0.1%'
	const pctText = (m: WeeklyMove) => signedPct(m.pct);
	const kindText = (m: WeeklyMove) => (m.kind === 'ask' ? '최저 호가' : '실거래 중앙값');
	let range = $derived(`${monthDay(weekly.since)} ~ ${monthDay(weekly.today)}`);
	// 줄 나타남 순서(--i): 그릴 때마다 0부터(Nit-3: 예전 누적 카운터는 다시 그려질 때마다 지연이 늘었다)
	let off = $derived({
		added: weekly.moves.length,
		gone: weekly.moves.length + weekly.added.length,
		subs: weekly.moves.length + weekly.added.length + weekly.gone.length
	});
</script>

<section class="wk card" aria-labelledby="wk-h" data-testid="weekly-card">
	<header>
		<h2 id="wk-h">이번 주 변화</h2>
		<span class="rg">지난 7일 · {range}</span>
	</header>

	{#if weekly.moves.length}
		<div class="blk" data-testid="weekly-moves">
			<h3>호가·시세 변화 <small>{weekly.moves.length + weekly.movesMore}곳</small></h3>
			<ul>
				{#each weekly.moves as m, k (m.id)}
					<li style:--i={k}>
						<button type="button" class="row" onclick={() => onopen(m.id)}>
							<span class="l">
								<b class="nm">{m.name}</b>
								<span class="wsub">{kindText(m)} {won(m.from)} → {won(m.to)} · {m.days}일간</span>
							</span>
							<span class="r {m.delta > 0 ? 'up' : 'down'}">
								<span class="sr-only">{m.delta > 0 ? '상승' : '하락'} </span>{deltaText(m)}
								<small>{pctText(m)}</small>
							</span>
						</button>
					</li>
				{/each}
			</ul>
			{#if weekly.movesMore}<p class="more">외 {weekly.movesMore}곳</p>{/if}
		</div>
	{/if}

	{#if weekly.added.length}
		<div class="blk" data-testid="weekly-added">
			<h3>새로 잡힌 단지 <small>{weekly.added.length + weekly.addedMore}곳</small></h3>
			<ul>
				{#each weekly.added as c, k (c.id)}
					<li style:--i={off.added + k}>
						<button type="button" class="row" onclick={() => onopen(c.id)}>
							<span class="l">
								<b class="nm">{c.name}</b>
								{#if c.region}<span class="wsub">{c.region}</span>{/if}
							</span>
						</button>
					</li>
				{/each}
			</ul>
			{#if weekly.addedMore}<p class="more">외 {weekly.addedMore}곳</p>{/if}
		</div>
	{/if}

	{#if weekly.gone.length}
		<div class="blk" data-testid="weekly-gone">
			<h3>사라진 매물 <small>{weekly.gone.length + weekly.goneMore}곳</small></h3>
			<ul>
				{#each weekly.gone as c, k (c.id)}
					<li style:--i={off.gone + k}>
						<button type="button" class="row gone" onclick={() => onopen(c.id)}>
							<span class="l">
								<b class="nm">{c.name}</b>
								<span class="wsub">{c.note}</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
			{#if weekly.goneMore}<p class="more">외 {weekly.goneMore}곳</p>{/if}
		</div>
	{/if}

	{#if weekly.subs.length}
		<div class="blk" data-testid="weekly-subs">
			<h3>곧 시작하는 청약 <small>{weekly.subs.length + weekly.subsMore}건</small></h3>
			<ul>
				{#each weekly.subs as s, k (s.id)}
					<li style:--i={off.subs + k}>
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- page의 realestateHref가 resolve('/(app)/realestate')에 ?tab을 붙여 만든 주소 -->
						<a class="row" href={subsHref}>
							<span class="l">
								<b class="nm">{s.name}</b>
								{#if s.region}<span class="wsub">{s.region}</span>{/if}
							</span>
							<span class="r when"><b>{s.whenText}</b> <small>{s.startText} 접수 시작</small></span>
						</a>
					</li>
				{/each}
			</ul>
			{#if weekly.subsMore}<p class="more">외 {weekly.subsMore}건 · 청약 탭에서 보기</p>{/if}
		</div>
	{/if}
</section>

<style>
	.wk {
		margin-top: 16px;
		padding: 16px 20px 8px;
		border-radius: var(--radius-md);
	}
	@media (max-width: 639px) {
		.wk {
			padding: 16px 16px 8px;
		}
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 2px 12px;
	}
	h2 {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
	}
	.rg {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.blk {
		margin-top: 14px;
	}
	.blk + .blk {
		padding-top: 12px;
		border-top: 1px solid var(--color-line);
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
	}
	h3 small {
		margin-left: 4px;
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--color-subtle);
	}
	ul {
		list-style: none;
		margin: 2px 0 0;
		padding: 0;
	}
	li {
		animation: wk-in 0.35s calc(var(--i, 0) * 45ms) ease-out both;
	}
	@keyframes wk-in {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		min-height: 48px;
		padding: 6px 0;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font: inherit;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
	}
	.row:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-xs);
	}
	.l {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.nm {
		font-size: var(--text-sm);
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.wsub {
		font-size: var(--text-xs);
		color: var(--color-subtle);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.r {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		font-size: var(--text-sm);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.r small {
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.r.up {
		color: var(--color-up);
	}
	.r.down {
		color: var(--color-down);
	}
	.r.when b {
		font-weight: 700;
	}
	.r.when small {
		color: var(--color-subtle);
		font-weight: 500;
	}
	.row.gone .nm {
		color: var(--color-subtle);
		text-decoration: line-through;
	}
	.more {
		margin: 0 0 4px;
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	@media (prefers-reduced-motion: reduce) {
		li {
			animation: none;
		}
	}
</style>
