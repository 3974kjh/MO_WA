<script lang="ts">
	/**
	 * PPMB-48 커스텀 날짜 선택 창(지연 로드, 네이티브 date input 없음).
	 * - 한국식: 일요일 시작, 'YYYY.MM.DD'. 날짜는 Asia/Seoul 달력 날짜(calendar.ts).
	 * - 월 이동(버튼·좌우 밀기·PageUp/PageDown), 오늘 표시(테두리), max(기본 오늘) 이후는 고를 수 없음.
	 * - range: 처음 누르면 시작(=하루), 다음에 누르면 끝. 빠른 범위(전체 기간·오늘·최근 7일·이번 달·지난 1개월·3개월).
	 * - range=false(하루 고르기, PPMB-50): 빠른 선택은 '오늘'만, '전체 기간'(비우기)은 없다.
	 * - 키보드: 날짜 칸 화살표(하루·한 주), Home/End(주 처음·끝), PageUp/PageDown(달), Enter·Space(고르기).
	 * - 꼬리의 취소·적용만 반영. 바깥·Esc·뒤로 가기 = 취소(PickerSheet와 같은 방식).
	 */
	import { tick, untrack } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Sheet from '../Sheet.svelte';
	import PickFoot from './PickFoot.svelte';
	import { createBackGuard } from './backGuard.svelte';
	import {
		WEEKDAYS,
		addDays,
		addMonths,
		monthGrid,
		monthTitle,
		pickRange,
		quickRanges,
		rangeLabel,
		rangeSpoken,
		todayKst,
		weekday,
		type DayRange
	} from './calendar';

	let {
		open,
		title = '날짜 선택',
		from,
		to,
		range = true,
		max,
		onclose,
		onapply
	}: {
		open: boolean;
		title?: string;
		/** 적용된 시작('' = 전체 기간) */
		from: string;
		/** 적용된 끝(하루면 '' 또는 from) */
		to: string;
		range?: boolean;
		/** 고를 수 있는 마지막 날(기본: 오늘 KST) */
		max?: string;
		onclose: () => void;
		onapply: (v: { from: string; to: string }) => void;
	} = $props();

	const uid = $props.id();
	const today = todayKst();
	let last = $derived(max ?? today);
	let draft = $state<DayRange | null>(null);
	let view = $state(today.slice(0, 7));
	let focusDay = $state(today);
	let gridEl = $state<HTMLDivElement>();
	const guard = createBackGuard(() => onclose());

	$effect(() => {
		if (!open) return;
		untrack(() => {
			draft = from ? { from, to: to || from } : null;
			const anchor = draft?.to ?? today;
			view = anchor.slice(0, 7);
			focusDay = anchor;
			guard.open();
		});
	});
	$effect(() => {
		guard.watch();
	});

	let cells = $derived(monthGrid(view));
	let weeks = $derived(Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7)));
	let quick = $derived(
		range ? quickRanges(today) : quickRanges(today).filter((q) => q.id === 'today')
	);
	let appliedKey = $derived(from ? `${from}~${to || from}` : '');
	let draftKey = $derived(draft ? `${draft.from}~${draft.to}` : '');
	let summary = $derived(
		draft ? rangeLabel(draft.from, draft.to) : range ? '전체 기간' : '날짜 없음'
	);
	let hint = $derived(
		!range
			? '날짜를 고르세요.'
			: !draft
				? '시작 날짜를 고르세요.'
				: draft.from === draft.to
					? '끝 날짜를 고르면 기간이 돼요. 이대로 적용하면 하루만 봐요.'
					: '다른 날짜를 누르면 새 기간을 시작해요.'
	);
	let canNext = $derived(view < last.slice(0, 7));

	function cancel() {
		if (!open) return;
		onclose();
		void guard.leave();
	}
	async function apply() {
		if (!open) return;
		const d = draft;
		const changed = draftKey !== appliedKey;
		onclose();
		await guard.leave();
		if (changed)
			onapply(d ? { from: d.from, to: d.to === d.from ? '' : d.to } : { from: '', to: '' });
	}
	function pick(day: string) {
		if (day > last) return;
		draft = range ? pickRange(draft, day) : { from: day, to: day };
		focusDay = day;
		if (day.slice(0, 7) !== view) view = day.slice(0, 7);
	}
	function quickPick(r: DayRange | null) {
		draft = r ? { ...r } : null;
		const anchor = r?.to ?? today;
		view = anchor.slice(0, 7);
		focusDay = anchor;
	}
	function go(n: number) {
		const next = addMonths(view, n);
		if (n > 0 && next > last.slice(0, 7)) return;
		view = next;
		const dd = Math.min(Number(focusDay.slice(8, 10)), 28);
		focusDay = `${next}-${String(dd).padStart(2, '0')}`;
	}
	async function moveFocus(day: string) {
		if (day > last) day = last;
		focusDay = day;
		if (day.slice(0, 7) !== view) view = day.slice(0, 7);
		await tick();
		gridEl?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
	}
	function onkey(e: KeyboardEvent, day: string) {
		let next: string | null = null;
		if (e.key === 'ArrowLeft') next = addDays(day, -1);
		else if (e.key === 'ArrowRight') next = addDays(day, 1);
		else if (e.key === 'ArrowUp') next = addDays(day, -7);
		else if (e.key === 'ArrowDown') next = addDays(day, 7);
		else if (e.key === 'Home') next = addDays(day, -weekday(day));
		else if (e.key === 'End') next = addDays(day, 6 - weekday(day));
		else if (e.key === 'PageUp')
			next = addDays(`${addMonths(day.slice(0, 7), -1)}-01`, Number(day.slice(8, 10)) - 1);
		else if (e.key === 'PageDown')
			next = addDays(`${addMonths(day.slice(0, 7), 1)}-01`, Number(day.slice(8, 10)) - 1);
		if (!next) return;
		e.preventDefault();
		void moveFocus(next);
	}
	// 좌우로 밀어 달 이동(터치)
	let sx = 0;
	let sy = 0;
	function pdown(e: PointerEvent) {
		sx = e.clientX;
		sy = e.clientY;
	}
	function pup(e: PointerEvent) {
		const dx = e.clientX - sx;
		const dy = e.clientY - sy;
		if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
	}

	$effect(() => {
		const g = gridEl;
		if (!g) return;
		g.addEventListener('pointerdown', pdown, { passive: true });
		g.addEventListener('pointerup', pup, { passive: true });
		return () => {
			g.removeEventListener('pointerdown', pdown);
			g.removeEventListener('pointerup', pup);
		};
	});

	function cellState(day: string) {
		if (!draft) return '';
		if (day === draft.from && day === draft.to) return 'one';
		if (day === draft.from) return 'start';
		if (day === draft.to) return 'end';
		if (day > draft.from && day < draft.to) return 'mid';
		return '';
	}
	const STATE_WORD: Record<string, string> = {
		one: ', 선택됨',
		start: ', 시작 날짜',
		end: ', 끝 날짜',
		mid: ', 기간 안'
	};
	const dayLabel = (day: string) =>
		`${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 ${WEEKDAYS[weekday(day)]}요일${day === today ? ', 오늘' : ''}`;
