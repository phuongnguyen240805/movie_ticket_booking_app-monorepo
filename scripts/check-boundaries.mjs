import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const normalize = value => value.replaceAll('\\', '/');

export function boundaryViolation(file, specifier, typeOnly = false) {
  const name = normalize(file);
  const target = specifier.startsWith('.')
    ? normalize(path.posix.normalize(`${path.posix.dirname(name)}/${specifier}`)) : specifier;
  if (name.startsWith('packages/domain/src/') && !specifier.startsWith('.')) return 'Domain must be framework-free';
  if (name.startsWith('packages/domain/src/') && !target.startsWith('packages/domain/src/')) return 'Domain cannot import another layer';
  const forbiddenExternal = /^(expo-sqlite|@movie\/contracts|axios|@supabase\/supabase-js)(\/|$)/.test(specifier) ||
    (!typeOnly && /^@movie\/api-client(\/|$)/.test(specifier));
  if (name.startsWith('apps/mobile/src/presentation/') &&
      (target.startsWith('apps/mobile/src/data/') || target.startsWith('apps/mobile/src/app/') || forbiddenExternal)) {
    return 'Presentation must use Domain, not storage, API clients or composition root';
  }
  if (name.startsWith('apps/mobile/src/data/') && target.startsWith('apps/mobile/src/presentation/')) {
    return 'Data cannot import Presentation';
  }
  if (name.startsWith('packages/') && target.startsWith('apps/')) return 'Shared packages cannot import apps';
  return null;
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (['node_modules', 'dist', '.expo', 'android', 'ios'].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) files.push(full);
  }
  return files;
}

export async function checkBoundaries() {
  const errors = [];
  for (const base of ['packages', 'apps/mobile/src']) {
    for (const file of await walk(path.join(root, base))) {
      const name = normalize(path.relative(root, file));
      const source = ts.createSourceFile(name, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = node => {
        let specifier;
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
        else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) specifier = node.arguments[0];
        if (specifier && ts.isStringLiteral(specifier)) {
          const importClause = ts.isImportDeclaration(node) ? node.importClause : undefined;
          const typeOnly = Boolean(importClause && (importClause.isTypeOnly ||
            (importClause.namedBindings && ts.isNamedImports(importClause.namedBindings) &&
              importClause.namedBindings.elements.length > 0 && importClause.namedBindings.elements.every(element => element.isTypeOnly))));
          const reason = boundaryViolation(name, specifier.text, typeOnly);
          if (reason) errors.push(`${name}: ${reason} (${specifier.text})`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = await checkBoundaries();
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
  else console.log('Architecture boundaries passed (shared Domain and mobile). Legacy web/API refactor remains staged.');
}
