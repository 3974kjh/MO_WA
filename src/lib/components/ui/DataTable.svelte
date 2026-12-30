<script lang="ts" generics="T extends Record<string, unknown>">
	/**
	 * 표 (FE-02, DS §7-3, H §3)
	 * - PC: 헤더 고정, 숫자 우측 정렬 + tabular-nums, 행 호버
	 * - 모바일(<640): mobile='auto'면 열 ≥5 & 행 ≤10 → 카드형(data-label 자동), 아니면 가로 스크롤 + 첫 열 고정 + 우측 스크롤 힌트
	 * - PC(≥640): nowrap이면 칸 줄바꿈 없이 가로 스크롤(열이 많아 칸이 글자 단위로 꺾이는 것을 막는다). 첫 열 고정은 stickyFirst(t512 기본 켬)
	 * - 행 클릭: tabindex=0 + Enter
	 * - fit(t508): ≥640에서도 표가 감싸는 칸보다 넓어지면(가로 스크롤이 생기면) 카드 격자(2열)로 바꾼다.
	 *   표일 때 잰 원래 폭이 다시 들어가면 표로 돌아온다. 숫자 위주 열이 많은 표(포트폴리오)용
	 */
	import type { Snippet } from 'svelte';
	import type { Col } from './types';
	import { resolveMobileMode, type MobileMode } from './dataTableMode';
	import LoadingShimmer from './LoadingShimmer.svelte';

	let {
		columns,
		rows,
		mobile = 'auto',
		stickyFirst = true,
		nowrap = false,
		fit = false,
		caption,
		rowKey,
		rowLabel,
		onrowclick,
		empty,
		loading = false
	}: {
		columns: Col<T>[];
		rows: T[];
		mobile?: MobileMode | 'auto';
		/** PC에서도 첫 열 고정(가로 스크롤 표). 모바일 스크롤형은 항상 고정 */
		stickyFirst?: boolean;
		/** ≥640 에서 칸 안 줄바꿈 금지 + 넘치면 가로 스크롤(+우측 힌트). 열이 많은 표용. <640 카드형·스크롤형 규칙은 그대로 */
		nowrap?: boolean;
		/** ≥640에서 가로로 넘치면 카드 격자로(가로 스크롤 대신) */
		fit?: boolean;
		/** 스크린리더용 표 제목 */
		caption?: string;
		rowKey?: (row: T, i: number) => string | number;
		/** 클릭 가능한 행의 접근성 이름 */
		rowLabel?: (row: T) => string;
		onrowclick?: (row: T) => void;
		empty?: Snippet;
		loading?: boolean;
	} = $props();

	let mode = $derived(resolveMobileMode(mobile, columns.length, rows.length));
	let wrap = $state<HTMLDivElement>();
	let canScrollRight = $state(false);
	/** fit: 지금 카드 격자인지 + 표일 때 잰 원래 폭 */
	let squeeze = $state(false);
	/** t512: 옆으로 밀렸는지 — 고정 첫 칸 오른쪽 경계 그림자를 이때만 */
	let scrolled = $state(false);
	let natural = 0;

	function updateHint() {
		if (!wrap) return;
		if (fit) {
			if (!squeeze) {
				natural = wrap.scrollWidth;
				if (natural > wrap.clientWidth + 1 && wrap.clientWidth > 0) squeeze = true;
			} else if (wrap.clientWidth >= natural) squeeze = false;
		}
		scrolled = Math.abs(wrap.scrollLeft) > 1;
		canScrollRight = wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 1;
	}

	$effect(() => {
		if (!wrap) return;
		void rows.length;
		updateHint();
		// 카드↔표 전환이 크기를 다시 바꾸므로 관찰 콜백 안에서 바로 바꾸지 않고 다음 프레임에(RO 루프 경고 방지)
		let raf = 0;
		const ro = new ResizeObserver(() => {
			if (!raf)
				raf = requestAnimationFrame(() => {
					raf = 0;
					updateHint();
				});
		});
		ro.observe(wrap);
		return () => {
			ro.disconnect();
			if (raf) cancelAnimationFrame(raf);
		};
	});

	function alignClass(c: Col<T>) {
		return c.align === 'right' ? 'r' : c.align === 'center' ? 'c' : '';
	}
	function cellText(row: T, c: Col<T>) {
		const v = row[c.key];
		return v == null ? '—' : String(v);
	}
</script>

