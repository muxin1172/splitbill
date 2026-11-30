// 检查 index.html：内嵌脚本语法正确、导入表是合法 JSON、没有登录或云同步代码
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const html = readFileSync('index.html', 'utf8');
let failed = false;
const fail = (m) => { console.error('✗ ' + m); failed = true; };
const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
if (map) { try { JSON.parse(map[1]); } catch (e) { fail('importmap 不是合法 JSON：' + e.message); } }
const mods = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
if (!mods.length) fail('找不到页面主脚本');
const dir = mkdtempSync(join(tmpdir(), 'chk-'));
mods.forEach((m, i) => {
  const f = join(dir, `m${i}.mjs`); writeFileSync(f, m[1]);
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
  catch (e) { fail(`主脚本语法错误：\n${e.stderr}`); }
});
if (/supabase|signInWith|auth\.sign/i.test(html)) fail('页面应免登录直接用，请去掉登录或云同步代码');
if (failed) process.exit(1);
console.log('✓ index.html 检查通过');
