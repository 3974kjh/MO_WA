import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parse as parseSvelte } from 'svelte/compiler';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * SanitizedHtml 브랜드는 sanitize 직후(render.ts)와 검사된 캐시 히트(cacheRead.ts)에서만 만든다.
 * L-1(FE-15 리뷰): 정규식 한 줄 비교 대신 모든 import·export-from·동적 import 지정자를 실제 경로로 풀어 비교하고
 * (`./../brand.js`, `../markdown/brand.ts`, `$lib/server/markdown/brand.js` 등), 꺾쇠 캐스트 `<SanitizedHtml>x`도 막는다.
 */
const root = new URL('../../../../', import.meta.url).pathname;
const BRAND = join(root, 'src/lib/server/markdown/brand');
const SLICES = join(root, 'src/lib/server/markdown/cacheSlices');

/** 소스 확장자(후속 3 리뷰 Nit-1): ts·tsx·mts·cts·js·jsx·mjs·cjs·svelte. 시험 파일(.spec/.test)은 제외 */
const SOURCE_RE = /\.(?:[cm]?[jt]sx?|svelte)$/;
const SPEC_RE = /\.(?:spec|test)\.[cm]?[jt]sx?$/;
const isSource = (p: string) => SOURCE_RE.test(p) && !SPEC_RE.test(p);

/**
 * src 아래 소스 파일(실제 경로 기준 한 번씩). 심볼릭 링크는 따라가지 않고 links에 모은다 — 링크로 같은 파일이
 * 다른 경로로 보이거나 src 밖 코드가 끼어드는 것을 막으려고 src 안 링크는 0이어야 한다(아래 시험).
 */
function walk(dir: string, links: string[] = [], seen = new Set<string>()): string[] {
	const real = realpathSync(dir);
	if (seen.has(real)) return [];
	seen.add(real);
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		const st = lstatSync(p);
		if (st.isSymbolicLink()) {
			links.push(p);
			return [];
		}
		if (st.isDirectory()) return walk(p, links, seen);
		return isSource(p) ? [p] : [];
	});
}
const sourceFiles = (dir: string) => walk(dir);

type Found = {
	specs: string[];
	computed: string[];
	/** import.meta.glob — 패턴이 어디까지 닿는지 가드가 풀 수 없으므로 src에서 0 */
	globs: string[];
	/** createRequire·eval·Function 생성자 — 가드 밖에서 모듈을 불러올 수 있는 길이라 src에서 0 */
	escapes: string[];
	/** export … from 'x', export { 이름 } — 허용 파일이 받은 이름을 다시 내보내는지 보려고 */
	exportedNames: string[];
	/** 지정자별로 들여온 지역 이름 */
	importedFrom: Array<{ spec: string; names: string[] }>;
};

/**
 * 지정자 수집(IP-1 Nit-2): 정규식 대신 파서로 import·export-from·import()·require()·import 타입을 모은다.
 * 그래서 지정자 앞 주석(`import(/* x *\/ '…')`)·줄바꿈에 속지 않고, 주석·문자열 속 "import(" 글자는 세지 않는다.
 * 인자가 문자열 리터럴이 아닌 import()/require()(변수·`${}` 템플릿·연결)는 computed로 따로 센다 — 어디로 가는지
 * 정적으로 알 수 없으므로 src 안에서는 0이어야 한다(아래 시험).
 * .svelte는 파일 전체를 Svelte 파서로 읽는다 — `<script>`뿐 아니라 마크업 `{#await import('…')}`·`{@const …}` 안의
 * 식도 본다(후속 3 리뷰 Nit-1).
 */
function collect(file: string, src: string): Found {
	return file.endsWith('.svelte') ? collectSvelte(src) : collectTs(file, src);
}

/** 이름만 나와도 가드 밖 불러오기 길(Nit-1 ②) */
const ESCAPE_NAMES = new Set(['createRequire', 'eval', 'Function']);
/** 문자열 키로 꺼내도 같은 것 */
const ESCAPE_KEYS = new Set([...ESCAPE_NAMES, 'require', 'constructor', 'glob']);
/** 계산된 키로 꺼내면 무엇이든 될 수 있는 전역 객체 */
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self', 'global', 'module', 'Reflect']);
/** import.meta에서 쓰는 이름(그 밖·별칭은 escapes) */
const META_OK = new Set(['env', 'url', 'hot', 'dirname', 'filename']);

