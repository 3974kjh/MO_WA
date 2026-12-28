<script lang="ts">
	/**
	 * FE-09 활동 기록 (G-13: 시안 없음 → 공통 컴포넌트 + design.md §5-6). 읽기 전용.
	 * 봇·툴·결과·WARN(규칙 ID) 필터는 URL 쿼리(서버 적용). 행을 누르면 상세(args_preview) 시트.
	 */
	import { tick } from 'svelte';
	import type { PageData } from './$types';
	import { resolve } from '$app/paths';
	import Banner from '$lib/components/ui/Banner.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import DataTable from '$lib/components/ui/DataTable.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import FilterSelect from '$lib/components/ui/picker/FilterSelect.svelte';
	import type { Col } from '$lib/components/ui/types';
	import { formatKstShort } from '$lib/format/datetime';
	import {
		AUDIT_RESULTS,
		auditFilterActive,
		argsPreview,
		auditResultLabel
	} from '$lib/settings/view';

	let { data }: { data: PageData } = $props();

	type Row = PageData['rows'][number];

	const base = resolve('/settings/audit');
	const settingsHref = resolve('/settings');

	const botName = $derived(new Map(data.bots.map((b) => [b.id, b.name])));
	const ruleEntries = $derived(
		Object.entries(data.ruleIdCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
	);
	const active = $derived(auditFilterActive(data.filter));

	function actor(r: Row): string {
		if (r.bot_client_id) return botName.get(r.bot_client_id) ?? '알 수 없는 봇';
		return r.actor_type === 'user' ? '나' : '시스템';
	}

	function ruleHref(ruleId: string): string {
		return `${base}?rule=${encodeURIComponent(ruleId)}`;
	}

	// PPMB-48: 봇·결과는 요약 버튼 + 선택 창. 적용하면 숨은 칸 값을 바꾸고 같은 GET 폼을 보낸다(다른 칸 값과 함께)
	let filterForm = $state<HTMLFormElement>();
	let picked = $state<{ bot?: string; result?: string }>({});
	const botValue = $derived(picked.bot ?? data.filter.bot);
	const resultValue = $derived(picked.result ?? data.filter.result);
	$effect(() => {
		void data.filter;
		picked = {};
	});
	async function applyField(k: 'bot' | 'result', v: string) {
		picked = { ...picked, [k]: v };
		await tick();
		filterForm?.requestSubmit();
	}

	let detail = $state<Row | null>(null);
	const preview = $derived(detail ? argsPreview(detail.args_preview) : null);
	let argsEl = $state<HTMLPreElement | undefined>();
	let argsOverflow = $state(false);
	let argsMore = $state(false);

	function measureArgs() {
		const el = argsEl;
		if (!el) {
			argsOverflow = false;
			argsMore = false;
			return;
		}
		const over = el.scrollHeight > el.clientHeight + 1;
		argsOverflow = over;
		argsMore = over && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
	}

	$effect(() => {
		const el = argsEl;
		void preview?.text;
		if (!el) {
			argsOverflow = false;
			argsMore = false;
			return;
		}
		measureArgs();
		el.addEventListener('scroll', measureArgs, { passive: true });
		const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureArgs) : null;
		ro?.observe(el);
		return () => {
			el.removeEventListener('scroll', measureArgs);
			ro?.disconnect();
		};
	});

	const columns: Col<Row>[] = [
		{ key: 'when', label: '시각', num: true, render: whenCell },
		{ key: 'actor', label: '봇', render: actorCell },
		{ key: 'tool', label: '툴', title: true, render: toolCell },
		{ key: 'result', label: '결과', render: resultCell },
		{ key: 'warn', label: '경고', render: warnCell },
		{ key: 'open', label: '상세', align: 'right', render: openCell }
	];
</script>

