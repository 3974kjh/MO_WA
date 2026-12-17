<script lang="ts">
	/**
	 * 매수 기준 패널(R2, 지연 청크). 모바일은 아래에서 올라오는 시트, 넓은 화면은 가운데 모달(Sheet 공통).
	 * - 최대 가격(억, 0.1억 단위 → 만원 정수) · 최소 세대수 · 최소 거래 건수(180일) · 지역(시도 칩) · 평형 켜고 끄기.
	 * - 범위 밖 값은 저장하지 못하게 막고 이유를 그 칸 아래에 보인다(조용히 고치지 않음). 서버가 같은 규칙으로 다시 검사한다.
	 * - 저장 = form action ?/saveCriteria. 읽은 저장 시각(expected)을 함께 보내, 그 사이 봇이 바꿨으면 409 로 알려 준다.
	 * - 시군구 지정·제외는 채팅(봇)으로 바꾼다 — 화면에는 지정된 값만 보여 주고 저장해도 그대로 둔다(D7: 시도 칩 먼저).
	 *   시도 칩을 껐다 다시 켜면 그 시도의 시군구 지정을 되살린다(조용히 지우지 않음).
	 * - 초안과 expected 는 같은 서버 값(base)에서 나온다. 서버 값이 바뀌면(409 뒤 새로 불러옴 등) 초안을 그 값으로 다시 채운다 —
	 *   예전 초안으로 다시 저장해 봇이 바꾼 값을 덮어쓰지 않게(R2 리뷰 M-1).
	 */
	import { tick, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import FilterChip from '$lib/components/ui/FilterChip.svelte';
	import { toast } from '$lib/components/ui/toast.svelte';
	import { formatKstShort } from '$lib/format/datetime';
	import {
		DEFAULT_CRITERIA,
		SIDO_LIST,
		cloneCriteria,
		eokToMan,
		sameCriteria,
		validateCriteria,
		type Criteria,
		type CriteriaRegion
	} from '$lib/realestate/criteria';

	let {
		value,
		updatedAt,
		updatedBy,
		unavailable = false,
		onclose
	}: {
		value: Criteria;
		updatedAt: string | null;
		updatedBy: string | null;
		/** 저장된 값을 읽지 못했을 때 — 저장하지 못하게 한다 */
		unavailable?: boolean;
		onclose: () => void;
	} = $props();

	const FORM_ID = 'criteria-form';
	// 열 때의 값으로 초안을 만든다(이후 부모 값이 바뀌어도 쓰던 초안은 그대로 — 저장하면 서버가 충돌을 알려 준다)
	// svelte-ignore state_referenced_locally
	let draft = $state<Criteria>(cloneCriteria(value));
	const eokText = (man: number) => String(man / 10000);
	// svelte-ignore state_referenced_locally
	let eok = $state(eokText(value.max_price_man));
	// svelte-ignore state_referenced_locally
	let hh = $state(String(value.min_households));
	// svelte-ignore state_referenced_locally
	let trades = $state(String(value.min_trades_180d));
	let busy = $state(false);
	let serverMsg = $state<string | null>(null);
	let conflict = $state(false);
	let confirmReset = $state(false);
	/** 초안이 나온 서버 저장 시각 — 저장할 때 expected 로 보낸다 */
	// svelte-ignore state_referenced_locally
	let baseAt = $state<string | null>(updatedAt);
	/** 끈 시도 칩의 원래 자리·시군구 지정(다시 켜면 되살린다). 화면 상태가 아니라 보관용 */
	let stash: Record<string, { i: number; r: CriteriaRegion }> = {};

	function loadFrom(v: Criteria, at: string | null) {
		draft = cloneCriteria(v);
		eok = eokText(v.max_price_man);
		hh = String(v.min_households);
		trades = String(v.min_trades_180d);
		baseAt = at;
		stash = {};
		confirmReset = false;
	}
	// 서버 값이 새로 오면(저장 시각이 다르면) 초안을 그 값으로 다시 채운다
	$effect(() => {
		const at = updatedAt;
		const v = value;
		untrack(() => {
			if (at !== baseAt) loadFrom(v, at);
		});
	});

	/** 숫자 칸은 글자 그대로 검사한다: 가격은 소수 1자리(0.1억)까지, 세대·거래는 정수만. 16진수·지수 표기·반올림 없음 */
	const PRICE_RE = /^\d+(\.\d)?$/;
	const INT_RE = /^\d+$/;
	const strict = (s: string, re: RegExp): number => (re.test(s.trim()) ? Number(s.trim()) : NaN);
	/** 입력칸(글자) + 칩 상태 → 검사할 기준. 숫자가 아니면 NaN 으로 두어 검사가 사유를 낸다 */
	let candidate = $derived({
		...draft,
		max_price_man: eokToMan(strict(eok, PRICE_RE)) ?? NaN,
		min_households: strict(hh, INT_RE),
		min_trades_180d: strict(trades, INT_RE)
	});
	let check = $derived(validateCriteria(candidate));
	let priceFmt = $derived(
		eok.trim() !== '' && !PRICE_RE.test(eok.trim())
			? [{ field: 'max_price_man', message: '0.1억 단위 숫자로 적어 주세요(예: 6.5)' }]
			: []
	);
	let issues = $derived([...priceFmt, ...(check.ok ? [] : check.issues)]);
	const msgFor = (...fields: string[]) =>
		issues.find((i) => fields.some((f) => i.field === f || i.field.startsWith(f + '.')))?.message ??
		null;
	let dirty = $derived(check.ok ? !sameCriteria(check.value, value) : true);
	let canSave = $derived(check.ok && dirty && !busy && !unavailable);

	function toggleSido(name: string) {
		const i = draft.regions.findIndex((r) => r.sido === name);
		if (i >= 0) {
			const r = draft.regions[i];
			stash[name] = { i, r: { sido: name, sigungu: [...r.sigungu] } };
			draft.regions.splice(i, 1);
			return;
		}
		const s = stash[name];
		delete stash[name];
		draft.regions.splice(s ? Math.min(s.i, draft.regions.length) : draft.regions.length, 0, {
			sido: name,
			sigungu: s ? [...s.r.sigungu] : []
		});
	}
	const sidoOn = (name: string) => draft.regions.some((r) => r.sido === name);
	function toggleArea(key: string) {
		const a = draft.areas.find((x) => x.key === key);
		if (a) a.enabled = !a.enabled;
	}
	let resetBox = $state<HTMLElement>();
	/** 되돌리기 확인 UI 를 열고 닫을 때 키보드 포커스가 body 로 빠지지 않게 옮긴다 */
	async function setConfirm(on: boolean) {
		confirmReset = on;
		await tick();
		const b = resetBox?.querySelector<HTMLButtonElement>('button:not(:disabled)');
		(b ?? resetBox)?.focus();
	}
	function resetToDefault() {
		draft = cloneCriteria(DEFAULT_CRITERIA);
		eok = eokText(draft.max_price_man);
		hh = String(draft.min_households);
		trades = String(draft.min_trades_180d);
		stash = {};
		void setConfirm(false);
	}
	const who = (by: string | null) =>
		by === null ? '' : by === 'web' ? '화면' : by.startsWith('bot:') ? '봇 ' + by.slice(4) : by;
	const pinned = $derived(draft.regions.filter((r) => r.sigungu.length > 0));

	const submit: SubmitFunction = () => {
		busy = true;
		serverMsg = null;
		conflict = false;
		return async ({ result, update }) => {
			busy = false;
			if (result.type === 'success') {
				toast.show('매수 기준을 저장했어요', { tone: 'ok' });
				await invalidateAll();
				onclose();
				return;
			}
			if (result.type === 'failure') {
				const d = result.data as { message?: string; code?: string } | undefined;
				serverMsg = d?.message ?? '저장하지 못했어요.';
				conflict = d?.code === 'CONFLICT';
				if (conflict) await invalidateAll();
				return;
			}
			await update({ reset: false });
		};
	};
</script>

<Sheet open {onclose} title="매수 기준" variant="bottom">
	<form
		id={FORM_ID}
		class="cf"
		method="POST"
		action="?/saveCriteria"
		use:enhance={submit}
		data-testid="criteria-form"
	>
		<input
			type="hidden"
			name="criteria"
			value={JSON.stringify(check.ok ? check.value : candidate)}
		/>
		<input type="hidden" name="expected" value={baseAt ?? ''} />

		{#if unavailable}
			<p class="msg err" role="alert">저장된 기준을 불러오지 못해 지금은 바꿀 수 없어요.</p>
		{/if}

		<div class="grid">
			<label class="f">
				<span class="lt">최대 가격 (억 원)</span>
				<input
					class="input"
					inputmode="decimal"
					autocomplete="off"
					bind:value={eok}
					aria-invalid={msgFor('max_price_man') ? 'true' : undefined}
					aria-describedby="crit-price-help"
					data-testid="crit-price"
				/>
				<small id="crit-price-help" class:err={msgFor('max_price_man')}
					>{msgFor('max_price_man') ?? '0.1억 단위 · 0.1억~100억'}</small
				>
			</label>
			<label class="f">
				<span class="lt">최소 세대수</span>
				<input
					class="input"
					inputmode="numeric"
					autocomplete="off"
					bind:value={hh}
					aria-invalid={msgFor('min_households') ? 'true' : undefined}
					aria-describedby="crit-hh-help"
					data-testid="crit-hh"
				/>
				<small id="crit-hh-help" class:err={msgFor('min_households')}
					>{msgFor('min_households') ?? '1~20,000세대'}</small
				>
			</label>
			<label class="f">
				<span class="lt">최소 거래 건수 (최근 180일)</span>
				<input
					class="input"
					inputmode="numeric"
					autocomplete="off"
					bind:value={trades}
					aria-invalid={msgFor('min_trades_180d') ? 'true' : undefined}
					aria-describedby="crit-tr-help"
					data-testid="crit-trades"
				/>
				<small id="crit-tr-help" class:err={msgFor('min_trades_180d')}
					>{msgFor('min_trades_180d') ?? '0~50건'}</small
				>
			</label>
		</div>

		<fieldset class="fs">
			<legend class="lt">지역 (시도)</legend>
			<div class="chips" data-testid="crit-regions">
				{#each SIDO_LIST as s (s.name)}
					<FilterChip pressed={sidoOn(s.name)} onclick={() => toggleSido(s.name)} title={s.name}
						>{s.short}</FilterChip
					>
				{/each}
			</div>
			<small class:err={msgFor('regions')}
				>{msgFor('regions') ??
					'고른 시도는 전체를 봐요. 시군구를 좁히거나 빼는 건 채팅으로 요청해 주세요.'}</small
			>
			{#if pinned.length || draft.exclude_sigungu.length}
				<p class="pin" data-testid="crit-pinned">
					{#each pinned as r (r.sido)}<span
							>{r.sido.replace(/(특별|광역)?시$|도$/, '')}: {r.sigungu.join('·')}</span
						>{/each}
					{#if draft.exclude_sigungu.length}<span>제외: {draft.exclude_sigungu.join('·')}</span
						>{/if}
				</p>
			{/if}
		</fieldset>

		<fieldset class="fs">
			<legend class="lt">평형</legend>
			<div class="chips" data-testid="crit-areas">
				{#each draft.areas as a (a.key)}
					<FilterChip pressed={a.enabled} onclick={() => toggleArea(a.key)}>{a.label}</FilterChip>
				{/each}
			</div>
			<small class:err={msgFor('areas')}>{msgFor('areas') ?? '하나 이상 켜 두세요.'}</small>
		</fieldset>

		<div class="reset" tabindex="-1" bind:this={resetBox}>
			{#if confirmReset}
				<span class="ask" role="alert"
					>기본값(7억·500세대·서울/경기/인천)으로 되돌릴까요?{pinned.length ||
					draft.exclude_sigungu.length
						? ' 시군구 지정·제외도 함께 지워져요.'
						: ''}</span
				>
				<button type="button" class="lnk" onclick={resetToDefault}>되돌리기</button>
				<button type="button" class="lnk mute" onclick={() => void setConfirm(false)}>취소</button>
			{:else}
				<button
					type="button"
					class="lnk"
					disabled={check.ok && sameCriteria(DEFAULT_CRITERIA, check.value)}
					onclick={() => void setConfirm(true)}>기본값으로 되돌리기</button
				>
			{/if}
		</div>

		{#if serverMsg}
			<p class="msg err" role="alert" data-testid="crit-server-msg">
				{serverMsg}{#if conflict}<br /><span class="mute"
						>화면 값을 새로 불러왔어요. 확인하고 다시 저장해 주세요.</span
					>{/if}
			</p>
		{/if}

		<p class="note" data-testid="crit-note">
			다음 루틴(평일 08시)부터 적용돼요.
			{#if updatedAt}<span class="mute"
					>마지막 저장 {formatKstShort(updatedAt)}{who(updatedBy)
						? ' · ' + who(updatedBy)
						: ''}</span
				>{:else}<span class="mute">아직 저장한 적이 없어요(기본값 사용 중).</span>{/if}
		</p>
	</form>
	{#snippet footer()}
		<button type="button" class="btn preset-outlined-surface-500" onclick={onclose}>닫기</button>
		<button
			type="submit"
			form={FORM_ID}
			class="btn-primary-m btn preset-filled-brand"
			disabled={!canSave}
			data-testid="crit-save">{busy ? '저장 중…' : '저장'}</button
		>
	{/snippet}
</Sheet>

<style>
	.cf {
		display: grid;
		gap: 16px;
	}
	.grid {
		display: grid;
		gap: 12px;
		grid-template-columns: 1fr;
	}
	@media (min-width: 640px) {
		.grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.f {
		display: grid;
		gap: 4px;
	}
	.lt {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	small {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	small.err,
	.msg.err {
		color: var(--color-warn);
	}
	.fs {
		margin: 0;
		padding: 0;
		border: 0;
		display: grid;
		gap: 8px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.pin {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 2px 12px;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.reset {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		min-height: 44px;
	}
	.reset:focus {
		outline: none;
	}
	.ask {
		font-size: var(--text-sm);
	}
	.lnk {
		min-height: 44px;
		padding: 0 4px;
		border: 0;
		background: transparent;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}
	.lnk:disabled {
		color: var(--color-subtle);
		text-decoration: none;
		cursor: default;
	}
	.lnk.mute,
	.mute {
		color: var(--color-muted);
		font-weight: 500;
	}
	.msg {
		margin: 0;
		font-size: var(--text-sm);
	}
	.note {
		margin: 0;
		display: grid;
		gap: 2px;
		font-size: var(--text-sm);
		color: var(--color-text);
	}
	.note .mute {
		font-size: var(--text-xs);
	}
</style>