/** 괄호·as·! 캐스트를 벗긴 식(`(globalThis as never)[k]`) */
function unwrap(e: ts.Expression): ts.Expression {
	while (
		ts.isParenthesizedExpression(e) ||
		ts.isAsExpression(e) ||
		ts.isNonNullExpression(e) ||
		ts.isTypeAssertionExpression(e)
	)
		e = e.expression;
	return e;
}
/** import.meta가 `.env`·`.url` 같은 정해진 이름으로 바로 쓰이는가(괄호·as 캐스트·typeof는 통과) */
function metaUseOk(n: ts.Node): boolean {
	let p = n.parent;
	while (
		p &&
		(ts.isParenthesizedExpression(p) ||
			ts.isAsExpression(p) ||
			ts.isNonNullExpression(p) ||
			ts.isTypeAssertionExpression(p))
	)
		p = p.parent;
	if (ts.isTypeOfExpression(p)) return true;
	if (ts.isElementAccessExpression(p)) return true; // 계산 키는 globs에서 따로 센다
	return ts.isPropertyAccessExpression(p) && META_OK.has(p.name.text);
}

function emptyFound(): Found {
	return { specs: [], computed: [], globs: [], escapes: [], exportedNames: [], importedFrom: [] };
}

function collectTs(file: string, src: string): Found {
	const kind = /\.[cm]?jsx?$/.test(file)
		? /x$/.test(file)
			? ts.ScriptKind.JSX
			: ts.ScriptKind.JS
		: /x$/.test(file)
			? ts.ScriptKind.TSX
			: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);
	const f = emptyFound();
	const lit = (n: ts.Node | undefined) =>
		n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;
	const visit = (n: ts.Node) => {
		if (ts.isImportDeclaration(n)) {
			const v = lit(n.moduleSpecifier);
			if (v !== null) {
				f.specs.push(v);
				const c = n.importClause;
				const names: string[] = [];
				if (c?.name) names.push(c.name.text);
				if (c?.namedBindings) {
					if (ts.isNamespaceImport(c.namedBindings)) names.push(c.namedBindings.name.text);
					else for (const e of c.namedBindings.elements) names.push(e.name.text);
				}
				f.importedFrom.push({ spec: v, names });
			}
		} else if (ts.isExportDeclaration(n)) {
			const v = n.moduleSpecifier ? lit(n.moduleSpecifier) : null;
			if (v !== null) f.specs.push(v);
			if (n.exportClause && ts.isNamedExports(n.exportClause))
				for (const e of n.exportClause.elements)
					f.exportedNames.push((e.propertyName ?? e.name).text);
			if (v !== null) f.exportedNames.push(`* from ${v}`);
		} else if (ts.isExportAssignment(n)) {
			f.exportedNames.push(n.expression.getText(sf));
		} else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
			const v = lit(n.moduleReference.expression);
			if (v !== null) f.specs.push(v);
		} else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
			const v = lit(n.argument.literal);
			if (v !== null) f.specs.push(v);
		} else if (
			ts.isCallExpression(n) &&
			(n.expression.kind === ts.SyntaxKind.ImportKeyword ||
				(ts.isIdentifier(n.expression) && n.expression.text === 'require'))
		) {
			const v = lit(n.arguments[0]);
			if (v !== null) f.specs.push(v);
			else f.computed.push(n.getText(sf).slice(0, 80));
		} else if (
			ts.isPropertyAccessExpression(n) &&
			ts.isMetaProperty(n.expression) &&
			n.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
			n.name.text === 'glob'
		) {
			f.globs.push(n.parent.getText(sf).slice(0, 80));
		} else if (ts.isIdentifier(n) && ESCAPE_NAMES.has(n.text)) {
			// 호출이 아니어도 이름만 나오면(`(0,eval)`·`globalThis.eval`·`Reflect.construct(Function…)`) 센다(후속 3 리뷰 Nit-1 ②)
			f.escapes.push(n.text);
		} else if (
			ts.isPropertyAccessExpression(n) &&
			n.name.text === 'require' &&
			!ts.isMetaProperty(n.expression)
		) {
			f.escapes.push('.require'); // module.require·globalThis.require
		} else if (ts.isElementAccessExpression(n)) {
			const k = lit(n.argumentExpression);
			if (ts.isMetaProperty(n.expression)) f.globs.push(n.getText(sf).slice(0, 80));
			else if (k !== null && ESCAPE_KEYS.has(k)) f.escapes.push(`[${k}]`);
			else if (k === null) {
				const o = unwrap(n.expression);
				if (ts.isIdentifier(o) && GLOBAL_OBJECTS.has(o.text)) f.escapes.push(`${o.text}[…]`); // globalThis['create' + 'Require']
			}
		} else if (
			ts.isCallExpression(n) &&
			ts.isPropertyAccessExpression(n.expression) &&
			n.expression.name.text === 'constructor'
		) {
			f.escapes.push('.constructor()'); // (()=>0).constructor('…') = Function
		} else if (
			ts.isMetaProperty(n) &&
			n.keywordToken === ts.SyntaxKind.ImportKeyword &&
			!metaUseOk(n)
		) {
			f.escapes.push('import.meta alias'); // const m = import.meta; m.glob(…)
		}
		if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL') {
			// new Worker(new URL('./x', import.meta.url)) — 두 번째 인자가 import.meta.url이면 첫 인자는 모듈 경로
			const [a, b] = n.arguments ?? [];
			const v = lit(a);
			if (v !== null && b && b.getText(sf).replace(/\s/g, '') === 'import.meta.url')
				f.specs.push(v);
		}
		ts.forEachChild(n, visit);
	};
	visit(sf);
	// export function x / export const x 등 선언형 내보내기 이름
	for (const st of sf.statements) {
		const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined;
		if (!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
		if (ts.isVariableStatement(st))
			for (const d of st.declarationList.declarations) f.exportedNames.push(d.name.getText(sf));
		else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name)
			f.exportedNames.push(st.name.text);
	}
	return f;
}

