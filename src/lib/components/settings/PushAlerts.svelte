<script lang="ts">
	/**
	 * B4 '폰 알림 받기'(설정 화면에서 지연 로드). 감시가 3% 이내·감시가 도달·목표가 도달을 이 기기로 받는다.
	 * - 알림 권한은 버튼을 눌렀을 때만 묻는다. 차단·미지원·미설치는 안내만.
	 * - 서버가 준비 안 됨(키·표 없음)이면 '준비 중'. 구독 주소·키는 화면에 보이지 않는다.
	 */
	import { onMount } from 'svelte';
	import { dev } from '$app/environment';
	import Button from '$lib/components/ui/Button.svelte';
	import {
		currentSubscription,
		detectPushEnv,
		deviceLabel,
		applicationServerKey,
		registerPushWorker,
		removeSubscription,
		sameServerKey,
		saveSubscription,
		sendTestPush,
		type PushEnv
	} from '$lib/push/client';

	type Ready =
		| { ready: true; publicKey: string; count: number }
		| { ready: false; reason?: string };
	let { push: given }: { push?: Ready | null } = $props();
	// 옛 load(push 없음)·오류면 준비 중으로 본다
	const push = $derived<Ready>(given ?? { ready: false });

	type Phase = 'checking' | 'off' | 'on' | 'busy';
	let phase = $state<Phase>('checking');
	let env = $state<PushEnv>({ supported: false, permission: 'default', installed: false });
	let message = $state<string | null>(null);
	let endpoint = $state<string | null>(null);

	const failText = (reason?: string) =>
		reason === 'not_ready'
			? '알림 준비가 아직 끝나지 않았어요. 잠시 후 다시 시도해 주세요.'
			: reason === 'too_many'
				? '알림을 받는 기기가 너무 많아요(최대 5대). 다른 기기에서 먼저 꺼 주세요.'
				: '알림 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.';

	onMount(() => {
		env = detectPushEnv(window as never);
		if (!push.ready || !env.supported) {
			phase = 'off';
			return;
		}
		void (async () => {
			try {
				const sub = await currentSubscription();
				if (sub && env.permission === 'granted' && sameServerKey(sub, push.publicKey)) {
					endpoint = sub.endpoint;
					phase = 'on';
					// 서버 쪽 기록이 지워졌을 수 있어 조용히 다시 저장(같은 주소면 갱신만)
					void saveSubscription(sub, deviceLabel(navigator.userAgent));
					return;
				}
			} catch {
				/* 확인 실패 → 꺼짐으로 보여 줌 */
			}
			phase = 'off';
		})();
	});

	async function turnOn() {
		if (!push.ready) return;
		message = null;
		phase = 'busy';
		try {
			const perm = await Notification.requestPermission();
			env = { ...env, permission: perm === 'granted' || perm === 'denied' ? perm : 'default' };
			if (perm !== 'granted') {
				phase = 'off';
				return;
			}
			const reg = await registerPushWorker(dev);
			let sub = await reg.pushManager.getSubscription();
			if (sub && !sameServerKey(sub, push.publicKey)) {
				await sub.unsubscribe();
				sub = null;
			}
			sub ??= await reg.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: applicationServerKey(push.publicKey)
			});
			const r = await saveSubscription(sub, deviceLabel(navigator.userAgent));
			if (!r.ok) {
				await sub.unsubscribe().catch(() => {});
				message = failText(r.reason);
				phase = 'off';
				return;
			}
			endpoint = sub.endpoint;
			phase = 'on';
			message = '이 기기에서 알림을 받아요.';
		} catch {
			message = '알림을 켜지 못했어요. 홈 화면에 설치한 MO_WA 앱에서 다시 시도해 주세요.';
			phase = 'off';
		}
	}

	async function turnOff() {
		message = null;
		phase = 'busy';
		try {
			const sub = await currentSubscription();
			const ep = sub?.endpoint ?? endpoint;
			if (sub) await sub.unsubscribe().catch(() => false);
			if (ep) {
				const r = await removeSubscription(ep);
				if (!r.ok)
					message =
						'이 기기 알림은 껐지만 서버 기록을 지우지 못했어요. 다음 알림 때 자동으로 정리돼요.';
			}
			endpoint = null;
			phase = 'off';
			message ??= '이 기기 알림을 껐어요.';
		} catch {
			phase = 'on';
			message = '알림을 끄지 못했어요. 잠시 후 다시 시도해 주세요.';
		}
	}

	let testing = $state(false);
	async function test() {
		if (!endpoint || testing) return;
		message = null;
		testing = true;
		try {
			const r = await sendTestPush(endpoint);
			message = r.ok
				? '시험 알림을 보냈어요. 몇 초 안에 알림이 와야 해요.'
				: r.reason === 'cooldown'
					? `시험 알림은 잠시 뒤에 다시 보낼 수 있어요(${r.retry_after ?? 30}초 후).`
					: r.reason === 'not_ready'
						? '알림 준비가 아직 끝나지 않았어요.'
						: '시험 알림을 보내지 못했어요.';
		} finally {
			testing = false;
		}
	}
</script>

<div class="push" data-testid="push-alerts" data-phase={phase}>
	{#if !push.ready}
		<p class="muted" data-testid="push-not-ready">
			준비 중이에요. 서버 설정이 끝나면 여기서 켤 수 있어요.
		</p>
	{:else if phase === 'checking'}
		<p class="muted">알림 상태를 확인하고 있어요.</p>
	{:else if !env.supported}
		<p class="muted" data-testid="push-unsupported">
			이 브라우저에서는 폰 알림을 받을 수 없어요. 홈 화면에 설치한 MO_WA 앱(Chrome·삼성 인터넷)에서
			열어 주세요.
		</p>
	{:else if env.permission === 'denied'}
		<p class="muted" data-testid="push-denied">
			알림이 차단돼 있어요. 폰 설정 → 애플리케이션 → MO_WA(또는 사용하는 브라우저) → 알림에서 허용한
			뒤 이 화면을 다시 열어 주세요.
		</p>
	{:else}
		{#if !env.installed}
			<p class="muted" data-testid="push-install-hint">
				홈 화면에 설치한 MO_WA 앱에서 켜면 알림이 더 안정적으로 와요.
			</p>
		{/if}
		<div class="acts">
			{#if phase === 'on'}
				<span class="state" data-testid="push-on">이 기기에서 받는 중</span>
				<Button variant="ghost" compact disabled={testing} onclick={test}
					>{testing ? '보내는 중…' : '시험 알림 보내기'}</Button
				>
				<Button variant="ghost" compact onclick={turnOff}>알림 끄기</Button>
			{:else}
				<Button compact disabled={phase === 'busy'} onclick={turnOn}>
					{phase === 'busy' ? '설정하는 중…' : '폰 알림 받기'}
				</Button>
			{/if}
		</div>
	{/if}
	{#if message}
		<p class="msg" role="status" data-testid="push-message">{message}</p>
	{/if}
</div>

<style>
	.push {
		display: grid;
		gap: 10px;
		/* 위 설명문과 붙어 한 문단처럼 읽히지 않게(B4 리뷰 Nit-3) */
		margin-top: 10px;
	}
	.muted,
	.msg {
		margin: 0;
		color: var(--color-muted);
		font-size: 13px;
	}
	.msg {
		color: var(--color-ink);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.state {
		font-size: 14px;
		font-weight: 600;
		color: var(--color-ink);
	}
</style>