{#snippet whenCell(r: Row)}{formatKstShort(r.created_at)}{/snippet}
{#snippet actorCell(r: Row)}{actor(r)}{/snippet}
{#snippet toolCell(r: Row)}<span class="tool">{r.tool}</span>{/snippet}
{#snippet resultCell(r: Row)}{auditResultLabel(r.result)}{/snippet}
{#snippet warnCell(r: Row)}{r.rule_ids.length > 0 ? `${r.rule_ids.length}건` : '—'}{/snippet}
{#snippet openCell(r: Row)}
	<button
		type="button"
		class="link"
		data-action="audit-open"
		aria-label="{r.tool} 상세"
		onclick={() => (detail = r)}>상세</button
	>
{/snippet}

<svelte:head><title>활동 기록 · MO_WA</title></svelte:head>

<section class="audit" data-testid="audit-page">
	<header class="head">
		<p class="back"><a href={settingsHref}>← 설정</a></p>
		<h1 class="sr-only">활동 기록</h1>
		<p class="mw-sub">봇이 한 일을 최근순으로 보여 줘요. 읽기 전용이에요.</p>
	</header>

	{#if data.error}
		<Banner tone="err">{data.error}</Banner>
	{/if}

	<form
		method="GET"
		action={base}
		class="filters"
		data-testid="audit-filters"
		bind:this={filterForm}
	>
		<div class="fld">
			<span class="fl" aria-hidden="true">봇</span>
			<FilterSelect
				label="봇"
				name="bot"
				options={[
					{ id: '', label: '전체' },
					...data.bots.map((b) => ({ id: b.id, label: b.name }))
				]}
				value={botValue}
				onapply={(v) => applyField('bot', v)}
				testid="audit-bot"
			/>
		</div>
		<label>
			툴
			<input
				class="input"
				name="tool"
				value={data.filter.tool}
				placeholder="툴 이름 그대로"
				maxlength="80"
			/>
		</label>
		<div class="fld">
			<span class="fl" aria-hidden="true">결과</span>
			<FilterSelect
				label="결과"
				name="result"
				options={[
					{ id: '', label: '전체' },
					...AUDIT_RESULTS.map((r) => ({ id: r, label: auditResultLabel(r) }))
				]}
				value={resultValue}
				onapply={(v) => applyField('result', v)}
				testid="audit-result"
			/>
		</div>
		<label class="check">
			<input class="checkbox" type="checkbox" name="warn" value="1" checked={data.filter.warn} />
			경고 있는 것만
		</label>
		<input type="hidden" name="rule" value={data.filter.rule} />
		<div class="btns">
			<Button type="submit" variant="primary" label="적용" />
			{#if active}
				<a class="reset" href={base} data-testid="audit-reset">필터 초기화</a>
			{/if}
		</div>
	</form>

	<Card>
		<h2 class="mw-h2">경고 규칙별 건수</h2>
		{#if ruleEntries.length === 0}
			<p class="muted">경고가 남은 기록이 없어요.</p>
		{:else}
			<ul class="rules" data-testid="audit-rule-counts">
				{#each ruleEntries as [ruleId, count] (ruleId)}
					<li>
						<!-- eslint-disable svelte/no-navigation-without-resolve -- resolve('/settings/audit') + 쿼리 -->
						<a
							class="rule"
							aria-current={data.filter.rule === ruleId ? 'true' : undefined}
							href={ruleHref(ruleId)}
							><code>{ruleId}</code> <span class="num">{count.toLocaleString('ko-KR')}</span></a
						>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
					</li>
				{/each}
			</ul>
			{#if data.ruleIdCountsLimit}
				<p class="muted" data-testid="audit-rule-counts-cut">
					경고 기록이 많아 오래된 {data.ruleIdCountsLimit.toLocaleString('ko-KR')}건까지만 센
					값이에요.
				</p>
			{/if}
		{/if}
	</Card>

	{#if data.truncated}
		<Banner tone="info">최근 기록 일부만 보여 줘요. 필터로 좁혀 보세요.</Banner>
	{/if}

	{#if data.rows.length === 0 && !data.error}
		<Card>
			<EmptyState
				icon={active ? '🔍' : '🧾'}
				title={active ? '조건에 맞는 기록이 없어요' : '아직 활동 기록이 없어요'}
				desc={active ? '필터를 바꾸거나 초기화해 보세요.' : '봇이 일하면 여기에 쌓여요.'}
			/>
		</Card>
	{:else if data.rows.length > 0}
		<Card flush>
			<DataTable
				{columns}
				rows={data.rows}
				mobile="cards"
				caption="활동 기록"
				rowKey={(r) => String(r.id)}
			/>
		</Card>
	{/if}
</section>

<Sheet open={detail != null} onclose={() => (detail = null)} variant="center" title="활동 상세">
	{#if detail}
		<dl class="dl" data-testid="audit-detail" data-toc="요약">
			<dt>시각</dt>
			<dd>{formatKstShort(detail.created_at)}</dd>
			<dt>봇</dt>
			<dd>{actor(detail)}</dd>
			<dt>툴</dt>
			<dd>{detail.tool}</dd>
			<dt>결과</dt>
			<dd>{auditResultLabel(detail.result)}</dd>
			{#if detail.rule_ids.length > 0}
				<dt>경고 규칙</dt>
				<dd>{detail.rule_ids.join(', ')}</dd>
			{/if}
			{#if detail.duration_ms != null}
				<dt>걸린 시간</dt>
				<dd class="num">{detail.duration_ms}ms</dd>
			{/if}
		</dl>
		{#if preview?.text}
			<p class="lbl" id="audit-args-lbl" data-toc="보낸 내용">보낸 내용 미리보기</p>
			<div class="args-wrap" class:more={argsMore} data-testid="audit-args-wrap">
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<pre
					class="args"
					data-testid="audit-args"
					bind:this={argsEl}
					tabindex={argsOverflow ? 0 : undefined}
					role={argsOverflow ? 'region' : undefined}
					aria-labelledby={argsOverflow ? 'audit-args-lbl' : undefined}>{preview.text}</pre>
				{#if argsMore}
					<p class="args-cue" data-testid="audit-args-cue" aria-hidden="true">더 보기 · 스크롤</p>
				{/if}
			</div>
			{#if preview.truncated}
				<p class="cut" data-testid="audit-args-cut">내용이 길어 앞부분만 보여 줘요.</p>
			{/if}
		{/if}
	{/if}
	{#snippet footer()}
		<Button variant="secondary-pill" label="닫기" onclick={() => (detail = null)} />
	{/snippet}
</Sheet>

<style>
	.audit {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding-bottom: 40px;
	}
	.head h1 {
		margin: 0;
		font: var(--font-display);
		font-size: 28px;
		color: var(--color-ink);
	}
	.back {
		margin: 0 0 4px;
		font-size: var(--text-sm);
	}
	.mw-sub,
	.muted {
		margin: 6px 0 0;
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.filters {
		display: grid;
		gap: 10px;
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
		align-items: end;
	}
	label {
		display: grid;
		gap: 4px;
		font-size: 13px;
		font-weight: 600;
		color: var(--color-ink);
	}
	.fld {
		display: grid;
		gap: 4px;
		justify-items: start;
		min-width: 0;
	}
	.fl {
		font-size: 13px;
		font-weight: 600;
		color: var(--color-ink);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
	}
	/* 입력·선택 상자는 Skeleton input·select + skeleton-overrides.css (DS §7-0) */
	.btns {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.reset,
	.link {
		font-size: var(--text-sm);
		color: var(--color-ink);
		text-decoration: underline;
		background: none;
		border: 0;
		cursor: pointer;
		padding: 4px;
	}
	/* 터치 영역 ≥ 40px (디자이너 16:27): 글자 높이가 아니라 줄 전체를 눌러지게 */
	.reset {
		display: inline-flex;
		align-items: center;
		min-height: var(--size-touch);
		padding-inline: 8px;
	}
	.mw-h2 {
		margin: 0 0 8px;
		font-size: 16px;
		color: var(--color-ink);
	}
	.rules {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.rule {
		display: inline-flex;
		gap: 6px;
		padding: 4px 10px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-full);
		font-size: 13px;
		color: var(--color-ink);
		text-decoration: none;
	}
	.rule[aria-current='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.rule[aria-current='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.tool {
		font-family: var(--font-mono, monospace);
		font-size: 13px;
	}
	.dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 6px 14px;
		margin: 0 0 12px;
		font-size: var(--text-sm);
	}
	.dl dt {
		color: var(--color-muted);
	}
	.dl dd {
		margin: 0;
		color: var(--color-ink);
		word-break: break-all;
	}
	.lbl {
		margin: 0 0 4px;
		font-size: 12px;
		color: var(--color-muted);
	}
	.args-wrap {
		position: relative;
	}
	.args {
		margin: 0;
		padding: 10px;
		max-height: 240px;
		overflow: auto;
		white-space: pre-wrap;
		word-break: break-all;
		font-size: 12px;
		background: var(--color-canvas-parchment);
		border-radius: var(--radius-sm);
	}
	/* 시트 본문 스크롤 영역과 같은 포커스 링(tokens --color-focus, 상자 안쪽) */
	.args:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	/* 아래로 더 있을 때만 단서: 시트 more-down과 같은 그라데이션, 배경은 미리보기 면 */
	.args-wrap.more::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 32px;
		pointer-events: none;
		border-radius: 0 0 var(--radius-sm) var(--radius-sm);
		background: linear-gradient(
			to top,
			var(--color-canvas-parchment) 0%,
			var(--color-canvas-parchment) 8px,
			transparent 100%
		);
	}
	.args-cue {
		position: absolute;
		right: 10px;
		bottom: 6px;
		z-index: 1;
		margin: 0;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		font-size: 13px;
		color: var(--color-muted);
		background: var(--color-canvas-parchment);
		pointer-events: none;
	}
	.cut {
		margin: 4px 0 0;
		font-size: 12px;
		color: var(--color-muted);
	}
</style>
