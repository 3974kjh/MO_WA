/**
 * IP-1 /dev/principles 시안 픽스처(가짜 원칙 문서). 실제 사용자 원칙·계정 데이터가 아니다.
 * 구조만 실제 원칙 문서와 같다: `# 제목` → 개정 메모 인용 → `## 1.`~`## 12.` (+ 지난 판에는 `## 투자 성향 분석`).
 */
import type { PrincipleRowWithBody } from '$lib/server/principles/view';

const memo = (date: string, lines: string[]) =>
	[`> **개정: ${date}**`, ...lines.map((l) => `> - ${l}`)].join('\n');

const SECTIONS: Array<[string, string[]]> = [
	[
		'1. 투자 철학 (기본 전제)',
		[
			'예시 문장: 좋은 종목을 오래 모아 **수량**을 늘린다.',
			'숫자에는 감정이 없다. 정한 룰대로 움직였는지가 중요하다.',
			'원칙을 지킬 자신이 없으면 예금만 한다.'
		]
	],
	[
		'2. 절대 금지 사항',
		['초단기 매매 금지(예시).', '급등주 추격 매수 금지.', '일지를 쓰기 전에는 사지 않는다.']
	],
	[
		'3. 매수 전 점검 절차',
		[
			'정규장 마감 뒤에만 산다.',
			'매수 전에 **매수 계획서**(8절)를 확정한다.',
			'회차별 가격 조건을 정해 지정가로 매매한다.'
		]
	],
	['4. 매매 방식', ['매수·매도는 지정가로 한다.', '분할매수는 9절, 분할매도는 10절을 따른다.']],
	['5. 시세 확인 원칙', ['평일 시세는 마감 때 한 번만 본다.', '장중 알림은 끈다.']],
	['6. 그날은 매매하지 않는 경우', ['수면이 부족한 날.', '큰 손실 직후 하루.']],
	['7. 감정 관리', ['손실이 나도 계획을 바꾸지 않는다.', '수익이 나도 비중을 늘리지 않는다.']],
	[
		'8. 매수 계획서 (종목별 필수)',
		[
			'종목마다 계획서를 쓰고, 계획서 없이는 사지 않는다.',
			'투자 기간·최대 비중·목표 수익률·손절선·회차·논지·논지가 깨지는 신호를 적는다.',
			'시장관과 같은 방향인지 점검하고, 반대면 독립 근거를 한 줄로 쓴다.'
		]
	],
	[
		'9. 분할매수 (혼합식)',
		[
			'예시 비중 10/20/40/20/10.',
			'날짜가 와도 조건이 맞을 때만 그 회차를 산다.',
			'앞당기기·합치기 금지.'
		]
	],
	[
		'10. 분할매도 (2단계 50/50)',
		['T 도달 시 50% 매도.', '나머지는 P1×(1+T) 도달 또는 하락 기준선에서 매도.']
	],
	['11. 장기 종목 예외', ['수량 늘리기 종목은 10절 대신 계획서의 예외를 따른다.']],
	[
		'12. 손절 (논리 + 가격)',
		[
			'논지가 깨지는 신호가 하나라도 확인되면 논리 손절.',
			'가격 손절선 도달 시 다음 거래일 매도(예시).'
		]
	]
];

function doc(opts: {
	date: string;
	memoLines: string[];
	sec8Extra?: string;
	sec1Alt?: boolean;
	profile?: boolean;
}) {
	const parts = ['# 나의 매매 원칙 (예시)', '', memo(opts.date, opts.memoLines), ''];
	for (const [t, lines] of SECTIONS) {
		parts.push(`## ${t}`, '');
		const ls =
			t.startsWith('1.') && opts.sec1Alt ? [...lines, '예전 판에만 있던 문장(예시).'] : lines;
		for (const l of ls) parts.push(`- ${l}`);
		if (t.startsWith('8.') && opts.sec8Extra) parts.push('', opts.sec8Extra);
		parts.push(
			'',
			'본문 길이를 맞추기 위한 예시 문단이에요. 실제 원칙 문서가 아니며, 화면 배치·스크롤·목차 동작을 보기 위한 글이에요. '
				.repeat(3)
				.trim(),
			''
		);
	}
	if (opts.profile) {
		parts.push(
			'## 투자 성향 분석',
			'',
			'> 아래 분석은 예시 기준일의 해석입니다(픽스처).',
			'',
			'### 성향',
			'',
			'과정 중심·장기 적립식·감정 배제 성향(예시).',
			'',
			'### 강점',
			'',
			'- 매수 쪽 규율이 촘촘하다(예시).',
			'',
			'### 매매일지 템플릿',
			'',
			'- 날짜 / 종목 / 이유 (부록에서는 빠지는 부분)',
			''
		);
	}
	return parts.join('\n');
}

