<script lang="ts">
	/**
	 * B2 오늘 데이터 도착 현황판 — 홈 맨 위 한 줄(눌러서 펼치면 줄별 상세). 홈 번들에 들어가지 않는 지연 청크:
	 * 홈이 뜬 뒤 이 컴포넌트를 받고, 자료는 /home-block/status(읽기 전용)에서 따로 읽는다.
	 * 상태는 색 + 굵기 + 글자로 구분한다(색만으로 전하지 않음). 늦음·실패만 강조색, 나머지는 회색.
	 * 움직임: 줄이 부드럽게 나타나고(0.2초), 펼침은 높이 전환. 동작 줄이기 설정이면 움직임 없음.
	 */
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { PULL_REFRESH_EVENT } from '$lib/actions/refreshEvent';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { HomeStatusBlock } from '$lib/status/model';
	import { LINE_LABEL, STATE_WORD, lineDetails, lineTrail, summaryText } from '$lib/status/text';

	/** 앱을 다시 켰을 때(탭 복귀) 이 시간(ms)이 지났으면 다시 읽는다 */
	const STALE_MS = 60_000;

	let block = $state<HomeStatusBlock | null>(null);
	let failed = $state(false);
	let open = $state(false);
	let loadedAt = 0;
	let seq = 0;

	async function load() {
		const my = ++seq;
		failed = false;
		try {
			const res = await fetch(resolve('/home-block/status'));
			if (!res.ok) throw new Error(`status ${res.status}`);
			const b = (await res.json()) as HomeStatusBlock;
			if (b.statusError || !Array.isArray(b.lines) || !b.summary)
				throw new Error('status block failed');
			// 겹쳐 부른 경우(새로고침 연타) 가장 나중 요청의 답만 쓴다
			if (my !== seq) return;
			block = b;
			loadedAt = Date.now();
		} catch {
			// 이미 받아 둔 값이 있으면 그대로 두고(깜빡임 없음), 처음이면 한 줄 안내
			if (my === seq && !block) failed = true;
		}
	}
	onMount(() => {
		void load();
		const onVisible = () => {
			if (document.visibilityState === 'visible' && Date.now() - loadedAt > STALE_MS) void load();
		};
		// 당겨서 새로고침(L-3): 다른 카드와 같이 다시 받는다(받는 동안 지금 값은 그대로)
		const onRefresh = () => void load();
		document.addEventListener('visibilitychange', onVisible);
		window.addEventListener(PULL_REFRESH_EVENT, onRefresh);
		return () => {
			document.removeEventListener('visibilitychange', onVisible);
			window.removeEventListener(PULL_REFRESH_EVENT, onRefresh);
		};
	});

	let tone = $derived(block?.summary.tone ?? 'ok');
	let hasIssue = $derived(block?.lines.some((l) => l.issues.length > 0) ?? false);
</script>

<section
	class="ds"
	data-testid="home-status"
	data-tone={failed ? 'unknown' : tone}
	aria-label="오늘 데이터 도착 현황"
