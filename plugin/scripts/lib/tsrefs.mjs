// References from the TypeScript compiler's language service, with the project's own
// `typescript` and tsconfig. It follows import aliases, factories and types that a search
// by name cannot, and it only adds to what the name search finds.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const posix = (p) => resolve(p).replace(/\\/g, '/');
const key = (p) => (process.platform === 'win32' ? posix(p).toLowerCase() : posix(p));

function loadTs(dir) {
  try {
    const ts = createRequire(join(dir, 'package.json'))('typescript');
    return typeof ts.createLanguageService === 'function' ? ts : null;
  } catch { return null; }
}

// The tsconfig of a folder, following "references" of a solution-style one.
function programs(ts, configPath, seen = new Set()) {
  if (seen.has(key(configPath)) || !existsSync(configPath)) return [];
  seen.add(key(configPath));
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) return [];
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath), undefined, configPath);
  const refs = (parsed.projectReferences ?? []).flatMap((r) => programs(ts, ts.resolveProjectReferencePath(r), seen));
  return parsed.fileNames.length ? [{ parsed, dir: dirname(configPath) }, ...refs] : refs;
}

function serviceOf(ts, { parsed, dir }) {
  const files = parsed.fileNames.map(posix);
  return ts.createLanguageService({
    getScriptFileNames: () => files,
    getScriptVersion: () => '1',
    getScriptSnapshot: (f) => (ts.sys.fileExists(f) ? ts.ScriptSnapshot.fromString(readFileSync(f, 'utf8')) : undefined),
    getCurrentDirectory: () => dir,
    getCompilationSettings: () => parsed.options,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  });
}

// The declarations named `name` in a source file, inside a class, interface, enum or type
// called `container` when one is given.
function declarations(ts, source, name, container) {
  const out = [];
  const visit = (node, owners) => {
    const own = node.name && ts.isIdentifier(node.name) ? node.name.text : null;
    if (own === name && (!container || owners.includes(container))) out.push(node.name.getStart(source));
    const isOwner = own && (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node) || ts.isTypeAliasDeclaration(node));
    ts.forEachChild(node, (c) => visit(c, isOwner ? [...owners, own] : owners));
  };
  visit(source, []);
  return out;
}

// null when none of the roots has a tsconfig.json and a usable typescript. Otherwise
// { references(file, name, container) -> [{ file, line }] } without the declarations
// and imports themselves.
export function tsReferences(roots) {
  const services = [];
  for (const root of roots) {
    const config = join(root, 'tsconfig.json');
    if (!existsSync(config)) continue;
    const ts = loadTs(root);
    if (!ts) continue;
    try {
      for (const p of programs(ts, config)) services.push({ ts, service: serviceOf(ts, p) });
    } catch { /* a broken config: the name search still works */ }
  }
  if (!services.length) return null;
  const cache = new Map();
  return {
    references(file, name, container) {
      const id = `${key(file)}|${name}|${container ?? ''}`;
      if (cache.has(id)) return cache.get(id);
      const found = new Map();
      for (const { ts, service } of services) {
        try {
          const program = service.getProgram();
          const source = program?.getSourceFiles().find((s) => key(s.fileName) === key(file));
          if (!source) continue;
          for (const at of declarations(ts, source, name, container)) {
            for (const symbol of service.findReferences(source.fileName, at) ?? []) {
              for (const ref of symbol.references) {
                if (ref.isDefinition) continue;
                const target = program.getSourceFile(ref.fileName);
                if (!target || /\.d\.ts$/.test(ref.fileName) || /node_modules/.test(ref.fileName)) continue;
                const line = target.getLineAndCharacterOfPosition(ref.textSpan.start).line;
                if (/^\s*(?:import|export\s*\{)/.test(target.text.split('\n')[line])) continue;
                found.set(`${key(ref.fileName)}:${line + 1}`, { file: resolve(ref.fileName), line: line + 1 });
              }
            }
          }
        } catch { /* one program that cannot be read does not stop the others */ }
      }
      const out = [...found.values()];
      cache.set(id, out);
      return out;
    },
  };
}
