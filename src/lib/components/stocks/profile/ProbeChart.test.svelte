<script lang="ts">
	// 테스트용: ProfileChartBlock이 넘기는 props를 속성으로 드러낸다.
	let {
		rows,
		bench = undefined,
		name = ''
	}: {
		rows: readonly unknown[];
		bench?: { key: string } | null;
		name?: string;
	} = $props();
</script>

<div
	data-testid="probe"
	data-rows={rows.length}
	data-name={name}
	data-bench={bench?.key ?? 'none'}
></div>