<div
	class="tbl-outer"
	class:hint={canScrollRight && (mode === 'scroll' || nowrap)}
	data-mode={mode}
	data-nowrap={nowrap ? '' : undefined}
>
	<div
		class="tbl-wrap table-wrap"
		bind:this={wrap}
		onscroll={updateHint}
		data-scrolled={scrolled ? '' : undefined}
	>
		<table
			class="tbl table {mode}"
			class:sticky-first={stickyFirst && !squeeze}
			class:nowrap
			class:fit={squeeze}
			class:sticky-m={mode === 'scroll'}
		>
			{#if caption}<caption class="sr-only">{caption}</caption>{/if}
			<thead>
				<tr>
					{#each columns as c (c.key)}
						<th scope="col" class={alignClass(c)}>{c.label}</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#if loading}
					<tr class="state-row"><td colspan={columns.length}><LoadingShimmer lines={3} /></td></tr>
				{:else if rows.length === 0}
					<tr class="state-row"
						><td colspan={columns.length}
							>{#if empty}{@render empty()}{:else}<p class="empty">데이터가 없습니다.</p>{/if}</td
						></tr
					>
				{:else}
					{#each rows as row, i (rowKey ? rowKey(row, i) : i)}
						<tr
							class:clickable={!!onrowclick}
							tabindex={onrowclick ? 0 : undefined}
							aria-label={onrowclick && rowLabel ? rowLabel(row) : undefined}
							onclick={onrowclick ? () => onrowclick(row) : undefined}
							onkeydown={onrowclick
								? (e) => {
										if (e.key === 'Enter') onrowclick(row);
									}
								: undefined}
						>
							{#each columns as c (c.key)}
								<td
									class="{alignClass(c)} {c.title ? 'title-cell' : ''}"
									class:num={c.num || c.align === 'right'}
									class:hide-m={c.hideOnMobile}
									data-label={c.label}
									>{#if c.render}{@render c.render(row)}{:else}{cellText(row, c)}{/if}</td
								>
							{/each}
						</tr>
					{/each}
				{/if}
			</tbody>
		</table>
	</div>
</div>

<style>
	.tbl-outer {
		position: relative;
		min-width: 0;
	}
	/* 우측 스크롤 힌트(그라데이션 그림자, H §7) */
	.tbl-outer::after {
		content: '';
		position: absolute;
		top: 1px;
		right: 1px;
		bottom: 1px;
		width: 28px;
		pointer-events: none;
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
		background: linear-gradient(to left, var(--color-surface), transparent);
		opacity: 0;
		transition: opacity 0.15s;
	}
	.tbl-outer.hint::after {
		opacity: 1;
	}
	.tbl-wrap {
		overflow-x: auto;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		-webkit-overflow-scrolling: touch;
	}
	:global(.card.flush) .tbl-wrap {
		border: 0;
		border-radius: 0;
	}
	table {
		border-collapse: separate;
		border-spacing: 0;
		width: 100%;
		font-size: var(--text-sm);
		line-height: var(--text-sm--line-height);
	}
	th {
		position: sticky;
		top: 0;
		background: var(--color-surface-2);
		color: var(--color-muted);
		font-weight: 500;
		text-align: left;
		padding: 10px 12px;
		border-bottom: 1px solid var(--color-line);
		white-space: nowrap;
	}
	td {
		padding: 11px 12px;
		border-bottom: 1px solid var(--color-line);
		vertical-align: middle;
	}
	tbody tr:last-child td {
		border-bottom: 0;
	}
	tbody tr:not(.state-row):hover td {
		background: var(--color-surface-2);
	}
	.r {
		text-align: right;
	}
	td.r {
		font-weight: 500;
	}
	.c {
		text-align: center;
	}
	td.num,
	th.r {
		font-family: var(--font-num);
		font-variant-numeric: tabular-nums;
	}
	tr.clickable {
		cursor: pointer;
	}
	tr.clickable:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	.empty {
		text-align: center;
		color: var(--color-subtle);
		padding: 16px 0;
	}
	.sticky-first th:first-child,
	.sticky-first td:first-child {
		position: sticky;
		left: 0;
		z-index: 1;
		background: var(--color-surface);
		transition: box-shadow 0.15s ease;
	}
	.sticky-first th:first-child {
		background: var(--color-surface-2);
		z-index: 3;
	}
	/* t512: 밀렸을 때만 고정 칸 오른쪽 1px 선 + 옅은 그림자 */
	.tbl-wrap[data-scrolled] .sticky-first :is(th, td):first-child,
	.tbl-wrap[data-scrolled] .sticky-m :is(th, td):first-child {
		box-shadow:
			inset -1px 0 0 var(--color-line),
			6px 0 10px -6px rgb(0 0 0 / 0.28);
	}
	.sticky-first tbody tr:hover td:first-child {
		background: var(--color-surface-2);
	}

	@media (min-width: 640px) {
		/* 열이 많은 표(포트폴리오 등): 표 폭을 내용 폭(max-content)으로 잡아 칸이 글자 단위로 꺾이지 않게 한다.
		   감싸는 영역보다 넓으면 .tbl-wrap 이 가로 스크롤, 좁으면 min-width:100% 로 꽉 채운다 */
		.nowrap {
			width: max-content;
			min-width: 100%;
		}
	}

	/* t508 fit: 넘치는 표 → 카드 격자(2열, 좁으면 1열). 칸 라벨은 data-label */
	.fit,
	.fit tbody,
	.fit tr,
	.fit td {
		display: block;
		width: 100%;
	}
	.fit thead {
		display: none;
	}
	.fit tbody {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
	}
	.fit tr {
		box-sizing: border-box;
		padding: 12px 16px;
		border-bottom: 1px solid var(--color-line);
		box-shadow: 1px 0 0 var(--color-line);
	}
	.fit tbody tr:hover td {
		background: transparent;
	}
	.fit td {
		border: 0;
		padding: 3px 0;
		display: flex;
		justify-content: space-between;
		gap: 12px;
		text-align: right;
		white-space: normal;
	}
	.fit td::before {
		content: attr(data-label);
		color: var(--color-subtle);
		font-size: var(--text-xs);
		text-align: left;
		flex: none;
		padding-top: 2px;
	}
	.fit td.title-cell {
		font-size: var(--text-md);
		padding-bottom: 6px;
		text-align: left;
	}
	.fit td.title-cell::before,
	.fit tr.state-row td::before {
		display: none;
	}
	.fit tr.state-row {
		grid-column: 1 / -1;
	}

	@media (max-width: 639px) {
		/* 카드형에서는 stickyFirst 가 카드 제목 칸을 고정하지 않는다(카드는 줄 단위로 쌓임) */
		.cards.sticky-first th:first-child,
		.cards.sticky-first td:first-child {
			position: static;
			box-shadow: none;
			background: transparent;
		}
		/* 스크롤형: 첫 열 고정 */
		.sticky-m th:first-child,
		.sticky-m td:first-child {
			position: sticky;
			left: 0;
			z-index: 1;
			background: var(--color-surface);
		}
		.sticky-m th:first-child {
			background: var(--color-surface-2);
			z-index: 3;
		}
		.scroll th,
		.scroll td {
			white-space: nowrap;
		}
		/* 카드형: 행 → 카드, 셀 라벨은 data-label */
		.cards,
		.cards tbody,
		.cards tr,
		.cards td {
			display: block;
			width: 100%;
		}
		.cards thead {
			display: none;
		}
		.cards tr {
			padding: 10px 12px;
			background: var(--mw-w);
			box-shadow: var(--mw-ws);
			border-bottom: 0;
			border-radius: 8px;
		}
		.cards tr + tr {
			margin-top: 8px;
		}
		:global(.card.flush) .tbl-wrap:has(.cards) {
			background: transparent;
			padding: 0 12px 12px;
		}
		.cards tr:last-child {
			border-bottom: 0;
		}
		.cards tbody tr:hover td,
		.cards.sticky-first tbody tr:hover td:first-child {
			/* t496: 터치에서 눌린 카드 제목 칸에 회색 배경이 남지 않게(stickyFirst hover 규칙이 이기던 문제) */
			background: transparent;
		}
		.cards td {
			border: 0;
			padding: 3px 0;
			display: flex;
			justify-content: space-between;
			gap: 12px;
			text-align: right;
		}
		.cards td::before {
			content: attr(data-label);
			color: var(--color-subtle);
			font-size: var(--text-xs);
			text-align: left;
			flex: none;
			padding-top: 2px;
		}
		.cards td.title-cell {
			font-size: var(--text-md);
			padding-bottom: 6px;
			text-align: left;
			border-bottom: 1px solid var(--color-line);
			margin-bottom: 4px;
		}
		.cards td.title-cell::before {
			display: none;
		}
		.cards tr.state-row td::before {
			display: none;
		}
		.cards td.hide-m {
			display: none;
		}
	}
</style>
