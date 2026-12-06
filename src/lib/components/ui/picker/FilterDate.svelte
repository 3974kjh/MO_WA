<script lang="ts">
	/**
	 * PPMB-48 날짜 필터(예전 DateFilter·네이티브 date input 대체). 요약 버튼에 고른 날짜·기간을 글로 보이고,
	 * 누르면 커스텀 달력(DateSheet, 처음 누를 때 따로 받음)이 열린다. 취소·적용으로만 바뀐다.
	 */
	import type { Component } from 'svelte';
	import Calendar from '@lucide/svelte/icons/calendar';
	import PickTrigger from './PickTrigger.svelte';
	import { rangeLabel, rangeSpoken } from './calendar';

	let {
		from,
		to = '',
		range = true,
		max,
		label = '날짜',
		empty = '전체 기간',
		onapply,
		testid = 'date-filter'
	}: {
		from: string;
		to?: string;
		range?: boolean;
		/** 고를 수 있는 마지막 날(YYYY-MM-DD, 기본: 오늘 KST) */
		max?: string;
		label?: string;
		/** 고른 것이 없을 때 글 */
		empty?: string;
		onapply: (v: { from: string; to: string }) => void;
		testid?: string;
	} = $props();

	type SheetComp = Component<{
		open: boolean;
		title?: string;
		from: string;
		to: string;
		range?: boolean;
		max?: string;
		onclose: () => void;
		onapply: (v: { from: string; to: string }) => void;
	}>;
	let Sheet = $state<SheetComp | null>(null);
	let open = $state(false);
	let loading = $state(false);
	let p: Promise<void> | null = null;
	function warm() {
		p ??= import('./DateSheet.svelte').then(
			(m) => void (Sheet = m.default as unknown as SheetComp),
			() => void (p = null)
		);
		return p;
	}
	async function show() {
		if (!Sheet) {
			loading = true;
			await warm();
			loading = false;
			if (!Sheet) return;
		}
		open = true;
	}
	let text = $derived(from ? rangeLabel(from, to) : empty);
</script>

<PickTrigger
	{text}
	set={!!from}
	label="{label}: {from ? rangeSpoken(from, to) : empty}. 눌러서 바꾸기"
	expanded={open}
	busy={loading}
	onclick={show}
	onwarm={() => void warm()}
	{testid}
>
	{#snippet icon()}<Calendar size={16} strokeWidth={1.8} />{/snippet}
</PickTrigger>
{#if Sheet}
	<Sheet
		{open}
		title="{label} 선택"
		{from}
		{to}
		{range}
		{max}
		onclose={() => (open = false)}
		{onapply}
	/>
{/if}
