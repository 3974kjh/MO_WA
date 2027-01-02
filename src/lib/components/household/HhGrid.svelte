<script lang="ts">
	/**
	 * t502 월별 입력 시트(지연 청크). 구글 시트처럼 칸에 값을 넣고 한 번에 저장한다.
	 * - 잔액: 계좌 × 월(그 달 말 잔액). 수입·지출: 항목 × 월(실제 금액). 예정 금액은 흐린 글자(placeholder)로만 보이고
	 *   저장되지 않는다(자동 채움 없음). 칸을 비우고 저장하면 그 칸은 지워진다(값 null).
	 * - 키보드: Enter/Shift+Enter 아래·위, ↑↓ 위아래, ←→ 글자 끝에서 옆 칸, Esc 되돌리기. 시트에서 복사한 표 붙여넣기 가능.
	 * - '120만', '1억 2000만', '1,200,000' 모두 읽는다. 가로 스크롤만(세로 내부 스크롤 없음).
	 */
	import { deserialize } from '$app/forms';
	import { toast } from '$lib/components/ui/toast.svelte';
	import { stickyCol } from '$lib/actions/stickyCol';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import { cellMap, plannedAmount } from '$lib/household/calc';
	import {
		ACCOUNT_KINDS,
		DIR_LABEL,
		FLOW_DIRS,
		KIND_LABEL,
		monthLabel,
		parseWon,
		wonText,
		type HhAccount,
		type HhCell,
		type HhFlow,
		type Month
	} from '$lib/household/model';

	let {
		accounts,
		flows,
		balances,
		flowValues,
		month,
		action,
		onsaved
	}: {
		accounts: readonly HhAccount[];
		flows: readonly HhFlow[];
		balances: readonly HhCell[];
		flowValues: readonly HhCell[];
		month: Month;
		action: string;
		onsaved: () => Promise<void> | void;
	} = $props();

	type Mode = 'balance' | 'flow';
	let mode = $state<Mode>('balance');
	// svelte-ignore state_referenced_locally
	let year = $state(Number(month.slice(0, 4)));
	let showArchived = $state(false);
	let months = $derived(
		Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}` as Month)
	);

	let bal = $derived(cellMap(balances));
	let fv = $derived(cellMap(flowValues));
	/** key `${mode}|${id}|${month}` → 입력 글자 */
	let dirty = $state<Record<string, string>>({});
	let busy = $state(false);
	let dirtyCount = $derived(Object.keys(dirty).length);

	type Row = {
		id: string;
		name: string;
		sub: string;
		group: string;
		archived: boolean;
		flow?: HhFlow;
	};
	let rows = $derived.by((): Row[] => {
		if (mode === 'balance') {
			return ACCOUNT_KINDS.flatMap((k) =>
				accounts
					.filter((a) => a.kind === k && (showArchived || !a.archived))
					.map((a) => ({
						id: a.id,
						name: a.name,
						sub: a.institution ?? KIND_LABEL[k],
						group: KIND_LABEL[k],
						archived: a.archived
					}))
			);
		}
		return FLOW_DIRS.flatMap((d) =>
			flows
				.filter((f) => f.direction === d && (showArchived || !f.archived))
				.map((f) => ({
					id: f.id,
					name: f.name,
					sub: f.category,
					group: DIR_LABEL[d],
					archived: f.archived,
					flow: f
				}))
		);
	});

	const key = (id: string, m: Month) => `${mode}|${id}|${m}`;
	function stored(id: string, m: Month): number | undefined {
		return (mode === 'balance' ? bal : fv).get(id)?.get(m);
	}
	function shown(id: string, m: Month): string {
		const k = key(id, m);
		if (k in dirty) return dirty[k];
		const v = stored(id, m);
		return v === undefined ? '' : wonText(v);
	}
	function bad(id: string, m: Month): boolean {
		const k = key(id, m);
		if (!(k in dirty)) return false;
		const v = parseWon(dirty[k]);
		return v != null && Number.isNaN(v);
	}
	function setCell(id: string, m: Month, text: string) {
		const k = key(id, m);
		const v = stored(id, m);
		const parsed = parseWon(text);
		const same = parsed === null ? v === undefined : parsed === v;
		if (same) {
			const next = { ...dirty };
			delete next[k];
			dirty = next;
		} else dirty = { ...dirty, [k]: text };
	}
	function tidy(id: string, m: Month) {
		const k = key(id, m);
		if (!(k in dirty)) return;
		const p = parseWon(dirty[k]);
		if (p != null && !Number.isNaN(p)) dirty = { ...dirty, [k]: wonText(p) };
	}

	let colSum = $derived.by(() => {
		// 열 합계(입력값 기준; 수입·지출은 입력이 없으면 예정 금액)
		return months.map((m) => {
			const by: Record<string, number> = {};
			for (const r of rows) {
				const t = shown(r.id, m);
				const p = t === '' ? null : parseWon(t);
				let v = p != null && !Number.isNaN(p) ? p : null;
				if (v == null && r.flow && !r.archived) v = plannedAmount(r.flow, m) || null;
				if (v == null) continue;
				by[r.group] = (by[r.group] ?? 0) + v;
			}
			return by;
		});
	});
	let groups = $derived([...new Set(rows.map((r) => r.group))]);

	let tbl = $state<HTMLTableElement | null>(null);
	let scroller = $state<HTMLElement | null>(null);
	// 이번 달 칸이 보이게 가로 위치를 맞춘다(연도·모드가 바뀔 때)
	$effect(() => {
		void year;
		void mode;
		const el = scroller;
		const now = tbl?.querySelector<HTMLElement>('thead th.now');
		if (!el || !now) return;
		const over = now.offsetLeft + now.offsetWidth - el.clientWidth + 8;
		el.scrollLeft = over > 0 ? over : 0;
	});
	function focusAt(r: number, c: number) {
		const el = tbl?.querySelector<HTMLInputElement>(`input[data-r="${r}"][data-c="${c}"]`);
		if (el) {
			el.focus();
			el.select();
		}
	}
	function onkey(e: KeyboardEvent, r: number, c: number, id: string, m: Month) {
		const el = e.currentTarget as HTMLInputElement;
		if (e.key === 'Enter') {
			e.preventDefault();
			tidy(id, m);
			focusAt(r + (e.shiftKey ? -1 : 1), c);
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			tidy(id, m);
			focusAt(r + (e.key === 'ArrowDown' ? 1 : -1), c);
		} else if (
			e.key === 'ArrowRight' &&
			el.selectionStart === el.value.length &&
			el.selectionEnd === el.value.length
		) {
			e.preventDefault();
			tidy(id, m);
			focusAt(r, c + 1);
		} else if (e.key === 'ArrowLeft' && el.selectionStart === 0 && el.selectionEnd === 0) {
			e.preventDefault();
			tidy(id, m);
			focusAt(r, c - 1);
		} else if (e.key === 'Escape') {
			const k = key(id, m);
			if (k in dirty) {
				e.preventDefault();
				const next = { ...dirty };
				delete next[k];
				dirty = next;
			}
		}
	}
	/** 시트에서 복사한 여러 칸(탭·줄바꿈) 붙여넣기 */
	function onpaste(e: ClipboardEvent, r: number, c: number) {
		const t = e.clipboardData?.getData('text/plain') ?? '';
		if (!/[\t\n]/.test(t.trim())) return;
		e.preventDefault();
		const lines = t.replace(/\r/g, '').replace(/\n$/, '').split('\n');
		lines.forEach((line, i) => {
			const row = rows[r + i];
			if (!row) return;
			line.split('\t').forEach((cell, j) => {
				const m = months[c + j];
				if (m) setCell(row.id, m, cell.trim());
			});
		});
		toast.show(`${lines.length}줄을 붙여 넣었어요. 저장해야 반영돼요.`);
	}

	async function save() {
		if (busy || dirtyCount === 0) return;
		const cells: Array<{ kind: Mode; id: string; month: Month; value: number | null }> = [];
		for (const [k, t] of Object.entries(dirty)) {
			const [md, id, m] = k.split('|') as [Mode, string, Month];
			const v = parseWon(t);
			if (v != null && Number.isNaN(v)) {
				toast.show('읽을 수 없는 칸이 있어요. 빨간 칸을 고쳐 주세요.', { tone: 'err' });
				return;
			}
			cells.push({ kind: md, id, month: m, value: v });
		}
		busy = true;
		try {
			const body = new FormData();
			body.set('cells', JSON.stringify(cells));
			const res = await fetch(`${action}?/saveCells`, {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await res.text());
			if (result.type === 'success') {
				await onsaved();
				dirty = {};
				toast.show(`${cells.length}칸을 저장했어요.`, { tone: 'ok' });
			} else {
				const d = (result.type === 'failure' ? result.data : null) as { message?: string } | null;
				toast.show(d?.message ?? '저장하지 못했어요. 잠시 후 다시 시도해 주세요.', { tone: 'err' });
			}
		} catch {
			toast.show('저장하지 못했어요. 잠시 후 다시 시도해 주세요.', { tone: 'err' });
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		if (dirtyCount === 0) return;
		const h = (e: BeforeUnloadEvent) => e.preventDefault();
		addEventListener('beforeunload', h);
		return () => removeEventListener('beforeunload', h);
	});
	const MODES = [
		{ value: 'balance' as Mode, label: '잔액' },
		{ value: 'flow' as Mode, label: '수입·지출' }
	];
	const fmtSum = (v: number | undefined) => (v ? wonText(v) : '');
</script>

<div class="grid-wrap" data-testid="hh-grid">
	<div class="bar">
		<SegmentedControl
			ariaLabel="시트 종류"
			options={MODES}
			value={mode}
			onchange={(v) => (mode = v)}
		/>
		<div class="yr" role="group" aria-label="연도">
			<button type="button" class="ib" aria-label="이전 해" onclick={() => (year -= 1)}>‹</button>
			<b class="num">{year}년</b>
			<button type="button" class="ib" aria-label="다음 해" onclick={() => (year += 1)}>›</button>
		</div>
		<label class="arch"
			><input class="checkbox" type="checkbox" bind:checked={showArchived} /> 보관한 항목도 보기</label
		>
	</div>
	<p class="help">
		{#if mode === 'balance'}각 달 <b>말일 기준 잔액</b>을 적어요. 대출은
			<b>남은 원금</b>이에요.{:else}실제로 들어오고 나간 <b>금액</b>을 적어요. 흐린 숫자는 등록한
			<b>예정 금액</b>이고, 다를 때만 적으면 돼요.{/if}
		<span class="tip"
			>‘120만’·‘1억 2000만’도 돼요 · Enter 아래 칸 · 시트에서 복사한 표 붙여넣기</span
		>
	</p>

	{#if rows.length === 0}
		<p class="empty">
			{mode === 'balance'
				? '먼저 항목 관리에서 자산·부채를 추가해 주세요.'
				: '먼저 항목 관리에서 수입·지출을 추가해 주세요.'}
		</p>
	{:else}
		<div
			class="scroll"
			role="region"
			aria-label="월별 입력 시트 (가로로 넘겨 보기)"
			tabindex="-1"
			bind:this={scroller}
			use:stickyCol
		>
			<table bind:this={tbl} class="sheet">
				<thead>
					<tr>
						<th scope="col" class="rh">항목</th>
						{#each months as m (m)}
							<th scope="col" class:now={m === month} class:future={m > month}
								>{monthLabel(m, 'short')}{#if m === month}<i>이번 달</i>{/if}</th
							>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each rows as r, ri (r.id)}
						{#if ri === 0 || rows[ri - 1].group !== r.group}
							<tr class="grp">
								<th scope="rowgroup" class="rh">{r.group}</th>
								<td colspan={months.length}></td>
							</tr>
						{/if}
						<tr class:arch-row={r.archived}>
							<th scope="row" class="rh"
								><span class="nm">{r.name}</span><span class="sb"
									>{r.sub}{r.archived ? ' · 보관' : ''}</span
								></th
							>
							{#each months as m, ci (m)}
								{@const pl = r.flow ? plannedAmount(r.flow, m) : 0}
								<td class:now={m === month}>
									<input
										class="cell num"
										class:dirty={key(r.id, m) in dirty}
										data-r={ri}
										data-c={ci}
										inputmode="numeric"
										autocomplete="off"
										enterkeyhint="next"
										aria-label="{r.name} {monthLabel(m)}"
										aria-invalid={bad(r.id, m) ? 'true' : undefined}
										placeholder={pl ? wonText(pl) : ''}
										value={shown(r.id, m)}
										oninput={(e) => setCell(r.id, m, (e.currentTarget as HTMLInputElement).value)}
										onblur={() => tidy(r.id, m)}
										onkeydown={(e) => onkey(e, ri, ci, r.id, m)}
										onpaste={(e) => onpaste(e, ri, ci)}
									/>
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
				<tfoot>
					{#each groups as g (g)}
						<tr>
							<th scope="row" class="rh">{g} 합계</th>
							{#each months as m, ci (m)}
								<td class="sum num" class:now={m === month}>{fmtSum(colSum[ci][g])}</td>
							{/each}
						</tr>
					{/each}
				</tfoot>
			</table>
		</div>
		{#if mode === 'flow'}<p class="foot">합계는 입력한 값, 없으면 예정 금액으로 더해요.</p>{/if}
	{/if}

	<div
		class="save"
		class:on={dirtyCount > 0}
		aria-live="polite"
		data-scrolltop-hide={dirtyCount > 0 ? '' : undefined}
	>
		<span class="cnt"
			>{#if dirtyCount > 0}<b class="num">{dirtyCount}</b>칸 바뀜 · 아직 저장 안 됨{:else}바뀐 칸이
				없어요{/if}</span
		>
		<button
			type="button"
			class="btn preset-outlined-surface-500"
			disabled={dirtyCount === 0 || busy}
			onclick={() => (dirty = {})}>되돌리기</button
		>
		<button
			type="button"
			class="btn-primary-m btn preset-filled-brand"
			data-action="hh-save-cells"
			disabled={dirtyCount === 0 || busy}
			onclick={save}>{busy ? '저장 중…' : '저장'}</button
		>
	</div>
</div>

<style>
	.grid-wrap {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
	}
	.yr {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.yr b {
		min-width: 64px;
		text-align: center;
		font-size: var(--text-base, 15px);
	}
	.ib {
		width: 36px;
		height: 36px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 18px;
		line-height: 1;
		cursor: pointer;
	}
	.ib:hover {
		background: var(--color-surface-2);
	}
	.arch {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-sm);
		color: var(--color-muted);
		margin-left: auto;
	}
	.help {
		font-size: var(--text-sm);
		color: var(--color-muted);
		margin: 0;
		line-height: 1.55;
	}
	.help b {
		color: var(--color-text);
	}
	.tip {
		display: block;
		font-size: 12px;
		color: var(--color-subtle);
	}
	.empty {
		padding: 24px 12px;
		text-align: center;
		color: var(--color-muted);
		background: var(--color-surface-2);
		border-radius: var(--radius-sm);
	}
	.scroll {
		overflow-x: auto;
		overflow-y: hidden;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md, 12px);
		-webkit-overflow-scrolling: touch;
	}
	.sheet {
		border-collapse: separate;
		border-spacing: 0;
		min-width: 100%;
		font-size: var(--text-sm);
	}
	th,
	td {
		border-bottom: 1px solid var(--color-line);
		padding: 0;
		background: var(--color-surface);
	}
	thead th {
		position: sticky;
		top: 0;
		height: 40px;
		padding: 0 8px;
		font-weight: 600;
		color: var(--color-muted);
		text-align: right;
		white-space: nowrap;
		font-size: 12px;
	}
	thead th i {
		display: block;
		font-style: normal;
		font-size: 10px;
		color: var(--color-accent);
		font-weight: 700;
	}
	thead th.future {
		color: var(--color-subtle);
	}
	thead th.now {
		color: var(--color-accent);
	}
	.rh {
		position: sticky;
		left: 0;
		z-index: 1;
		text-align: left;
		min-width: 132px;
		max-width: 170px;
		padding: 6px 10px;
		border-right: 1px solid var(--color-line);
	}
	thead .rh {
		z-index: 4;
	}
	/* t512: 옆으로 밀렸을 때만 고정 열 경계 그림자 */
	.rh,
	.grp th {
		transition: box-shadow 0.15s ease;
	}
	.scroll:global([data-scrolled]) .rh,
	.scroll:global([data-scrolled]) .grp th {
		box-shadow: 6px 0 10px -6px rgb(0 0 0 / 0.28);
	}
	.nm {
		display: block;
		font-weight: 700;
		color: var(--color-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sb {
		display: block;
		font-size: 11px;
		color: var(--color-subtle);
		font-weight: 400;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.grp td {
		background: var(--color-surface-2);
	}
	.grp th {
		text-align: left;
		padding: 6px 10px;
		font-size: 12px;
		font-weight: 700;
		color: var(--color-muted);
		background: var(--color-surface-2);
		position: sticky;
		left: 0;
		z-index: 1;
	}
	td.now {
		background: color-mix(in srgb, var(--color-accent) 5%, var(--color-surface));
	}
	.cell {
		width: 100%;
		min-width: 96px;
		height: 42px;
		border: 0;
		border-left: 1px solid transparent;
		background: transparent;
		color: var(--color-text);
		text-align: right;
		padding: 0 10px;
		font-variant-numeric: tabular-nums;
		font-size: var(--text-sm);
		border-radius: 0;
	}
	.cell::placeholder {
		color: var(--color-subtle);
		opacity: 0.75;
	}
	.cell:focus {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
		background: var(--color-surface);
	}
	.cell.dirty {
		font-weight: 700;
		color: var(--color-accent);
		background: var(--color-accent-soft);
	}
	.cell[aria-invalid='true'] {
		outline: 2px solid var(--color-up);
		outline-offset: -2px;
		color: var(--color-up);
	}
	.arch-row .nm {
		color: var(--color-muted);
	}
	tfoot th,
	tfoot td {
		background: var(--color-surface-2);
		font-weight: 700;
		color: var(--color-text);
		height: 38px;
	}
	.sum {
		text-align: right;
		padding: 0 10px;
		white-space: nowrap;
	}
	.foot {
		margin: 0;
		font-size: 12px;
		color: var(--color-subtle);
	}
	/* 바뀐 칸이 있을 때만 화면 아래에 붙는다 */
	.save {
		position: static;
		bottom: calc(12px + env(safe-area-inset-bottom, 0px));
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		padding: 10px 12px;
		border-radius: var(--radius-md, 12px);
		background: var(--color-surface);
		border: 1px solid var(--color-line);
	}
	.save.on {
		position: sticky;
		border-color: var(--color-accent);
		box-shadow: var(--shadow-pop);
	}
	.cnt {
		flex: 1 1 auto;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.cnt b {
		color: var(--color-accent);
		font-size: var(--text-base, 15px);
	}
	@media (max-width: 639px) {
		.save {
			bottom: calc(var(--size-tabbar) + var(--inset-b, 0px) + 8px);
		}
		.arch {
			margin-left: 0;
		}
		.rh {
			min-width: 112px;
			max-width: 128px;
		}
		.cell {
			min-width: 88px;
		}
	}
</style>