export const FIXTURE_PRINCIPLES_CURRENT = doc({
	date: '2026-10-28',
	memoLines: [
		'8절에 시장관 일치 점검 추가(예시).',
		'배경 문단 추가.',
		'그 밖의 절은 지난 판과 같다.'
	],
	sec8Extra:
		'시장관 점검 배경 문단(예시): 같은 테마를 여러 종목으로 나눠 사면 한 종목처럼 움직인다.'
});

export const FIXTURE_PRINCIPLES_OLD = doc({
	date: '2026-10-12',
	memoLines: [
		'매수 전 **매수 계획서** 필수(8절).',
		'분할매수를 혼합식으로 변경(9절).',
		'회차 조건 미충족 시 다음 주로 미룬다.',
		'분할매도 2단계 50/50(10절), 장기 예외(11절), 손절(12절) 신설.',
		'4절 시장가 예외 축소.',
		'개정 배경(예시) 한 줄.',
		'원문 백업 파일 이름(예시).',
		'외부 계획서 링크(예시).'
	],
	profile: true
});

/** 가짜 id(UUID 아님) */
export const fixturePrincipleRows = (): PrincipleRowWithBody[] => [
	{
		id: 'fixture-principles-1028',
		title: '나의 매매 원칙',
		report_date: '2026-10-28',
		version: 1,
		summary:
			'8절 매수 계획서에 **시장관 일치 점검**이 추가됐어요. 종목이 지금 시장관과 같은 방향인지, 같은 테마 합산 비중은 얼마인지 적고, 반대 방향이면 독립 근거를 한 줄로 써요.',
		updated_at: '2026-11-27T12:15:28Z',
		body_md: FIXTURE_PRINCIPLES_CURRENT
	},
	{
		id: 'fixture-principles-1012',
		title: '나의 매매 원칙',
		report_date: '2026-10-12',
		version: 1,
		summary:
			'매수 계획서(8절)·분할매수 혼합식(9절)·분할매도 50/50(10절)·장기 예외(11절)·손절(12절) 신설. 투자 성향 분석과 매매일지 템플릿 포함.',
		updated_at: '2026-11-27T12:15:15Z',
		body_md: FIXTURE_PRINCIPLES_OLD
	}
];

/**
 * /dev/principles?rich=1 — R-FMT-14 리치 블록(표·콜아웃·kpi·tranche·flow·배지·체크리스트)을 현행 2절 끝에 넣는 가짜 예시(review M-2 확인용).
 */
export const FIXTURE_RICH_BLOCK = [
	'| 구분 | 1회차 | 2회차 | 3회차 |',
	'|---|---|---|---|',
	'| 비중 | 30% | 30% | 40% |',
	'| 조건 | 계획서 확정 | −5% | −10% |',
	'',
	'> [!WARNING]',
	'> 신용·미수 매수 금지(예시).',
	'',
	':::kpi',
	'- 목표: +30% · 예시',
	'- 손절: −8% · 단기',
	':::',
	'',
	':::tranche 분할 예시',
	'- 1회차 | 30% | 계획서 확정',
	'- 2회차 | 70% | −5%',
	':::',
	'',
	':::flow 매수 전 절차',
	'- 계획서 | 8절 항목 채우기',
	'- ! 시장관 확인 | 같은 방향인지',
	'- 지정가 주문 | 마감 뒤',
	':::',
	'',
	'[[매수]] [[룰상 금지]] [[완료]]',
	'',
	'- [ ] 일지 쓰기',
	'- [x] 계획서 확정'
].join('\n');

/** 현행 본문의 `## 2.` 절 끝(다음 `## ` 앞)에 리치 블록을 끼운다 */
export function withRichBlock(md: string): string {
	const lines = md.split('\n');
	const at = lines.findIndex((l) => /^## 2\./.test(l));
	if (at < 0) return md;
	let end = lines.findIndex((l, i) => i > at && /^## /.test(l));
	if (end < 0) end = lines.length;
	return [...lines.slice(0, end), '', FIXTURE_RICH_BLOCK, '', ...lines.slice(end)].join('\n');
}
