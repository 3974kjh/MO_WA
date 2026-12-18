<script lang="ts">
	/**
	 * FE-09 설정: 화면 모드(3단) · 봇 키 · 활동 기록 진입. 키·활동 기록은 시안 없음(G-13) →
	 * 공통 컴포넌트 + design.md §5-2·§5-6.
	 * - 키 원문은 발급 성공 응답(form.apiKey)에서만 1회 표시. load·URL·저장소에는 두지 않는다.
	 * - 키 사용 중지는 확인 시트(Sheet)를 거친다. importer는 만료일 필수. 제안 권한은 finance-manager만.
	 */
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { DEV_DOCS_URL } from '$lib/components/layout/nav';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { ActionData, PageData } from './$types';
	import Banner from '$lib/components/ui/Banner.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Card from '$lib/components/ui/Card.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { toast } from '$lib/components/ui/toast.svelte';
	import { formatKstShort } from '$lib/format/datetime';
	import { isWidgetKey } from '$lib/widget/scope';
	import {
		copyText,
		kwgtFormula,
		removeWidgetUrl,
		saveWidgetUrl,
		syncWidgetUrls,
		widgetUrlWith
	} from '$lib/widget/copy';
	import { THEME_LABEL, type ThemeMode } from '$lib/theme/theme';
	import { themeState } from '$lib/theme/themeState.svelte';
	import {
		applyKstOffset,
		expiryRequired,
		FINANCE_MANAGER_PROFILE,
		needsExpiryClearConfirm,
		OPT_IN_SCOPE_LABEL,
		optInScopes,
		profileLabel,
		PROPOSE_SCOPES,
		selectableScopes,
		settingsErrorMessage
	} from '$lib/settings/view';

	let { data, form }: { data: PageData; form?: ActionData } = $props();

	const auditHref = resolve('/settings/audit');

	$effect(() => {
		themeState.sync();
	});
	const themeOptions: { value: ThemeMode; label: string }[] = (
		['system', 'light', 'dark'] as ThemeMode[]
	).map((m) => ({ value: m, label: THEME_LABEL[m] }));

	// ——— 결과 메시지 (원문 키는 form.apiKey에만) ———
	const issued = $derived(
		form && 'ok' in form && form.ok === true && 'apiKey' in form && 'botClient' in form
			? form
			: null
	);
	const widgetIssued = $derived(
		form && 'ok' in form && form.ok === true && 'widgetUrl' in form && 'botClient' in form
			? form
			: null
	);
	const actionOk = $derived(
		form && 'ok' in form && form.ok === true && !('apiKey' in form) && !('widgetUrl' in form)
	);
	const failMessage = $derived(
		form && 'ok' in form && form.ok === false
			? settingsErrorMessage('message' in form ? form.message : undefined)
			: null
	);

	let keyHidden = $state(false);
	$effect(() => {
		// 새 발급 응답이 오면 다시 보이게
		if (issued) keyHidden = false;
	});

	async function copyKey() {
		const key = issued?.apiKey;
		if (!key) return;
		if (await copyText(key)) toast.show('키를 복사했어요', { tone: 'ok' });
		else toast.show('복사하지 못했어요. 직접 선택해 복사해 주세요.', { tone: 'err' });
	}

	// ——— KWGT 위젯 주소(t516u): 전체 주소는 발급 응답(form.widgetUrl)에서만 1회 표시 ———
	// t521u: 주소·수식 한 번에 복사. 금액 숨김(&amt=0)은 화면에서만 붙인다. 복사됨 표시 1.5초.
	let widgetHidden = $state(false);
	let hideAmt = $state(false);
	// 'url' | 'formula' | 목록 행의 bot id
	let copied = $state<string | null>(null);
	let copyMsg = $state('');
	let copyTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (widgetIssued) {
			widgetHidden = false;
			hideAmt = false;
			copied = null;
		}
	});
	const widgetUrl = $derived(
		widgetIssued?.widgetUrl ? widgetUrlWith(widgetIssued.widgetUrl, hideAmt) : ''
	);
	function copyWidget(kind: 'url' | 'formula') {
		if (!widgetUrl) return;
		return copyFlag(
			kind,
			kind === 'url' ? widgetUrl : kwgtFormula(widgetUrl),
			kind === 'url' ? '주소를 복사했어요' : '수식을 복사했어요'
		);
	}
	// t524u: 목록 행 복사 — 이 기기 localStorage에 둔 주소. 1회 표시 상자가 열려 있으면 금액 숨김 선택을 따른다.
	let storedUrls = $state<Record<string, string>>({});
	$effect(() => {
		const live = widgetKeys.filter((w) => !w.revoked_at).map((w) => w.id);
		const iss = widgetIssued;
		const issId = iss?.botClient?.id;
		if (issId && iss.widgetUrl) {
			saveWidgetUrl(issId, iss.widgetUrl);
			live.push(issId);
		}
		storedUrls = syncWidgetUrls(live);
	});
	function copyRow(id: string) {
		const u = storedUrls[id];
		if (!u) return;
		const amt = hideAmt && !!widgetIssued && !widgetHidden;
		return copyFlag(id, widgetUrlWith(u, amt), '위젯 주소를 복사했어요');
	}
	async function copyFlag(kind: string, value: string, okMsg: string) {
		const ok = await copyText(value);
		clearTimeout(copyTimer);
		if (!ok) {
			copied = null;
			copyMsg = '복사하지 못했어요. 주소를 길게 눌러 직접 복사해 주세요.';
			return;
		}
		copied = kind;
		copyMsg = okMsg;
		copyTimer = setTimeout(() => {
			copied = null;
			copyMsg = '';
		}, 1500);
	}
	// 위젯 전용 키는 위젯 카드에서만 다룬다(봇 키 목록에서는 뺀다).
	const botKeys = $derived(data.botClients.filter((b) => !isWidgetKey(b.scopes)));
	const widgetKeys = $derived(data.botClients.filter((b) => isWidgetKey(b.scopes)));

	// ——— 발급 폼 ———
	let profile = $state('finance-manager');
	const defaults = $derived(data.profileScopes[profile] ?? []);
	const scopeChoices = $derived(selectableScopes(profile, defaults));
	// 기본값에 없는 권한(market:feed)은 체크 해제로 시작 — picked는 scopeChoices만으로 채워진다.
	const optInChoices = $derived(optInScopes(profile));
	let picked = $derived<string[]>([...scopeChoices]);
	// 직접 켜는 권한(market:feed)은 단독 발급: 켜면 나머지가 꺼지고, 다른 걸 켜면 이게 꺼진다.
	function toggle(s: string, on: boolean) {
		picked = !on
			? picked.filter((x) => x !== s)
			: optInChoices.includes(s)
				? [s]
				: [...picked.filter((x) => !optInChoices.includes(x)), s];
	}
	const scopesValue = $derived(JSON.stringify(picked));
	// N-3: JS 없이(SSR 그대로) 제출하면 hidden scopes는 빈 값 → 서버가 고른 프로필의 기본 권한을 쓴다.
	// SSR 값에 재무 관리 봇 기본값(제안 권한 포함)을 박아 두면 프로필만 바꿔 보낼 때 거부된다.
	// 화면이 살아나면(hydrate) 체크박스 선택을 그대로 싣는다. 서버의 권한 확대 거부는 그대로.
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
		return () => clearTimeout(copyTimer);
	});

	// ——— 만료 시각: KST 벽시계 → +09:00 (QA Low-1) ———
	// datetime-local은 오프셋을 담을 수 없으니 화면 값은 두고, 실제로 보내는 FormData만 바꾼다.
	// formdata 이벤트는 JS가 있는 native 제출과 enhance의 new FormData(form) 모두에서 발생한다.
	// enhance 콜백에서도 한 번 더 적용한다(멱등). JS가 없으면 원래 값이 가고 서버가 거부한다.
	function onExpiryFormData(e: FormDataEvent) {
		applyKstOffset(e.formData);
	}
	const kstEnhance: SubmitFunction = ({ formData }) => {
		applyKstOffset(formData);
	};

	// ——— 사용 중지 확인 ———
	type Bot = PageData['botClients'][number];
	let revokeTarget = $state<Bot | null>(null);

	// ——— 선택 만료 해제 확인 (Info-2, importer 제외) ———
	// JS가 있으면 빈 값 제출을 멈추고 확인 시트를 띄운다. 확인하면 시트 안의 폼이 빈 만료를 보낸다.
	let clearTarget = $state<Bot | null>(null);
	function expiryEnhance(bot: Bot): SubmitFunction {
		return ({ formData, cancel }) => {
			applyKstOffset(formData);
			if (needsExpiryClearConfirm(bot.profile, bot.expires_at, formData.get('expires_at'))) {
				cancel();
				clearTarget = bot;
			}
		};
	}
