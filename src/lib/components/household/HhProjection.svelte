<script lang="ts">
	/**
	 * t502 미래 예상 자산(지연 청크). 가정값을 바꾸면 바로 다시 계산(브라우저에서만 계산 — 서버 CPU 안 씀).
	 * 그래프·표는 모두 '예상'이다: 시작 = 지금까지 입력한 마지막 잔액 + 주식 평가금액, 이후는 등록한 예정 금액과 가정값.
	 * [가정값 저장]을 눌러야 저장된다(?/saveSettings). 증감은 상승 빨강·하락 파랑.
	 */
	import { deserialize } from '$app/forms';
	import { toast } from '$lib/components/ui/toast.svelte';
	import HhLine, { type ReadRow } from './HhLine.svelte';
	import { project, yearsLabel, type LatestBalance } from '$lib/household/calc';
	import {
		HH_DEFAULT_SETTINGS,
		SETTING_FIELDS,
		monthLabel,
		wonShort,
		wonText,
		type HhAccount,
		type HhFlow,
		type HhSettings,
		type Month
	} from '$lib/household/model';

	let {
		accounts,
		flows,
		latest,
		stockKrw,
		settings,
		saved,
		month,
		action,
		onsaved
	}: {
		accounts: readonly HhAccount[];
		flows: readonly HhFlow[];
		latest: Map<string, LatestBalance>;
		stockKrw: number | null;
		settings: HhSettings;
		saved: boolean;
		month: Month;
		action: string;
		onsaved: () => Promise<void> | void;
	} = $props();

	// svelte-ignore state_referenced_locally
	let s = $state<HhSettings>({ ...settings });
	let more = $state(false);
	let busy = $state(false);
	let changed = $derived(
		(Object.keys(s) as Array<keyof HhSettings>).some((k) => s[k] !== settings[k])
	);
	const MAIN = new Set([
		'income_growth_pct',
		'inflation_pct',
		'invest_return_pct',
		'surplus_save_pct',
		'projection_years'
	]);
	let fields = $derived(SETTING_FIELDS.filter(([k]) => more || MAIN.has(k)));

	let safe = $derived.by((): HhSettings => {
		const out = { ...s };
		for (const [k, , lo, hi] of SETTING_FIELDS) {
			const raw = out[k] as unknown;
			const v = raw === null || raw === '' ? NaN : Number(raw);
			out[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : HH_DEFAULT_SETTINGS[k];
		}
		out.projection_years = Math.round(out.projection_years);
		return out;
	});
	let pts = $derived(project({ accounts, flows, latest, stockKrw, settings: safe, start: month }));
	let first = $derived(pts[0]);
	let last = $derived(pts[pts.length - 1]);
	let gain = $derived(last.net - first.net);
	let labels = $derived(pts.map((p) => (p.year === 0 ? '지금' : `${p.year}년`)));
	let series = $derived([
		{
			name: '순자산 (예상)',
			values: pts.map((p) => p.net),
			tone: 'accent' as const,
			dashed: true,
			area: true
		},
		{
			name: '총자산 (예상)',
			values: pts.map((p) => p.assets),
			tone: 'gray' as const,
			dashed: true
		},
		{
			name: '순자산 · 지금 돈 가치',
			values: pts.map((p) => p.realNet),
			tone: 'soft' as const,
			dashed: true
		}
	]);
	const won = (v: number) => `${wonText(v)}원`;
	const dir = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat') as ReadRow['dir'];
	function rows(i: number): ReadRow[] {
		const p = pts[i];
		const d = p.net - first.net;
		return [
			{ label: '순자산', value: won(p.net), strong: true },
			{ label: '총자산', value: won(p.assets) },
			{ label: '부채', value: won(p.liabilities) },
			{ label: '지금 돈 가치', value: won(p.realNet) },
			...(i > 0
				? [
						{
							label: '지금 대비',
							value: `${d > 0 ? '▲ +' : d < 0 ? '▼ \u2212' : ''}${wonText(Math.abs(d))}원`,
							dir: dir(d)
						},
						{ label: '그 해 수입', value: won(p.income) }
					]
				: [])
		];
	}
	let marks = $derived(
		[1, 3, 5, 10, 20, 30, safe.projection_years]
			.filter((y, i, a) => y <= safe.projection_years && a.indexOf(y) === i)
			.sort((a, b) => a - b)
			.map((y) => pts[y])
			.filter(Boolean)
	);

	async function saveSettings() {
		if (busy) return;
		busy = true;
		const b = new FormData();
		for (const [k] of SETTING_FIELDS) b.set(k, String(safe[k]));
		b.set('include_stocks', safe.include_stocks ? '1' : '0');
		try {
			const res = await fetch(`${action}?/saveSettings`, {
				method: 'POST',
				body: b,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const r = deserialize(await res.text());
			if (r.type === 'success') {
				await onsaved();
				toast.show('가정값을 저장했어요.', { tone: 'ok' });
			} else {
				const d = (r.type === 'failure' ? r.data : null) as { message?: string } | null;
				toast.show(d?.message ?? '저장하지 못했어요.', { tone: 'err' });
			}
		} catch {
			toast.show('저장하지 못했어요.', { tone: 'err' });
		} finally {
			busy = false;
		}
	}
</script>

<div class="pj" data-testid="hh-projection">
	<div class="head">
		<div class="metric">
			<span class="lbl">{safe.projection_years}년 뒤 예상 순자산 <em class="tag">예상</em></span>
			<b class="big num" title={won(last.net)}>{wonShort(last.net)}<small>원</small></b>
			<span class="chg"
				><b class="num" class:mw-up={gain > 0} class:mw-down={gain < 0}
					>{gain > 0 ? '▲ +' : gain < 0 ? '▼ \u2212' : ''}{wonShort(Math.abs(gain))}원</b
				>
				<span class="since"
					>지금({wonShort(first.net)}원) 대비 · 지금 돈 가치로 {wonShort(last.realNet)}원</span
				></span
			>
		</div>
	</div>

	<HhLine
		{labels}
		{series}
		{rows}
		title={(i) => `${yearsLabel(pts[i].year)} · ${monthLabel(pts[i].month)}`}
		badge={(i) => (i > 0 ? '예상' : null)}
		ariaLabel="미래 예상 자산 (가정 기반)"
		height={240}
	/>

	<div class="marks" role="list" aria-label="해마다 예상 순자산">
		{#each marks as p (p.year)}
			{@const d = p.net - first.net}
			<div class="mk" role="listitem">
				<span class="y">{p.year}년 뒤</span>
				<b class="num">{wonShort(p.net)}</b>
				<span class="num d" class:mw-up={d > 0} class:mw-down={d < 0}
					>{d > 0 ? '▲' : d < 0 ? '▼' : ''} {wonShort(Math.abs(d))}</span
				>
			</div>
		{/each}
	</div>

	<section class="inputs" aria-labelledby="pj-in">
		<div class="in-top">
			<h3 id="pj-in">
				가정값 <span class="sub">{saved ? '저장한 값' : '기본 가정(직접 바꿔 보세요)'}</span>
			</h3>
			<button type="button" class="link" onclick={() => (more = !more)} aria-expanded={more}
				>{more ? '간단히' : '종류별 이율까지'}</button
			>
		</div>
		<div class="fields">
			{#each fields as [k, label, lo, hi] (k)}
				<label class="fld"
					><span>{label}</span>
					<span class="iw"
						><input
							class="num input"
							type="number"
							inputmode="decimal"
							step={k === 'projection_years' ? 1 : 0.1}
							min={lo}
							max={hi}
							bind:value={s[k]}
						/><i>{k === 'projection_years' ? '년' : '%'}</i></span
					></label
				>
			{/each}
			<label class="fld chk"
				><input class="checkbox" type="checkbox" bind:checked={s.include_stocks} /><span
					>주식 평가금액 포함</span
				></label
			>
		</div>
		<p class="note">
			예상은 <b>가정</b>이에요. 수입은 해마다 소득 인상률만큼, 지출은 물가 상승률만큼 늘고(항목에서
			끈 것은 그대로), 계좌는 계좌 이율(없으면 종류별 가정값)로 불어나요. 남는 돈 × 모으는 비율이
			쌓여요.
		</p>
		<div class="act">
			<button
				type="button"
				class="btn preset-outlined-surface-500"
				disabled={!changed || busy}
				onclick={() => (s = { ...settings })}>되돌리기</button
			>
			<button
				type="button"
				class="btn preset-outlined-surface-500"
				onclick={() => (s = { ...HH_DEFAULT_SETTINGS })}>기본값</button
			>
			<button
				type="button"
				class="btn-primary-m btn preset-filled-brand"
				disabled={!changed || busy}
				onclick={saveSettings}>{busy ? '저장 중…' : '가정값 저장'}</button
			>
		</div>
	</section>
</div>

<style>
	.pj {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.metric {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.lbl {
		font-size: var(--text-sm);
		color: var(--color-muted);
		font-weight: 600;
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.tag {
		font-style: normal;
		font-size: 11px;
		font-weight: 700;
		color: var(--color-accent);
		margin-left: 2px;
	}
	.big {
		font-size: 30px;
		font-weight: 800;
		letter-spacing: -0.02em;
		color: var(--color-text);
		line-height: 1.15;
	}
	.big small {
		font-size: 15px;
		color: var(--color-muted);
		font-weight: 600;
		margin-left: 2px;
	}
	.chg {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 8px;
		font-size: var(--text-sm);
	}
	.since {
		color: var(--color-muted);
	}
	.marks {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
		gap: 8px;
	}
	.mk {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 10px 12px;
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
	}
	.mk .y {
		font-size: 12px;
		color: var(--color-muted);
	}
	.mk b {
		font-size: 16px;
		color: var(--color-text);
	}
	.mk .d {
		font-size: 12px;
		font-weight: 600;
	}
	.inputs {
		border-top: 1px solid var(--color-line);
		padding-top: 14px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.in-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
	}
	h3 {
		margin: 0;
		font-size: var(--text-base, 15px);
		font-weight: 700;
		color: var(--color-text);
	}
	h3 .sub {
		font-size: 12px;
		font-weight: 400;
		color: var(--color-subtle);
		margin-left: 6px;
	}
	.link {
		border: 0;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		font-size: var(--text-sm);
		cursor: pointer;
		min-height: 36px;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 10px 14px;
	}
	.fld {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.fld.chk {
		flex-direction: row;
		align-items: center;
		gap: 8px;
		color: var(--color-text);
		align-self: end;
		min-height: 44px;
	}
	.iw {
		position: relative;
		display: flex;
	}
	.iw input {
		width: 100%;
		padding-right: 32px;
		text-align: right;
	}
	.iw i {
		position: absolute;
		right: 12px;
		top: 50%;
		transform: translateY(-50%);
		font-style: normal;
		color: var(--color-subtle);
		pointer-events: none;
	}
	.note {
		margin: 0;
		font-size: 12px;
		color: var(--color-subtle);
		line-height: 1.6;
	}
	.note b {
		color: var(--color-text);
	}
	.act {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
		flex-wrap: wrap;
	}
	@media (max-width: 639px) {
		.fields {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
		.big {
			font-size: 26px;
		}
	}
</style>
