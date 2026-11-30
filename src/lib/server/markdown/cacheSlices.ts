/**
 * IP-1 /principles 절 나누기 전용(review M-2). 이미 살균된 렌더 결과를 **최상위 자식 단위로만** 잘라 조각마다 브랜드를 붙인다.
 *
 * 입력: SanitizedHtml — renderReport·sanitizeFragment 출력, 또는 cacheRead가 형태·렌더러 버전을 확인한 렌더 캐시.
 * 이 브랜드는 brand.ts가 허용한 곳(brand.spec)에서만 생기므로, 자유 문자열은 이 함수에 들어올 수 없다(타입).
 *
 * 신뢰 근거: 조각 = 입력을 한 번 파싱한 트리의 **연속된 최상위 형제들을 손대지 않고** 직렬화한 것이다. 새 노드·속성·글자를
 * 넣지 않고 기존 노드를 바꾸지 않으므로, 조각의 내용은 ReportView가 캐시를 통째로 `{@html}`할 때 브라우저가 보는 것의
 * 부분집합이다(같은 신뢰 모델). 그래서 두 번째 sanitize를 하지 않는다 — 하면 applyRich가 살균 **뒤에** 붙인
 * 표·kpi(dl/dt/dd)·tranche·flow·배지·체크리스트(aria-hidden·sr) 서식이 reportSchema에 걸려 벗겨진다.
 *
 * 표면을 일부러 좁혔다: 호출자는 원본 트리를 받지 못한다(children은 태그 이름·보이는 글자만 담은 얼린 값).
 * 할 수 있는 일은 slice(from, to)로 **범위를 고르는 것**뿐이고, 범위는 [0, 길이]로 잘린다(소수는 버림).
 * 숫자가 아닌 값(NaN·숫자로 못 바꾸는 값)이 하나라도 오면 빈 조각이다(Nit-3: 예전엔 NaN을 0으로 봐서 앞 자식이 나왔다).
 *
 * 렌더러 지문(rendererVersion.spec L-4)에 들어가는 render.ts를 건드리면 RENDERER_VERSION을 올려야 하고(운영 캐시 전부 무효 →
 * 백필 전까지 평문), 그래서 render.ts 밖 별도 모듈로 둔다. brand.spec이 brand.ts import 위치로, principlesShape 가드가
 * 이 모듈 사용처(shape.ts만)를 검사한다.
 */
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { toString } from 'hast-util-to-string';
import type { SanitizedHtml } from '$lib/markdown/types';
import { asSanitized } from './brand';

/** 최상위 자식 요약(읽기 전용 값 — 원본 트리가 아니다) */
export type TopLevelChild = Readonly<{
	/** 요소면 태그 이름, 글자·주석이면 null */
	tag: string | null;
	/** 보이는 글자(태그 제외) */
	text: string;
}>;

export type TopLevelSlices = Readonly<{
	children: readonly TopLevelChild[];
	/** 최상위 자식 [from, to) 를 그대로 직렬화(범위는 0..길이로 자름) */
	slice(from: number, to: number): SanitizedHtml;
}>;

export function sanitizedTopLevelSlices(html: SanitizedHtml): TopLevelSlices {
	const own = fromHtml(String(html ?? ''), { fragment: true }).children;
	const children = Object.freeze(
		own.map(
			(n): TopLevelChild =>
				Object.freeze({
					tag: n.type === 'element' ? n.tagName : null,
					text: n.type === 'element' || n.type === 'text' ? toString(n) : ''
				})
		)
	);
	const clamp = (x: number, lo: number) =>
		Math.max(lo, Math.min(own.length, Math.trunc(Number(x))));
	return Object.freeze({
		children,
		slice(from: number, to: number): SanitizedHtml {
			if (Number.isNaN(Number(from)) || Number.isNaN(Number(to))) return asSanitized('');
			const a = clamp(from, 0);
			const b = clamp(to, a);
			return asSanitized(toHtml({ type: 'root', children: own.slice(a, b) }));
		}
	});
}