</script>

<svelte:head><title>설정 · MO_WA</title></svelte:head>

<section class="settings" data-testid="settings-page">
	<p class="sr-only" aria-live="polite" data-testid="copy-live">{copyMsg}</p>
	<header class="head">
		<!-- §30-3: 상단 바 제목(h1)과 겹치지 않게 본문 제목은 문서 구조용으로만 -->
		<h1 class="sr-only">설정</h1>
	</header>

	{#if data.error}
		<Banner tone="err">{data.error}</Banner>
	{/if}

	<Card>
		<h2 class="mw-h2">화면 모드</h2>
		<p class="muted">상단바 버튼과 같은 설정이에요.</p>
		<div data-testid="theme-setting">
			<SegmentedControl
				ariaLabel="화면 모드"
				options={themeOptions}
				value={themeState.mode}
				onchange={(m) => themeState.set(m)}
			/>
		</div>
	</Card>

	<!-- B4 폰 알림(웹 푸시): 설정 화면에서만 지연 로드 -->
	<Card>
		<h2 class="mw-h2">폰 알림</h2>
		<p class="muted">
			감시가 3% 이내·감시가 도달·목표가 도달을 이 기기로 알려 드려요. 조건에 새로 들어올 때만
			보내고, 머무는 동안은 다시 보내지 않아요.
		</p>
		{#await import('$lib/components/settings/PushAlerts.svelte') then { default: PushAlerts }}
			<PushAlerts push={data.push} />
		{/await}
	</Card>

	{#if issued}
		{#if !keyHidden}
			<div class="once" role="status" data-testid="issued-api-key">
				<p class="once-title">
					키는 지금 한 번만 보여 드려요. 닫거나 새로고침하면 다시 볼 수 없어요.
				</p>
				<code class="once-key">{issued.apiKey}</code>
				<p class="once-meta">
					{issued.botClient?.name} · 식별 앞자리 {issued.botClient?.key_prefix}
				</p>
				<div class="once-acts">
					<Button variant="primary" compact label="복사" onclick={copyKey} />
					<Button
						variant="secondary-pill"
						compact
						label="닫기"
						onclick={() => (keyHidden = true)}
					/>
				</div>
			</div>
		{/if}
	{:else if widgetIssued}
		{#if !widgetHidden}
			<div class="once" role="status" data-testid="issued-widget-url">
				<p class="once-title">
					위젯 주소는 지금 한 번만 보여 드려요. 닫거나 새로고침하면 다시 볼 수 없어요.
				</p>
				<code class="once-key">{widgetUrl}</code>
				<p class="once-meta">
					{widgetIssued.botClient?.name} · 식별 앞자리 {widgetIssued.botClient?.key_prefix}
				</p>
				<label class="amt-opt">
					<input type="checkbox" bind:checked={hideAmt} data-testid="widget-hide-amt" />
					금액(원) 숨기고 퍼센트만 보기
				</label>
				<div class="once-acts">
					<button
						type="button"
						class="copy-btn btn preset-filled-brand btn-sm"
						class:done={copied === 'url'}
						data-testid="copy-widget-url"
						onclick={() => copyWidget('url')}
					>
						{#if copied === 'url'}<svg class="ck" viewBox="0 0 24 24" aria-hidden="true"
								><path d="M20 6 9 17l-5-5" /></svg
							>복사됨{:else}주소 복사{/if}
					</button>
					<button
						type="button"
						class="copy-btn btn preset-outlined-surface-500 btn-sm"
						class:done={copied === 'formula'}
						data-testid="copy-widget-formula"
						onclick={() => copyWidget('formula')}
					>
						{#if copied === 'formula'}<svg class="ck" viewBox="0 0 24 24" aria-hidden="true"
								><path d="M20 6 9 17l-5-5" /></svg
							>복사됨{:else}수식 복사{/if}
					</button>
					<Button
						variant="secondary-pill"
						compact
						label="닫기"
						onclick={() => (widgetHidden = true)}
					/>
				</div>
				<p class="once-meta copy-hint">
					주소 복사는 KWGT 전역 변수 wurl 값에, 수식 복사는 글자 칸에 바로 붙여 넣어요(총자산).
				</p>
			</div>
		{/if}
	{:else if actionOk}
		<p class="ok" role="status" data-testid="bot-action-ok">반영했어요.</p>
	{:else if failMessage}
		<Banner tone="err"><span data-testid="bot-action-error">{failMessage}</span></Banner>
	{/if}

	<Card>
		<h2 class="mw-h2" id="bots-heading">봇 키</h2>

		<form
			method="POST"
			action="?/issue"
			class="issue"
			data-testid="bot-issue-form"
			onformdata={onExpiryFormData}
			use:enhance={kstEnhance}
		>
			<label>
				이름
				<input class="input" name="name" required maxlength="120" placeholder="예: 재무 봇" />
			</label>
			<label>
				프로필
				<select
					class="select"
					name="profile"
					required
					bind:value={profile}
					data-testid="issue-profile"
				>
					{#each Object.keys(data.profileScopes) as p (p)}
						<option value={p}>{profileLabel(p)}</option>
					{/each}
				</select>
			</label>
			<label>
				설명
				<input class="input" name="description" maxlength="200" />
			</label>
			<label>
				만료 {expiryRequired(profile) ? '(필수)' : '(선택)'}
				<input
					class="input"
					name="expires_at"
					type="datetime-local"
					required={expiryRequired(profile)}
					data-testid="issue-expiry"
				/>
			</label>
			<label>
				분당 한도
				<input class="input" name="rate_limit_per_min" type="number" min="1" max="600" value="60" />
			</label>
			<fieldset class="scopes" data-testid="issue-scopes">
				<legend>권한 범위</legend>
				{#each scopeChoices as s (s)}
					<label class="check">
						<input
							class="checkbox"
							type="checkbox"
							value={s}
							checked={picked.includes(s)}
							onchange={(e) => toggle(s, e.currentTarget.checked)}
						/>
						{s}
					</label>
				{/each}
				{#if profile !== FINANCE_MANAGER_PROFILE}
					<p class="muted" data-testid="propose-note">
						제안 권한({PROPOSE_SCOPES.join(', ')})은 재무 관리 봇에서만 켤 수 있어요.
					</p>
				{/if}
			</fieldset>
			{#if optInChoices.length > 0}
				<fieldset class="scopes" data-testid="issue-optin-scopes">
					<legend>직접 켜야 하는 권한</legend>
					{#each optInChoices as s (s)}
						<label class="check">
							<input
								class="checkbox"
								type="checkbox"
								value={s}
								checked={picked.includes(s)}
								disabled={!hydrated}
								aria-describedby="optin-note"
								onchange={(e) => toggle(s, e.currentTarget.checked)}
							/>
							{OPT_IN_SCOPE_LABEL[s] ?? s}
						</label>
					{/each}
					<p class="muted" id="optin-note" data-testid="optin-note">
						기본으로 켜지지 않아요. 켜면 다른 권한은 꺼지고 이 권한만 발급돼요.
					</p>
				</fieldset>
			{/if}
			<input type="hidden" name="scopes" value={hydrated ? scopesValue : ''} />
			<Button type="submit" variant="primary" label="키 발급" disabled={picked.length === 0} />
		</form>

		{#if botKeys.length === 0}
			<EmptyState icon="🔑" title="발급한 키가 없어요" desc="위에서 봇 키를 발급해 보세요." />
		{:else}
			<ul class="list" data-testid="bot-clients-list">
				{#each botKeys as bot (bot.id)}
					<li class="row" data-bot-id={bot.id} data-revoked={bot.revoked_at ? '1' : '0'}>
						<div class="meta">
							<strong>{bot.name}</strong>
							<span class="muted"
								>{profileLabel(bot.profile)} · 앞자리 {bot.key_prefix} · 분당 {bot.rate_limit_per_min}회</span
							>
							<span class="muted">권한: {bot.scopes.join(', ')}</span>
							<span class="muted" data-testid="last-used"
								>마지막 사용 {bot.last_used_at ? formatKstShort(bot.last_used_at) : '없음'}</span
							>
							{#if bot.expires_at}
								<span class="muted">만료 {formatKstShort(bot.expires_at)}</span>
							{/if}
							{#if bot.revoked_at}
								<span class="revoked">중지됨 {formatKstShort(bot.revoked_at)}</span>
							{/if}
						</div>
						{#if !bot.revoked_at}
							<div class="acts">
								<form
									method="POST"
									action="?/setExpiry"
									class="inline"
									data-testid="set-expiry-form"
									onformdata={onExpiryFormData}
									use:enhance={expiryEnhance(bot)}
								>
									<input type="hidden" name="id" value={bot.id} />
									<input
										class="input"
										name="expires_at"
										type="datetime-local"
										aria-label="만료 시각"
										required={expiryRequired(bot.profile)}
									/>
									<Button type="submit" variant="ghost" compact label="만료 설정" />
								</form>
								<form method="POST" action="?/setRateLimit" class="inline" use:enhance>
									<input type="hidden" name="id" value={bot.id} />
									<input
										class="input"
										name="rate_limit_per_min"
										type="number"
										min="1"
										max="600"
										value={bot.rate_limit_per_min}
										aria-label="분당 한도"
									/>
									<Button type="submit" variant="ghost" compact label="한도 변경" />
								</form>
								<Button
									variant="danger"
									compact
									label="사용 중지"
									onclick={() => (revokeTarget = bot)}
								/>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</Card>

	<Card>
		<h2 class="mw-h2" id="widget-heading">홈 화면 위젯 (KWGT)</h2>
		<p class="muted">
			KWGT 위젯이 읽어 갈 읽기 전용 요약 주소를 만들어요. 이 주소로는 요약 숫자만 볼 수 있고, 보유
			종목을 바꿀 수는 없어요. 주소가 새어 나갔다면 아래에서 폐기하고 새로 만드세요.
		</p>
		<form
			method="POST"
			action="?/issueWidget"
			class="widget-issue"
			use:enhance
			data-testid="widget-issue-form"
		>
			<Button type="submit" variant="secondary-pill" label="위젯 주소 만들기" />
		</form>

		{#if widgetKeys.length > 0}
			<ul class="list" data-testid="widget-keys-list">
				{#each widgetKeys as w (w.id)}
					<li class="row" data-bot-id={w.id} data-revoked={w.revoked_at ? '1' : '0'}>
						<div class="meta">
							<div class="name-line">
								<strong>{w.name}</strong>
								{#if !w.revoked_at && storedUrls[w.id]}
									<button
										type="button"
										class="icon-copy"
										class:done={copied === w.id}
										aria-label={copied === w.id ? '복사됨' : '위젯 주소 복사'}
										title="위젯 주소 복사"
										data-testid="copy-row-url"
										onclick={() => copyRow(w.id)}
									>
										<svg class="ck" viewBox="0 0 24 24" aria-hidden="true"
											>{#if copied === w.id}<path d="M20 6 9 17l-5-5" />{:else}<rect
													x="8"
													y="8"
													width="14"
													height="14"
													rx="2"
												/><path
													d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
												/>{/if}</svg
										>
									</button>
								{/if}
							</div>
							{#if hydrated && !w.revoked_at && !storedUrls[w.id]}
								<span class="muted no-url" data-testid="row-no-url"
									>이 기기에 저장된 주소 없음 · 새로 만들면 복사 가능</span
								>
							{/if}
							<span class="muted">앞자리 {w.key_prefix} · 분당 {w.rate_limit_per_min}회</span>
							<span class="muted"
								>만든 때 {formatKstShort(w.created_at)} · 마지막 사용 {w.last_used_at
									? formatKstShort(w.last_used_at)
									: '없음'}</span
							>
							{#if w.revoked_at}
								<span class="revoked">폐기됨 {formatKstShort(w.revoked_at)}</span>
							{/if}
						</div>
						<div class="acts">
							<Button
								variant="danger"
								compact
								label={w.revoked_at ? '목록에서 지우기' : '주소 폐기'}
								onclick={() => (revokeTarget = w)}
							/>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>

	<Card>
		<h2 class="mw-h2">활동 기록</h2>
		<p class="muted">봇이 한 일과 경고를 확인해요.</p>
		<a class="more" href={auditHref} data-testid="audit-link">활동 기록 보기</a>
	</Card>

	<!-- t513 개발 문서(외부, 새 탭) -->
	<Card>
		<h2 class="mw-h2">개발 문서</h2>
		<p class="muted">MO_WA의 화면 정의·로직·데이터 구조·운영 규칙을 정리한 문서예요.</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- 앱 밖 외부 주소(개발 문서, 새 탭) -->
		<a
			class="more ext"
			href={DEV_DOCS_URL}
			target="_blank"
			rel="noopener noreferrer"
			data-testid="dev-docs-settings"
			aria-label="개발 문서 열기 (새 탭에서 열림)"
			>개발 문서 열기<ExternalLink size={14} strokeWidth={1.8} aria-hidden="true" /></a
		>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</Card>
</section>

<!-- 사용 중지 확인(N-1): 폼은 시트 안에서 대상 키가 있을 때만 존재한다. 확인 버튼이 이 폼을 제출한다. -->
<Sheet
	open={revokeTarget != null}
	onclose={() => (revokeTarget = null)}
	variant="center"
	title={revokeTarget && isWidgetKey(revokeTarget.scopes)
		? '위젯 주소를 폐기할까요?'
		: '키 사용을 중지할까요?'}
>
	{#if revokeTarget}
		<p class="confirm" data-testid="revoke-confirm">
			<b class="nm">{revokeTarget.name}</b>
			{#if isWidgetKey(revokeTarget.scopes)}
				폐기하면 <b>즉시</b> 이 주소로 읽을 수 없고, 목록에서도 완전히 지워져 되돌릴 수 없어요. 위젯은
				새 주소를 만들어 KWGT에 다시 넣어야 다시 보여요.
			{:else}
				사용을 중지하면 <b>즉시</b> 이 키로 연결할 수 없고 되돌릴 수 없어요. 봇이 계속 쓰려면 새 연결
				키를 만들어 봇 설정을 바꿔야 해요.
			{/if}
		</p>
		<form
			id="revoke-form"
			method="POST"
			action={revokeTarget && isWidgetKey(revokeTarget.scopes) ? '?/deleteWidget' : '?/revoke'}
			use:enhance={() => {
				const t = revokeTarget;
				return async ({ result, update }) => {
					// t524u: 위젯 주소를 폐기하면 이 기기에 둔 주소도 지운다
					if (t && isWidgetKey(t.scopes) && result.type === 'success') removeWidgetUrl(t.id);
					revokeTarget = null;
					await update();
				};
			}}
		>
			<input type="hidden" name="id" value={revokeTarget.id} />
			<input type="hidden" name="reason" value="user_revoke" />
		</form>
	{/if}
	{#snippet footer()}
		<!-- 파괴적 확인 시트(DS §7 설정 시안 v1.7.2): 두 버튼은 주 행동이라 compact/btn-sm 금지. btn + btn-primary-m(PC·태블릿 40, 모바일 44·16px). 취소=외곽선 기본, 사용 중지=danger 외곽선 -->
		<button
			type="button"
			class="btn-primary-m btn preset-outlined-surface-500"
			onclick={() => (revokeTarget = null)}>취소</button
		>
		<button type="submit" form="revoke-form" class="btn-primary-m btn preset-outlined-error-700-300"
			>{revokeTarget && isWidgetKey(revokeTarget.scopes) ? '주소 폐기' : '사용 중지'}</button
		>
	{/snippet}
</Sheet>

<!-- 선택 만료 해제 확인(Info-2): 확인 버튼이 시트 안의 폼으로 빈 만료를 보낸다 -->
<Sheet
	open={clearTarget != null}
	onclose={() => (clearTarget = null)}
	variant="center"
	title="만료를 해제할까요?"
>
	{#if clearTarget}
		<p class="confirm" data-testid="expiry-clear-confirm">
			<b>{clearTarget.name}</b> 키의 만료({clearTarget.expires_at
				? formatKstShort(clearTarget.expires_at)
				: '—'})를 해제하면, 사용 중지하기 전까지 계속 쓸 수 있어요.
		</p>
		<form
			id="expiry-clear-form"
			method="POST"
			action="?/setExpiry"
			use:enhance={() => {
				return async ({ update }) => {
					clearTarget = null;
					await update();
				};
			}}
		>
			<input type="hidden" name="id" value={clearTarget.id} />
			<input type="hidden" name="expires_at" value="" />
		</form>
	{/if}
	{#snippet footer()}
		<!-- 확인 시트 두 버튼은 주 행동(DS v1.7.2): compact/btn-sm 금지, btn + btn-primary-m -->
		<button
			type="button"
			class="btn-primary-m btn preset-outlined-surface-500"
			onclick={() => (clearTarget = null)}>취소</button
		>
		<button type="submit" form="expiry-clear-form" class="btn-primary-m btn preset-filled-brand"
			>만료 해제</button
		>
	{/snippet}
</Sheet>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 8px 0 40px;
		max-width: 720px;
	}
	.head h1 {
		margin: 0;
		font: var(--font-display);
		font-size: 28px;
		letter-spacing: -0.02em;
		color: var(--color-ink);
	}
	.mw-h2 {
		margin: 0 0 8px;
		font-size: 18px;
		color: var(--color-ink);
	}
	.issue,
	.inline {
		display: grid;
		gap: 10px;
		margin-bottom: 20px;
	}
	.inline {
		grid-template-columns: 1fr auto;
		align-items: end;
		margin: 0;
	}
	label {
		display: grid;
		gap: 4px;
		font-size: 13px;
		font-weight: 600;
		color: var(--color-ink);
	}
	.check {
		display: flex;
		align-items: center;
		min-height: 44px;
		gap: 8px;
		font-weight: 400;
	}
	.scopes {
		border: 1px solid var(--color-hairline);
		border-radius: var(--radius-md);
		padding: 10px 12px;
		display: grid;
		gap: 6px;
		margin: 0;
	}
	.scopes legend {
		font-size: 13px;
		font-weight: 600;
		padding: 0 4px;
	}
	/* 입력·선택 상자는 Skeleton input·select + skeleton-overrides.css (DS §7-0) */
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.row {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px 0;
		border-top: 1px solid var(--color-hairline);
	}
	.meta {
		display: flex;
		flex-direction: column;
		gap: 2px;
		word-break: break-all;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: end;
	}
	/* 사용 중지된 키 행은 흐리게(DS §7 설정 · 봇 연결) */
	.row[data-revoked='1'] {
		opacity: 0.6;
	}
	.muted {
		margin: 0;
		color: var(--color-muted);
		font-size: 13px;
	}
	/* 시안: 키 이름이 위 줄, 설명이 아래 줄 */
	.confirm .nm {
		display: block;
		margin-bottom: 4px;
	}
	.revoked {
		color: var(--color-muted);
		font-size: 13px;
		font-weight: 600;
	}
	.once {
		padding: 14px;
		border: 1px solid var(--color-hairline);
		border-radius: var(--radius-md);
		background: var(--color-canvas-parchment);
	}
	.once-title {
		margin: 0 0 8px;
		font-weight: 600;
	}
	.once-key {
		display: block;
		word-break: break-all;
		font-size: 13px;
		padding: 8px;
		background: var(--color-canvas);
		border-radius: var(--radius-sm);
		user-select: all;
	}
	.once-meta {
		margin: 8px 0;
		font-size: 12px;
		color: var(--color-muted);
	}
	.once-acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.amt-opt {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0 0 10px;
		font-size: 13px;
		color: var(--color-muted);
	}
	.copy-btn {
		gap: 4px;
		min-width: 88px;
		transition:
			background-color 0.2s,
			color 0.2s,
			transform 0.12s;
	}
	.copy-btn:active {
		transform: scale(0.96);
	}
	.copy-btn.done {
		font-weight: 700;
		animation: copied-pop 0.25s ease-out;
	}
	.ck {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.name-line {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.name-line strong {
		min-width: 0;
	}
	.icon-copy {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: 32px;
		height: 32px;
		border-radius: var(--radius-sm);
		color: var(--color-muted);
		transition:
			color 0.2s,
			background-color 0.2s,
			transform 0.12s;
	}
	.icon-copy .ck {
		width: 16px;
		height: 16px;
	}
	.icon-copy:hover,
	.icon-copy:focus-visible {
		color: var(--color-ink);
		background: var(--color-canvas-parchment);
	}
	.icon-copy:active {
		transform: scale(0.92);
	}
	.icon-copy.done {
		color: var(--color-accent);
		animation: copied-pop 0.25s ease-out;
	}
	.no-url {
		font-size: 12px;
	}
	.copy-hint {
		margin: 8px 0 0;
	}
	@keyframes copied-pop {
		from {
			transform: scale(0.94);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.copy-btn,
		.copy-btn.done,
		.icon-copy,
		.icon-copy.done {
			transition: none;
			animation: none;
		}
	}
	.widget-issue {
		margin: 12px 0;
	}
	.ok {
		color: var(--color-ink);
		margin: 0;
	}
	.more {
		display: inline-block;
		margin-top: 8px;
		color: var(--color-ink);
		text-decoration: underline;
	}
	.ext {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.confirm {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
		line-height: 1.6;
	}
</style>
