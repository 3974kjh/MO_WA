<script lang="ts">
	/** lucide 아이콘 한 세트(선 1.8) — H §7 "아이콘 통일" */
	import Archive from '@lucide/svelte/icons/archive';
	import Building2 from '@lucide/svelte/icons/building-2';
	import ChartLine from '@lucide/svelte/icons/chart-line';
	import ChartPie from '@lucide/svelte/icons/chart-pie';
	import FileText from '@lucide/svelte/icons/file-text';
	import House from '@lucide/svelte/icons/house';
	import Notebook from '@lucide/svelte/icons/notebook';
	import Wallet from '@lucide/svelte/icons/wallet';
	import Settings from '@lucide/svelte/icons/settings';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Target from '@lucide/svelte/icons/target';
	import type { NavIcon } from './nav';

	let { icon, size = 20 }: { icon: NavIcon; size?: number } = $props();

	const MAP = {
		house: House,
		'file-text': FileText,
		'chart-pie': ChartPie,
		wallet: Wallet,
		notebook: Notebook,
		target: Target,
		'chart-line': ChartLine,
		building: Building2,
		shield: ShieldCheck,
		archive: Archive,
		settings: Settings
	} as const;
	let Cmp = $derived(MAP[icon]);
</script>

<Cmp {size} strokeWidth={1.8} class="shrink-0" aria-hidden="true" focusable="false" />
