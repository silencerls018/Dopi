import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import ts from 'typescript';

const builtins = new Set([...builtinModules, 'electron']);

export function collectRuntimeDependencies(roots) {
  const dependencies = new Map();
  function visitFile(file) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    function visit(node) {
      let specifier;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        specifier = node.moduleSpecifier;
      } else if (ts.isCallExpression(node)) {
        const expression = node.expression;
        if (expression.kind === ts.SyntaxKind.ImportKeyword
          || (ts.isIdentifier(expression) && expression.text === 'require')
          || (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
            && expression.expression.text === 'require' && expression.name.text === 'resolve')) {
          specifier = node.arguments[0];
        }
      }
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const value = specifier.text;
        if (!value.startsWith('.') && !value.startsWith('node:') && !path.isAbsolute(value) && !builtins.has(value)) {
          const name = value.startsWith('@') ? value.split('/').slice(0, 2).join('/') : value.split('/')[0];
          if (!dependencies.has(name)) dependencies.set(name, new Set());
          dependencies.get(name).add(file);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  function walk(directory) {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.[cm]?js$/.test(entry.name)) visitFile(file);
    }
  }
  for (const root of roots) walk(root);
  return dependencies;
}

export function assertRuntimeDependencies(appRoot, electronDirectory) {
  const manifest = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
  const declared = { ...manifest.dependencies, ...manifest.optionalDependencies };
  const dependencies = collectRuntimeDependencies([
    electronDirectory,
    path.join(appRoot, 'resources/music-workbench'),
    path.join(appRoot, 'resources/doubao-bridge'),
  ]);
  const missing = [...dependencies].filter(([name]) => !Object.hasOwn(declared, name));
  if (missing.length) {
    throw new Error(`Electron runtime dependencies must be in dependencies: ${missing.map(([name, files]) =>
      `${name} (${[...files].map(file => path.relative(appRoot, file)).join(', ')})`).join('; ')}`);
  }
  return [...dependencies.keys()].sort();
}
