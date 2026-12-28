<script lang="ts">
	/**
	 * PPMB-48 선택 창(지연 로드). 필터 셀렉트(FilterSelect)와 떠 있는 칩(ContextChipView)이 함께 쓴다.
	 * - 모바일 하단 시트 · PC 중앙 작은 시트(Sheet). 고르는 동안은 창 안의 임시 값만 바뀐다.
	 * - 꼬리의 취소(X)·적용(체크)만 반영/취소한다. 바깥(스크림)·Esc·손잡이·닫기 X·뒤로 가기 = 취소.
	 * - 묶음마다 radiogroup(화살표·Home·End로 이동하며 고름). 선택지가 많으면 한 줄 목록, 적으면 알약.
	 */
	import { untrack } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import Sheet from '../Sheet.svelte';
	import PickFoot from './PickFoot.svelte';
	import { createBackGuard } from './backGuard.svelte';
	import type { PickGroup, PickResult } from './types';

	let {
		open,
		title,
		groups,
		onclose,
		onapply,
		testid = 'picker-sheet'
	}: {
		open: boolean;
		title: string;
		groups: PickGroup[];
		/** 창을 닫는다(부모의 open=false). 취소·적용 모두 먼저 부른다 */
		onclose: () => void;
		/** 적용: 바뀐 묶음만 담는다(바뀐 것이 없으면 부르지 않음) */
		onapply: (changed: PickResult, all: PickResult) => void;
		testid?: string;
	} = $props();

	const uid = $props.id();
	let draft = $state<PickResult>({});
	const applied = $derived<PickResult>(Object.fromEntries(groups.map((g) => [g.key, g.value])));
	const guard = createBackGuard(() => onclose());

	// 열릴 때마다 임시 값 = 적용된 값
	$effect(() => {
		if (!open) return;
		untrack(() => {
			draft = { ...applied };
			guard.open();
		});
	});
	$effect(() => {
		guard.watch();
	});

	let changedKeys = $derived(groups.filter((g) => draft[g.key] !== g.value).map((g) => g.key));
	let summary = $derived(
		groups
			.map((g) => g.options.find((o) => o.id === (draft[g.key] ?? g.value))?.label)
			.filter(Boolean)
			.join(' · ')
	);

	function cancel() {
		if (!open) return;
		onclose();
		void guard.leave();
	}
	async function apply() {
		if (!open) return;
		const all = { ...draft };
		const changed = Object.fromEntries(changedKeys.map((k) => [k, all[k]]));
		onclose();
		await guard.leave();
		if (Object.keys(changed).length) onapply(changed, all);
	}

	function choose(g: PickGroup, id: string) {
		draft = { ...draft, [g.key]: id };
	}
	function onkey(e: KeyboardEvent, g: PickGroup, i: number) {
		const n = g.options.length;
		let j = -1;
		if (e.key === 'ArrowDown' || e.key === 'ArrowRight') j = (i + 1) % n;
		else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') j = (i - 1 + n) % n;
		else if (e.key === 'Home') j = 0;
		else if (e.key === 'End') j = n - 1;
		if (j < 0) return;
		e.preventDefault();
		choose(g, g.options[j].id);
		const box = (e.currentTarget as HTMLElement).parentElement;
		box?.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus();
	}
	const listy = (g: PickGroup) =>
		g.options.length > 8 || g.options.some((o) => o.label.length > 14);
</script>

<Sheet {open} onclose={cancel} {title}>
	<div class="pk" data-testid={testid}>
		{#each groups as g (g.key)}
			{@const cur = draft[g.key] ?? g.value}
			<section class="grp">
				{#if groups.length > 1}<h3 class="gl" id="{uid}-{g.key}">{g.label}</h3>{/if}
				<div
					class="opts"
					class:list={listy(g)}
					role="radiogroup"
					aria-label={groups.length > 1 ? undefined : g.label}
					aria-labelledby={groups.length > 1 ? `${uid}-${g.key}` : undefined}
				>
					{#each g.options as o, i (o.id)}
						{@const on = cur === o.id}
						<button
							type="button"
							class="opt"
							role="radio"
							aria-checked={on}
							tabindex={on || (!g.options.some((x) => x.id === cur) && i === 0) ? 0 : -1}
							data-applied={g.value === o.id ? 'true' : undefined}
							onclick={() => choose(g, o.id)}
							onkeydown={(e) => onkey(e, g, i)}
						>
							<span class="ol">{o.label}</span>
							{#if listy(g)}<span class="ck" aria-hidden="true"
									>{#if on}<Check size={18} strokeWidth={2.2} />{/if}</span
								>{/if}
						</button>
					{/each}
				</div>
			</section>
		{/each}
	</div>
	{#snippet footer()}
		<PickFoot {summary} changed={changedKeys.length > 0} oncancel={cancel} onapply={apply} />
	{/snippet}
</Sheet>

<style>
	.pk {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding-bottom: 4px;
	}
	.grp + .grp {
		padding-top: 14px;
		border-top: 1px solid var(--color-line);
	}
	.gl {
		margin: 0 0 8px;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-muted);
		letter-spacing: 0.02em;
	}
	.opts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.opt {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		padding: 8px 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
		transition:
			background-color var(--mw-dur-1) var(--mw-ease-std),
			border-color var(--mw-dur-1) var(--mw-ease-std),
			color var(--mw-dur-1) var(--mw-ease-std);
	}
	.opt:hover {
		background: var(--color-surface-2);
	}
	.opt[aria-checked='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.opt[aria-checked='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.opt:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	/* 선택지가 많을 때: 한 줄 목록(오른쪽 체크) */
	.opts.list {
		flex-direction: column;
		flex-wrap: nowrap;
		gap: 2px;
	}
	.list .opt {
		width: 100%;
		min-height: 44px;
		border-radius: var(--radius-md, 12px);
		border-color: transparent;
		justify-content: space-between;
	}
	.list .opt[aria-checked='true'] {
		border-color: transparent;
	}
	.ol {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ck {
		flex: none;
		width: 18px;
		height: 18px;
		display: inline-grid;
		place-items: center;
	}
	@media (prefers-reduced-motion: reduce) {
		.opt {
			transition: none;
		}
	}
</style>