>
	{#if block}
		<button
			type="button"
			class="ds-sum"
			aria-expanded={open}
			aria-controls="ds-detail"
			data-testid="home-status-toggle"
			onclick={() => (open = !open)}
		>
			<span class="ds-bar" aria-hidden="true"></span>
			<span class="ds-text">{summaryText(block)}</span>
			<span class="ds-chev" class:open aria-hidden="true"
				><Icon icon={ChevronDown} size={16} /></span
			>
		</button>
		<div id="ds-detail" class="ds-detail" class:open>
			<div class="ds-inner" inert={!open}>
				<ul class="ds-list" data-testid="home-status-lines">
					{#each block.lines as line (line.key)}
						{@const details = lineDetails(line)}
						<li class="ds-row" data-state={line.state} data-key={line.key}>
							<span class="ds-name">{LINE_LABEL[line.key]}</span>
							<span class="ds-state">{STATE_WORD[line.state]}</span>
							<span class="ds-time num">{lineTrail(line)}</span>
							{#if details.length}
								<span class="ds-sub">{details.join(' · ')}</span>
							{/if}
						</li>
					{/each}
				</ul>
				{#if hasIssue}
					<p class="ds-more">
						<a href={resolve('/settings/audit')} data-testid="home-status-audit">활동 기록 보기</a>
					</p>
				{/if}
			</div>
		</div>
	{:else if failed}
		<div class="ds-sum ds-fail" data-testid="home-status-failed">
			<span class="ds-bar" aria-hidden="true"></span>
			<span class="ds-text">도착 현황을 불러오지 못했어요</span>
			<button type="button" class="ds-retry" onclick={load}>다시 시도</button>
		</div>
	{:else}
		<div class="ds-sum ds-pending" aria-busy="true" aria-label="도착 현황 불러오는 중">
			<span class="ds-bar" aria-hidden="true"></span>
			<span class="ds-text ds-skel">오늘 데이터 도착 현황</span>
		</div>
	{/if}
</section>

<style>
	.ds {
		margin-bottom: 16px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		animation: ds-in var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out) both;
	}
	@keyframes ds-in {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}
	.ds-sum {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 44px;
		padding: 0 14px 0 0;
		border: 0;
		background: none;
		color: var(--color-muted);
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
		border-radius: var(--radius-md);
	}
	button.ds-sum:hover {
		background: var(--color-surface-2);
	}
	.ds-bar {
		align-self: center;
		width: 6px;
		height: 6px;
		margin: 0 0 0 14px;
		border-radius: var(--radius-full);
		background: var(--color-line-strong);
		transition: background var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out);
	}
	.ds[data-tone='late'] .ds-bar,
	.ds[data-tone='failed'] .ds-bar {
		background: var(--color-accent);
	}
	.ds-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ds[data-tone='late'] .ds-text {
		color: var(--color-accent);
		font-weight: 600;
	}
	.ds[data-tone='failed'] .ds-text {
		color: var(--color-accent);
		font-weight: 700;
	}
	.ds[data-tone='ok'] .ds-text {
		color: var(--color-muted);
	}
	.ds-chev {
		display: inline-flex;
		transition: transform var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out);
	}
	.ds-chev.open {
		transform: rotate(180deg);
	}
	.ds-detail {
		display: grid;
		grid-template-rows: 0fr;
		transition: grid-template-rows var(--mw-dur-2, 0.2s) var(--mw-ease-out, ease-out);
	}
	.ds-detail.open {
		grid-template-rows: 1fr;
	}
	.ds-inner {
		overflow: hidden;
		min-height: 0;
	}
	.ds-list {
		margin: 0;
		padding: 4px 14px 12px 24px;
		list-style: none;
		border-top: 1px solid var(--color-line);
	}
	.ds-row {
		display: grid;
		grid-template-columns: 1fr auto auto;
		column-gap: 12px;
		align-items: baseline;
		padding: 8px 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.ds-row + .ds-row {
		border-top: 1px solid var(--color-line);
	}
	.ds-name {
		color: var(--color-text);
	}
	.ds-state {
		font-weight: 500;
	}
	.ds-time {
		min-width: 3.2em;
		text-align: right;
		color: var(--color-subtle);
	}
	.ds-sub {
		grid-column: 1 / -1;
		margin-top: 2px;
		color: var(--color-subtle);
		overflow-wrap: anywhere;
	}
	.ds-row[data-state='late'] .ds-state {
		color: var(--color-accent);
		font-weight: 600;
	}
	.ds-row[data-state='failed'] .ds-state {
		color: var(--color-accent);
		font-weight: 700;
	}
	.ds-row[data-state='none'] .ds-state,
	.ds-row[data-state='none'] .ds-name {
		color: var(--color-subtle);
	}
	.ds-more {
		margin: 0;
		padding: 0 14px 12px 24px;
		font-size: var(--text-sm);
	}
	.ds-more a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--color-accent);
		font-weight: 500;
	}
	.ds-retry {
		min-height: 44px;
		padding: 0 10px;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.ds-skel {
		color: transparent;
		background: linear-gradient(
			90deg,
			var(--color-surface-2) 25%,
			var(--color-surface-3) 50%,
			var(--color-surface-2) 75%
		);
		background-size: 200% 100%;
		border-radius: var(--radius-xs);
		max-width: 12em;
		height: 1em;
		animation: ds-shimmer 1.4s linear infinite;
	}
	@keyframes ds-shimmer {
		to {
			background-position: -200% 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ds,
		.ds-bar,
		.ds-chev,
		.ds-detail {
			animation: none;
			transition: none;
		}
		.ds-skel {
			animation: none;
		}
	}
</style>