type ENode = { type?: string; [k: string]: unknown };
/** Svelte 파서가 낸 ESTree(스크립트·마크업 식 전부)를 훑는다 */
function collectSvelte(src: string): Found {
	const f = emptyFound();
	const ast = parseSvelte(src, { modern: true }) as unknown as ENode;
	const litOf = (n: ENode | undefined): string | null => {
		if (!n) return null;
		if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
		if (n.type === 'TemplateLiteral' && (n.expressions as unknown[]).length === 0)
			return ((n.quasis as ENode[])[0].value as { cooked: string }).cooked;
		return null;
	};
	const seen = new WeakSet<object>();
	const metaSeen = new WeakSet<object>();
	const metaNodes: ENode[] = [];
	const visit = (n: unknown) => {
		if (!n || typeof n !== 'object' || seen.has(n)) return;
		seen.add(n);
		if (Array.isArray(n)) return n.forEach(visit);
		const e = n as ENode;
		const src0 = () => src.slice(e.start as number, e.end as number).slice(0, 80);
		switch (e.type) {
			case 'ImportDeclaration':
			case 'ExportAllDeclaration':
			case 'ExportNamedDeclaration': {
				const v = litOf(e.source as ENode);
				if (v !== null) f.specs.push(v);
				break;
			}
			case 'ImportExpression': {
				const v = litOf(e.source as ENode);
				if (v !== null) f.specs.push(v);
				else f.computed.push(src0());
				break;
			}
			case 'CallExpression':
			case 'NewExpression': {
				const c = e.callee as ENode;
				const name = c?.type === 'Identifier' ? (c.name as string) : '';
				if (name === 'require') {
					const v = litOf((e.arguments as ENode[])[0]);
					if (v !== null) f.specs.push(v);
					else f.computed.push(src0());
				} else if (
					c?.type === 'MemberExpression' &&
					!c.computed &&
					(c.property as ENode)?.name === 'constructor'
				)
					f.escapes.push('.constructor()');
				if (e.type === 'NewExpression' && name === 'URL') {
					const [a, b] = e.arguments as ENode[];
					const v = litOf(a);
					if (
						v !== null &&
						b &&
						src.slice(b.start as number, b.end as number).replace(/\s/g, '') === 'import.meta.url'
					)
						f.specs.push(v);
				}
				break;
			}
			case 'MemberExpression': {
				const o = e.object as ENode;
				const pr = e.property as ENode;
				if (o?.type === 'MetaProperty') {
					metaSeen.add(o);
					if (e.computed || (pr?.type === 'Identifier' && pr.name === 'glob')) f.globs.push(src0());
					else if (!META_OK.has(pr?.name as string)) f.escapes.push('import.meta alias');
				} else if (e.computed) {
					const k = litOf(pr);
					if (k !== null && ESCAPE_KEYS.has(k)) f.escapes.push(`[${k}]`);
					else if (k === null && o?.type === 'Identifier' && GLOBAL_OBJECTS.has(o.name as string))
						f.escapes.push(`${o.name as string}[…]`);
				} else if (pr?.type === 'Identifier' && pr.name === 'require') f.escapes.push('.require');
				break;
			}
			case 'MetaProperty':
				metaNodes.push(e);
				break;
			case 'Identifier':
				if (ESCAPE_NAMES.has(e.name as string)) f.escapes.push(e.name as string);
				break;
			case 'TSImportType': {
				const a = e.argument as ENode;
				const v = litOf((a?.literal as ENode) ?? a);
				if (v !== null) f.specs.push(v);
				break;
			}
		}
		for (const [k, v] of Object.entries(e)) if (k !== 'parent' && k !== 'loc') visit(v);
	};
	visit(ast);
	// 멤버 접근의 대상이 아닌 import.meta(별칭)
	for (const m of metaNodes) if (!metaSeen.has(m)) f.escapes.push('import.meta alias');
	return f;
}
const collectSpecifiers = collect;