</script>

<Sheet {open} onclose={cancel} {title}>
	<div class="ds" data-testid="date-sheet">
		<div class="quick" role="group" aria-label="빠른 기간">
			{#each quick as q (q.id)}
				{@const on = q.range
					? !!draft && draft.from === q.range.from && draft.to === q.range.to
					: !draft}
				<button
					type="button"
					class="qk"
					aria-pressed={on}
					data-quick={q.id}
					onclick={() => quickPick(q.range)}>{q.label}</button
				>
			{/each}
		</div>

		<div class="cal">
			<div class="mh">
				<button type="button" class="nav" aria-label="이전 달" onclick={() => go(-1)}
					><ChevronLeft size={20} strokeWidth={2} aria-hidden="true" /></button
				>
				<h3 class="mt" id="{uid}-m" aria-live="polite">{monthTitle(view)}</h3>
				<button
					type="button"
					class="nav"
					aria-label="다음 달"
					disabled={!canNext}
					onclick={() => go(1)}
					><ChevronRight size={20} strokeWidth={2} aria-hidden="true" /></button
				>
			</div>
			<div
				bind:this={gridEl}
				class="grid"
				role="grid"
				aria-labelledby="{uid}-m"
				data-testid="date-grid"
			>
				<div class="row wk" role="row">
					{#each WEEKDAYS as w (w)}<span class="wd" role="columnheader" aria-label="{w}요일"
							>{w}</span
						>{/each}
				</div>
				{#each weeks as wk (wk[0].day)}
					<div class="row" role="row">
						{#each wk as c (c.day)}
							{@const st = cellState(c.day)}
							<span class="cell {st}" role="gridcell" aria-selected={st ? 'true' : 'false'}>
								<button
									type="button"
									class="day"
									class:out={!c.inMonth}
									class:today={c.day === today}
									data-day={c.day}
									disabled={c.day > last}
									tabindex={c.day === focusDay ? 0 : -1}
									aria-label={dayLabel(c.day) + (st ? STATE_WORD[st] : '')}
									onclick={() => pick(c.day)}
									onkeydown={(e) => onkey(e, c.day)}>{Number(c.day.slice(8, 10))}</button
								>
							</span>
						{/each}
					</div>
				{/each}
			</div>
			<p class="hint">{hint}</p>
			<p class="sr-only" aria-live="polite">
				{draft ? rangeSpoken(draft.from, draft.to) : range ? '전체 기간' : '날짜 없음'}
			</p>
		</div>
	</div>
	{#snippet footer()}
		<PickFoot {summary} changed={draftKey !== appliedKey} oncancel={cancel} onapply={apply} />
	{/snippet}
</Sheet>

<style>
	.ds {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.quick {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.qk {
		min-height: 36px;
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
		transition:
			background-color var(--mw-dur-1) var(--mw-ease-std),
			border-color var(--mw-dur-1) var(--mw-ease-std);
	}
	.qk:hover {
		background: var(--color-surface-2);
	}
	.qk[aria-pressed='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.qk[aria-pressed='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.cal {
		padding: 12px;
		border-radius: var(--radius-md, 12px);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
	}
	.mh {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 8px;
	}
	.mt {
		margin: 0;
		font-size: var(--text-base, 16px);
		font-weight: 700;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.nav {
		display: inline-grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 999px;
		border: 0;
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
	}
	.nav:hover:not(:disabled) {
		background: var(--color-surface-3);
	}
	.nav:disabled {
		color: var(--color-subtle);
		cursor: default;
	}
	.grid {
		touch-action: pan-y;
		user-select: none;
	}
	.row {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
	}
	.wd {
		padding: 4px 0 6px;
		text-align: center;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-muted);
	}
	.cell {
		position: relative;
		display: grid;
		place-items: center;
		padding: 2px 0;
	}
	/* 범위 띠: 시작~끝 사이를 옅은 강조색으로 잇는다 */
	.cell.mid::before,
	.cell.start::before,
	.cell.end::before {
		content: '';
		position: absolute;
		top: 2px;
		bottom: 2px;
		left: 0;
		right: 0;
		background: var(--color-accent-soft);
	}
	.cell.start::before {
		left: 50%;
	}
	.cell.end::before {
		right: 50%;
	}
	.day {
		position: relative;
		z-index: 1;
		width: 40px;
		height: 40px;
		border-radius: 999px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		transition:
			background-color var(--mw-dur-1) var(--mw-ease-std),
			color var(--mw-dur-1) var(--mw-ease-std);
	}
	.day:hover:not(:disabled) {
		background: var(--color-surface-3);
	}
	.day.out {
		color: var(--color-subtle);
	}
	.day.today {
		border-color: var(--color-line-strong);
		font-weight: 700;
	}
	.day:disabled {
		color: var(--color-subtle);
		opacity: 0.45;
		cursor: default;
	}
	.cell.mid .day {
		color: var(--color-accent);
		font-weight: 600;
	}
	.cell.start .day,
	.cell.end .day,
	.cell.one .day {
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-weight: 700;
	}
	.day:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.hint {
		margin: 8px 2px 0;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	@media (max-width: 639px) {
		.day {
			width: 44px;
			height: 44px;
			max-width: 100%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.qk,
		.day {
			transition: none;
		}
	}
</style>
