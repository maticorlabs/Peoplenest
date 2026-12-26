// "Build" without a compiler: checks the syntax of every file and that every import can be found.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { root } from './config.js';

const files = [];
const walk = (folder) => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name.endsWith('.js')) files.push(path);
  }
};
for (const folder of ['bin', 'src', 'public', 'test']) walk(join(root, folder));

const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const packages = [...Object.keys(dependencies), ...Object.keys(devDependencies)];
const problems = [];
const exported = new Set(files.filter((file) => relative(root, file).startsWith('public')).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/^export (?:async )?(?:const|function|class) (\w+)/gm)].map((match) => match[1])));
/** Names of other files that are called here, but neither imported nor declared. */
const forgotten = (text) => {
  const code = text.replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
  const known = (word) => new RegExp(`(?:const|let|function|class)\\s+${word}\\b|[{,(\\[]\\s*(?:\\w+(?::|\\s+as)\\s*)?${word}\\s*(?:=[^=>][^,}]*)?[,})\\]]|\\b${word}\\s*=>|^\\s*(?:async\\s+)?${word}\\([^)]*\\)\\s*\\{`, 'm').test(code);
  return [...new Set([...code.matchAll(/(?<![.\w$])(\w+)\(/g)].map((match) => match[1]))].filter((word) => exported.has(word) && !known(word));
};
for (const file of files) {
  const name = relative(root, file);
  const text = readFileSync(file, 'utf8');
  for (const [, target] of text.matchAll(/^\s*(?:import|export)\s[^'";]*?from\s+'([^']+)'|^import\s+'([^']+)'|import\('([^']+)'\)/gm).map((m) => [m[0], m[1] ?? m[2] ?? m[3]])) {
    if (target.startsWith('.')) {
      if (!existsSync(resolve(dirname(file), target))) problems.push(`${name}: ${target} does not exist`);
    } else if (target.startsWith('/')) {
      if (!existsSync(join(root, 'public', target))) problems.push(`${name}: ${target} does not exist`);
    } else if (!builtinModules.includes(target.replace(/^node:/, '')) && target !== 'node:sqlite' && target !== 'node:test'
      && !packages.some((entry) => target === entry || target.startsWith(`${entry}/`))) {
      problems.push(`${name}: package ${target} is not listed in package.json`);
    }
  }
  if (name.startsWith('public')) for (const word of forgotten(text)) problems.push(`${name}: ${word} is used but not imported`);
  if (name.startsWith('public') && /\.innerHTML|insertAdjacentHTML|\beval\(|document\.write/.test(text)) {
    problems.push(`${name}: builds HTML from text`);
  }
}
const syntax = spawnSync(process.execPath, ['--input-type=module', '-e', `
  import { readFileSync } from 'node:fs';
  import vm from 'node:vm';
  let bad = 0;
  for (const file of JSON.parse(readFileSync(0, 'utf8'))) {
    try { new vm.SourceTextModule(readFileSync(file, 'utf8'), { identifier: file }); }
    catch (error) { bad++; console.error(file + ': ' + error.message); }
  }
  process.exit(bad ? 1 : 0);`], {
  input: JSON.stringify(files), encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '--experimental-vm-modules --no-warnings' },
});
if (syntax.status !== 0) problems.push(syntax.stderr.trim());
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${files.length} files checked: syntax and imports are correct.`);
