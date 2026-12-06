<script lang="ts">
	/**
	 * PPMB-48 필터 셀렉트(네이티브 select 대체). 평소에는 고른 값만 보이는 요약 버튼,
	 * 누르면 선택 창(PickerSheet, 처음 누를 때 따로 받음)이 열리고 취소·적용으로만 바뀐다.
	 * name을 주면 GET 폼용 숨은 입력을 함께 둔다(하이드레이션 전 폼 전송·다른 칸과 같이 전송).
	 */
	import type { Component } from 'svelte';
	import PickTrigger from './PickTrigger.svelte';
	import type { PickOption, PickResult } from './types';

	let {
		label,
		options,
		value,
		onapply,
		title,
		name,
		testid
	}: {
		/** 칸 이름(예: '종목') */
		label: string;
		options: PickOption[];
		value: string;
		onapply: (id: string) => void;
		/** 창 제목(기본 '{label} 선택') */
		title?: string;
		name?: string;
		testid?: string;
	} = $props();

	type SheetComp = Component<{
		open: boolean;
		title: string;
		groups: { key: string; label: string; options: PickOption[]; value: string }[];
		onclose: () => void;
		onapply: (changed: PickResult, all: PickResult) => void;
		testid?: string;
	}>;
	let Sheet = $state<SheetComp | null>(null);
	let open = $state(false);
	let loading = $state(false);
	let p: Promise<void> | null = null;
	function warm() {
		p ??= import('./PickerSheet.svelte').then(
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
	let current = $derived(options.find((o) => o.id === value) ?? options[0]);
	let isDefault = $derived(!current || current.id === options[0]?.id);
</script>

<PickTrigger
	text={current?.label ?? ''}
	set={!isDefault}
	label="{label}: {current?.label ?? ''}. 눌러서 바꾸기"
	expanded={open}
	busy={loading}
	onclick={show}
	onwarm={() => void warm()}
	{testid}
/>
{#if name}<input type="hidden" {name} {value} disabled={!value} />{/if}
{#if Sheet}
	<Sheet
		{open}
		title={title ?? `${label} 선택`}
		groups={[{ key: 'v', label, options, value }]}
		onclose={() => (open = false)}
		onapply={(c) => {
			if (c.v !== undefined) onapply(c.v);
		}}
		testid={testid ? `${testid}-sheet` : undefined}
	/>
{/if}
