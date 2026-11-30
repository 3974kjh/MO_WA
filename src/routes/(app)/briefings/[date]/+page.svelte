<script lang="ts">
	// 예전 주소 `/briefings/[date]` — 화면은 [slug] 경로와 같은 BriefingDetail(묶음 5).
	import type { PageData } from './$types';
	import BriefingDetail from '$lib/components/briefing/BriefingDetail.svelte';

	let { data }: { data: PageData } = $props();
</script>

<BriefingDetail {data} />
