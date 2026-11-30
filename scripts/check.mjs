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

// 金额检查：小票末尾的总优惠不能和逐项优惠重复扣（以前出过错，这里拦住）
const blk = html.match(/\/\/ <test:reconcileOrderDisc>([\s\S]*?)\/\/ <\/test>/);
if (!blk) fail('找不到 reconcileOrderDisc（优惠去重函数），请保留它和前后的 test 标记');
else {
  const reconcile = new Function(blk[1] + '\nreturn reconcileOrderDisc;')();
  const cases = [
    // 2026-11 实拍小票：原价 357.21，逐项优惠读到 53.14（漏读 0.44），末尾总优惠 53.58，税 31.88，实付 335.51
    { name: '总优惠是逐项优惠汇总、逐项漏读一点', in: { gross: 357.21, dsum: 53.14, od: 53.58, tax: 31.88, total: 335.51 }, want: 0.44 },
    { name: '总优惠恰好等于逐项优惠之和', in: { gross: 100, dsum: 10, od: 10, tax: 0, total: 90 }, want: 0 },
    { name: '真的有额外整单优惠', in: { gross: 100, dsum: 10, od: 5, tax: 0, total: 85 }, want: 5 },
    { name: '没有逐项优惠', in: { gross: 100, dsum: 0, od: 20, tax: 8, total: 88 }, want: 20 },
    { name: '没读到实付时保持原样', in: { gross: 100, dsum: 10, od: 12, tax: 0, total: 0 }, want: 12 },
  ];
  for (const c of cases) {
    const got = reconcile(c.in);
    const g = Math.round(got * 100), w = Math.round(c.want * 100);
    if (g !== w) fail(`优惠去重「${c.name}」：应得整单优惠 ${c.want}，实际 ${got}。整单优惠若已包含逐项优惠，只能保留差额，否则总额会少算`);
    else {
      const t = c.in.total;
      if (t) { const sum = Math.round((c.in.gross - c.in.dsum - got + c.in.tax) * 100); if (sum !== Math.round(t * 100)) fail(`优惠去重「${c.name}」：算出的总额 ${sum / 100} 与实付 ${t} 不符`); }
    }
  }
}
if (failed) process.exit(1);
console.log('✓ index.html 检查通过');