/** 지정자를 확장자 없는 절대 경로로. 패키지 이름이면 null */
function resolveSpecifier(file: string, spec0: string): string | null {
	const spec = spec0.replace(/[?#].*$/, '');
	let p: string;
	if (spec.startsWith('$lib/')) p = join(root, 'src/lib', spec.slice(5));
	else if (spec.startsWith('.')) p = resolve(dirname(file), spec);
	// Vite는 '/src/…'를 프로젝트 루트 기준으로 푼다(Nit-2 ①). 파일 시스템 절대 경로도 그대로 비교
	else if (spec.startsWith(root)) p = spec;
	else if (spec.startsWith('/')) p = join(root, spec.slice(1));
	else return null;
	return p.replace(/\.(?:[cm]?[jt]sx?)$/, '').replace(/\/index$/, '');
}

/** 소스로 풀 때 붙여 보는 확장자(Vite·TS 해석 순서와 같은 집합) */
const RESOLVE_EXTS = [
	'.ts',
	'.js',
	'.svelte',
	'.tsx',
	'.jsx',
	'.mts',
	'.mjs',
	'.cts',
	'.cjs',
	'.svelte.ts',
	'.svelte.js'
];
/** 소스가 아닌데 불러와도 되는 자산(코드로 실행되지 않음) */
const ASSET_RE = /\.(?:css|svg|png|jpe?g|webp|gif|woff2?|json|txt|html)$/;
/** 문자열·주소로만 들여오는 접미사(실행되지 않음) */
const ASSET_QUERY_RE = /\?(?:raw|url|inline)$/;
const existsFile = (p: string) => {
	try {
		return lstatSync(p).isFile();
	} catch {
		return false;
	}
};
/**
 * 지정자가 실제로 가리키는 파일(Nit-1 ① 역방향 검사용). `.js`로 쓴 TS 파일·확장자 생략·디렉터리 index를 푼다.
 * 패키지 이름이면 'package', 파일을 못 찾으면 null.
 */
function resolveFile(file: string, spec0: string): string | 'package' | null {
	const spec = spec0.replace(/[?#].*$/, '');
	let p: string;
	if (spec.startsWith('$lib/')) p = join(root, 'src/lib', spec.slice(5));
	else if (
		spec.startsWith('$app/') ||
		spec.startsWith('$env/') ||
		spec.startsWith('$service-worker')
	)
		return 'package';
	else if (spec.startsWith('.')) p = resolve(dirname(file), spec);
	else if (spec.startsWith(root)) p = spec;
	else if (spec.startsWith('/')) p = join(root, spec.slice(1));
	else return 'package';
	const stem = p.replace(/\.[cm]?jsx?$/, '');
	const cands = [
		p,
		...RESOLVE_EXTS.map((e) => stem + e),
		...RESOLVE_EXTS.map((e) => join(p, 'index' + e))
	];
	return cands.find(existsFile) ?? null;
}

function importsModule(file: string, src: string, target: string): boolean {
	return collectSpecifiers(file, src).specs.some((s) => resolveSpecifier(file, s) === target);
}
const importsBrand = (file: string, src: string) => importsModule(file, src, BRAND);

/** cacheSlices에서 들여온 지역 이름이 '곧바로 부르는 자리' 밖에서 쓰인 곳(Nit-1 ③: `export const s2 = s`·`{ f: s }`·`g(s)`) */
function nonCallUses(file: string, src: string): string[] {
	const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const names = new Set<string>();
	for (const st of sf.statements)
		if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
			if (resolveSpecifier(file, st.moduleSpecifier.text) !== SLICES) continue;
			const c = st.importClause;
			if (c?.name) names.add(c.name.text);
			const b = c?.namedBindings;
			if (b && ts.isNamespaceImport(b)) names.add(b.name.text);
			else if (b) for (const e of b.elements) names.add(e.name.text);
		}
	const out: string[] = [];
	const visit = (n: ts.Node) => {
		if (ts.isImportDeclaration(n)) return;
		if (ts.isIdentifier(n) && names.has(n.text)) {
			const p = n.parent;
			const called = ts.isCallExpression(p) && p.expression === n;
			const typeOnly = ts.isTypeReferenceNode(p) || ts.isTypeQueryNode(p);
			const propName = ts.isPropertyAccessExpression(p) && p.name === n;
			if (!called && !typeOnly && !propName) out.push(p.getText(sf).slice(0, 80));
		}
		ts.forEachChild(n, visit);
	};
	visit(sf);
	return out;
}

/** `as SanitizedHtml`, `<SanitizedHtml>expr`(꺾쇠 캐스트). `Promise<SanitizedHtml>` 같은 타입 인자는 제외 */
function hasBrandCast(src: string): boolean {
	if (/\bas\s+SanitizedHtml\b/.test(src)) return true;
	const withoutTypeArgs = src.replace(/[\w$]\s*<\s*SanitizedHtml\s*>/g, '');
	return /<\s*SanitizedHtml\s*>/.test(withoutTypeArgs);
}

describe('SanitizedHtml 브랜드 생성 위치', () => {
	it('brand.ts는 render.ts·cacheRead.ts·plainText.ts·cacheSlices.ts만 import한다(경로를 풀어서 비교)', () => {
		const hits = sourceFiles(join(root, 'src'))
			.filter((p) => importsBrand(p, readFileSync(p, 'utf8')))
			.map((p) => relative(root, p))
			.sort();
		expect(hits).toEqual([
			'src/lib/server/markdown/cacheRead.ts',
			// IP-1 M-2: 이미 살균된 렌더 결과의 최상위 자식 범위만 브랜드(자유 HTML 입력 없음 — cacheSlices.ts 주석)
			'src/lib/server/markdown/cacheSlices.ts',
			'src/lib/server/markdown/plainText.ts',
			'src/lib/server/markdown/render.ts'
		]);
	});
	it('cacheSlices(sanitizedTopLevelSlices)는 /principles 절 나누기(shape.ts)에서만 쓴다', () => {
		const hits = sourceFiles(join(root, 'src'))
			.filter((p) => importsModule(p, readFileSync(p, 'utf8'), SLICES))
			.map((p) => relative(root, p));
		expect(hits).toEqual(['src/lib/server/principles/shape.ts']);
	});
	it('src 안에 경로를 정적으로 알 수 없는 import()·require()가 없다(가드가 놓칠 수 있는 형태, Nit-2 ③)', () => {
		const hits = sourceFiles(join(root, 'src')).flatMap((p) =>
			collectSpecifiers(p, readFileSync(p, 'utf8')).computed.map(
				(c) => `${relative(root, p)}: ${c}`
			)
		);
		expect(hits).toEqual([]);
	});
	it('src 안에 심볼릭 링크가 없다(가드는 링크를 따라가지 않는다 — 후속 3 리뷰 Nit-1)', () => {
		const links: string[] = [];
		walk(join(root, 'src'), links);
		expect(links.map((p) => relative(root, p))).toEqual([]);
	});
	it('src 안에 import.meta.glob·createRequire·eval·Function 생성자가 없다(경로를 가드가 풀 수 없는 불러오기)', () => {
		const hits = sourceFiles(join(root, 'src')).flatMap((p) => {
			const f = collect(p, readFileSync(p, 'utf8'));
			return [...f.globs, ...f.escapes].map((c) => `${relative(root, p)}: ${c}`);
		});
		expect(hits).toEqual([]);
	});
	it('허용 파일(shape.ts)은 cacheSlices에서 받은 이름을 다시 내보내지 않는다(재수출 우회)', () => {
		const file = join(root, 'src/lib/server/principles/shape.ts');
		const f = collect(file, readFileSync(file, 'utf8'));
		const names = f.importedFrom
			.filter((i) => resolveSpecifier(file, i.spec) === SLICES)
			.flatMap((i) => i.names);
		expect(names.length).toBeGreaterThan(0);
		expect(f.exportedNames.filter((n) => names.includes(n) || n.startsWith('* from'))).toEqual([]);
	});
	it('src 안 모든 파일은 스캔하는 소스(정확한 소문자 확장자)이거나 알려진 자산이다(.data·.TS 같은 우회 파일 없음, Nit-1 ①)', () => {
		const all = (dir: string): string[] =>
			readdirSync(dir).flatMap((n) => {
				const p = join(dir, n);
				const st = lstatSync(p);
				return st.isDirectory() ? all(p) : [p];
			});
		const odd = all(join(root, 'src'))
			.filter((p) => !SOURCE_RE.test(p) && !ASSET_RE.test(p))
			.map((p) => relative(root, p));
		expect(odd).toEqual([]);
	});
	it('src 안 모든 로컬 지정자는 스캔한 소스 파일이나 자산으로 풀린다(역방향 검사, Nit-1 ①)', () => {
		// 시험 파일(.spec)은 번들에 들어가지 않아 대상 밖(src 밖 tests/ 하네스를 불러온다)
		const files = sourceFiles(join(root, 'src'));
		const scanned = new Set(files);
		const bad: string[] = [];
		for (const p of files) {
			for (const sp of collect(p, readFileSync(p, 'utf8')).specs) {
				if (sp === './$types') continue; // SvelteKit이 만드는 타입 전용 모듈
				const r = resolveFile(p, sp);
				if (r === 'package') continue;
				if (ASSET_QUERY_RE.test(sp)) continue;
				if (r !== null && (scanned.has(r) || ASSET_RE.test(r))) continue;
				bad.push(`${relative(root, p)}: ${sp} -> ${r === null ? '없음' : relative(root, r)}`);
			}
		}
		expect(bad).toEqual([]);
	});
	it('shape.ts는 cacheSlices에서 받은 이름을 곧바로 부르기만 한다(별칭·객체·인자로 넘기기 없음, Nit-1 ③)', () => {
		const file = join(root, 'src/lib/server/principles/shape.ts');
		expect(nonCallUses(file, readFileSync(file, 'utf8'))).toEqual([]);
	});
	it('src 어디에서도 SanitizedHtml 캐스트(as·꺾쇠)는 brand.ts에만 있다', () => {
		const hits = sourceFiles(join(root, 'src'))
			.filter((p) => hasBrandCast(readFileSync(p, 'utf8')))
			.map((p) => relative(root, p));
		expect(hits).toEqual(['src/lib/server/markdown/brand.ts']);
	});
	it('검사기 자체: 우회 형태를 잡는다', () => {
		const f = join(root, 'src/lib/server/repo/x.ts');
		const g = join(root, 'src/lib/server/markdown/sub/y.ts');
		expect(importsBrand(f, "import { asSanitized } from '../markdown/brand.js';")).toBe(true);
		expect(importsBrand(g, "import { asSanitized } from './../brand.js';")).toBe(true);
		expect(importsBrand(g, "export { asSanitized } from '../brand';")).toBe(true);
		expect(importsBrand(f, "const m = await import('$lib/server/markdown/brand.ts');")).toBe(true);
		expect(importsBrand(f, "import x from '$lib/components/brand/MoWaLogo.svelte';")).toBe(false);
		// Nit-2: '/src/…' 지정자, 지정자 앞 주석, 줄바꿈, 쿼리 접미사
		expect(importsBrand(f, "import { asSanitized } from '/src/lib/server/markdown/brand';")).toBe(
			true
		);
		expect(importsBrand(f, "export * from '/src/lib/server/markdown/brand.ts?x=1';")).toBe(true);
		expect(importsBrand(f, "const m = await import(/* x */ '$lib/server/markdown/brand');")).toBe(
			true
		);
		expect(importsBrand(f, "const m = await import(\n // y\n '../markdown/brand.js'\n);")).toBe(
			true
		);
		expect(importsBrand(f, "type T = import('$lib/server/markdown/brand').X;")).toBe(true);
		expect(importsBrand(f, "const m = require( /*z*/ '../markdown/brand');")).toBe(true);
		// 주석·문자열 속 글자는 import가 아니다
		expect(
			importsBrand(f, "// import('../markdown/brand')\nconst s = \"from '../markdown/brand'\";")
		).toBe(false);
		const cmp = (src: string) => collectSpecifiers(f, src).computed.length;
		expect(cmp('const n = "brand"; await import(`$lib/server/markdown/${n}`);')).toBe(1);
		expect(cmp("await import('$lib/server/markdown/' + n);")).toBe(1);
		expect(cmp('await import(/* @vite-ignore */ url);')).toBe(1);
		expect(cmp('const r = require(name);')).toBe(1);
		expect(cmp("await import(`$lib/server/markdown/brand`); await import('./a');")).toBe(0);
		const svelte = join(root, 'src/routes/x/+page.svelte');
		expect(
			importsBrand(
				svelte,
				"<script lang=\"ts\">\n\timport { asSanitized } from '$lib/server/markdown/brand';\n</script>\n<p>import('x')</p>"
			)
		).toBe(true);
		expect(importsBrand(f, "import { a } from './brandish';")).toBe(false);
		// 후속 3 리뷰 Nit-1: 확장자 · .svelte 마크업 식 · glob · createRequire · eval · 재수출
		for (const ext of ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'svelte'])
			expect(isSource(`src/lib/a/x.${ext}`), ext).toBe(true);
		expect(isSource('src/lib/a/x.spec.mts')).toBe(false);
		expect(isSource('src/lib/a/x.svelte.spec.ts')).toBe(false);
		const tsx = join(root, 'src/lib/a/x.tsx');
		expect(
			importsModule(
				tsx,
				"import { s } from '$lib/server/markdown/cacheSlices';\nconst A = () => <b />;",
				SLICES
			)
		).toBe(true);
		expect(
			importsModule(
				join(root, 'src/lib/a/x.mts'),
				"export * from '../server/markdown/cacheSlices.js';",
				SLICES
			)
		).toBe(true);
		const markup =
			"<script>let a = 1;</script>\n{#await import('$lib/server/markdown/cacheSlices') then m}<p>{a}</p>{/await}";
		expect(importsModule(svelte, markup, SLICES)).toBe(true);
		expect(
			collect(svelte, '<p>{#await import(`$lib/server/markdown/${n}`) then m}{/await}</p>').computed
		).toHaveLength(1);
		expect(collect(svelte, '<script>const r = require(x);</script>').computed).toHaveLength(1);
		expect(collect(svelte, "<p>{import.meta.glob('/src/lib/server/**')}</p>").globs).toHaveLength(
			1
		);
		expect(
			collect(f, "const m = import.meta.glob('/src/lib/server/markdown/*.ts');").globs
		).toHaveLength(1);
		expect(
			collect(
				f,
				"import { createRequire as cr } from 'node:module';\nconst r = cr(import.meta.url);"
			).escapes
		).toContain('createRequire');
		expect(
			collect(svelte, "<script>import { createRequire } from 'module';</script>").escapes
		).toContain('createRequire');
		expect(collect(f, "eval('x'); const g = new Function('return 1');").escapes).toEqual([
			'eval',
			'Function'
		]);
		const re = collect(
			f,
			"import { sanitizedTopLevelSlices as s } from '$lib/server/markdown/cacheSlices';\nexport { s };\nexport const t = 1;"
		);
		expect(re.exportedNames).toEqual(['s', 't']);
		expect(re.importedFrom).toEqual([{ spec: '$lib/server/markdown/cacheSlices', names: ['s'] }]);
		// 심볼릭 링크는 따라가지 않고 모은다
		const tmp = mkdtempSync(join(tmpdir(), 'brand-guard-'));
		try {
			mkdirSync(join(tmp, 'd'));
			writeFileSync(join(tmp, 'd', 'a.ts'), 'export {};');
			symlinkSync(join(tmp, 'd'), join(tmp, 'lnk'));
			const links: string[] = [];
			expect(walk(tmp, links).map((p) => relative(tmp, p))).toEqual(['d/a.ts']);
			expect(links.map((p) => relative(tmp, p))).toEqual(['lnk']);
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
		expect(hasBrandCast('const h = <SanitizedHtml>raw;')).toBe(true);
		expect(hasBrandCast('const h = (<SanitizedHtml>(raw));')).toBe(true);
		expect(hasBrandCast('const h = raw as unknown as SanitizedHtml;')).toBe(true);
		expect(hasBrandCast('let p: Promise<SanitizedHtml>; let a: Array< SanitizedHtml >;')).toBe(
			false
		);
	});
	it('검사기 자체: 후속 3 리뷰 Nit-1 우회 형태(guard-probe-f34 P1·P2·P7–P10·P16–P18)를 잡는다', () => {
		const f = join(root, 'src/lib/x/use.ts');
		const esc = (src: string) => collect(f, src).escapes;
		// P7 eval 변형
		for (const s of [
			"(0, eval)('x');",
			"globalThis.eval('x');",
			"Reflect.apply(eval, null, ['x']);",
			"globalThis['eval']('x');"
		])
			expect(esc(s).length, s).toBeGreaterThan(0);
		// P8 Function 변형
		for (const s of [
			"(() => 0).constructor('return 1')();",
			'Reflect.construct(Function, ["return 1"]);',
			"({})['constructor']['constructor']('x');"
		])
			expect(esc(s).length, s).toBeGreaterThan(0);
		// P17 require 변형 · P10 계산된 이름
		for (const s of [
			"module.require('x');",
			"globalThis.require('x');",
			"globalThis['create' + 'Require'];",
			"(globalThis as never)['create' + 'Require'];",
			'const { createRequire: c } = m;'
		])
			expect(esc(s).length, s).toBeGreaterThan(0);
		// P9 import.meta 별칭·계산 키
		expect(esc("const m = import.meta; m.glob('/src/**');")).toContain('import.meta alias');
		expect(collect(f, "import.meta['glob']('/src/**');").globs).toHaveLength(1);
		const sv = join(root, 'src/routes/x/+page.svelte');
		expect(
			collect(sv, "<script>const m = import.meta; (0, eval)('x'); module.require('y');</script>")
				.escapes
		).toEqual(expect.arrayContaining(['import.meta alias', 'eval', '.require']));
		expect(collect(sv, "<p>{(() => 0).constructor('x')}</p>").escapes).toContain('.constructor()');
		// 정상 쓰임은 escapes 아님
		expect(
			esc('const u = import.meta.url; const d = import.meta.env.DEV; if (import.meta.hot) {}')
		).toEqual([]);
		expect(esc('const a = obj[k]; const b = arr[0]; x.requireAuth();')).toEqual([]);
		// P16 new Worker(new URL(…, import.meta.url))의 경로는 지정자
		expect(
			importsModule(
				f,
				"new Worker(new URL('../server/markdown/cacheSlices.ts', import.meta.url));",
				SLICES
			)
		).toBe(true);
		// P18 shape.ts 별칭·객체·인자로 다시 내보내기
		const shape = join(root, 'src/lib/server/principles/shape.ts');
		const imp =
			"import { sanitizedTopLevelSlices as s } from '$lib/server/markdown/cacheSlices';\n";
		expect(nonCallUses(shape, imp + 'export const s2 = s;')).toHaveLength(1);
		expect(nonCallUses(shape, imp + 'export const o = { f: s };')).toHaveLength(1);
		expect(nonCallUses(shape, imp + 'export const g = () => [s].map((x) => x);')).toHaveLength(1);
		expect(
			nonCallUses(shape, imp + 'export const h = (x: string) => s(x as never).children;')
		).toEqual([]);
		// P1·P2 역방향: 소스가 아닌 확장자·대문자 확장자 파일로 풀리는 지정자
		const tmp = mkdtempSync(join(tmpdir(), 'brand-guard-rev-'));
		try {
			writeFileSync(join(tmp, 'evil.data'), 'export {};');
			writeFileSync(join(tmp, 'evil.TS'), 'export {};');
			writeFileSync(join(tmp, 'ok.ts'), 'export {};');
			const user = join(tmp, 'use.ts');
			expect(resolveFile(user, './evil.data')).toBe(join(tmp, 'evil.data'));
			expect(SOURCE_RE.test(join(tmp, 'evil.data')) || ASSET_RE.test(join(tmp, 'evil.data'))).toBe(
				false
			);
			expect(SOURCE_RE.test(join(tmp, 'evil.TS'))).toBe(false);
			expect(resolveFile(user, './ok.js')).toBe(join(tmp, 'ok.ts'));
			expect(resolveFile(user, './ok')).toBe(join(tmp, 'ok.ts'));
			expect(resolveFile(user, './nope')).toBeNull();
			expect(resolveFile(user, 'svelte/compiler')).toBe('package');
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});
});
