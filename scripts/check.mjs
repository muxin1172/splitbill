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
    // 2026-11 实拍宜家小票：原价 357.21，逐项优惠读到 53.14（实际 53.58，漏读 0.44），末尾总优惠 53.58，税 31.88，实付 335.51
    // 总优惠是汇总，不能再扣一次，也不能拿 0.44 当整单优惠凑平，要记为小票总优惠，留给页面提示哪里没对上
    { name: '总优惠是逐项优惠汇总、逐项漏读一点', in: { gross: 357.21, dsum: 53.14, od: 53.58, tax: 31.88, total: 335.51 }, want: { od: 0, savings: 53.58 } },
    { name: '总优惠恰好等于逐项优惠之和', in: { gross: 100, dsum: 10, od: 10, tax: 0, total: 90 }, want: { od: 0, savings: 10 } },
    { name: '真的有额外整单优惠', in: { gross: 100, dsum: 10, od: 5, tax: 0, total: 85 }, want: { od: 5, savings: 0 } },
    { name: '没有逐项优惠', in: { gross: 100, dsum: 0, od: 20, tax: 8, total: 88 }, want: { od: 20, savings: 0 } },
    { name: '没读到实付时保持原样', in: { gross: 100, dsum: 10, od: 12, tax: 0, total: 0 }, want: { od: 12, savings: 0 } },
  ];
  const r2 = (x) => Math.round((Number(x) || 0) * 100);
  for (const c of cases) {
    const got = reconcile(c.in) || {};
    if (r2(got.od) !== r2(c.want.od) || r2(got.savings) !== r2(c.want.savings))
      fail(`优惠去重「${c.name}」：应得 整单优惠 ${c.want.od}、小票总优惠 ${c.want.savings}，实际 ${JSON.stringify(got)}。总优惠若已包含逐项优惠，不能再扣，也不能用差额凑平`);
  }
}

// 跨照片合并：重叠区里同一件商品，只要有一张照片读到了优惠就要保留（宜家小票 TREBENT −0.44 曾因此丢失）
const mg = html.match(/\/\/ <test:mergeGroup>([\s\S]*?)\/\/ <\/test>/);
if (!mg) fail('找不到 mergeGroup（跨照片合并）代码，请保留它和前后的 test 标记');
else {
  const mergeGroup = new Function(mg[1] + '\nreturn mergeGroup;')();
  const it = (name, total, discount, conf = 90) => ({ alt: '', name, qty: 1, unit_price: total, line_total: total, discount, conf });
  const p1 = { idx: 1, items: [it('FARGKLAR dinnerware', 59.99, 9), it('BERGTUNGA cut brd s2', 5.99, 0.9), it('UPPFYLLD peelr brigh', 1.99, 0.3), it('TREBENT chopstck,4pr', 2.99, 0, 97)] };
  const p2 = { idx: 2, items: [it('BERGTUNGA cut brd s2', 5.99, 0.9), it('UPPFYLLD peelr brigh', 1.99, 0.3), it('TREBENT chopstck,4pr', 2.99, 0.44, 80), it('MIDDAGSMAT fry pan 1', 14.99, 2.25)] };
  for (const order of [[p1, p2], [p2, p1]]) {
    const seq = mergeGroup(order.map(p => ({ ...p, items: p.items.map(x => ({ ...x })) })));
    const tre = seq.filter(x => /TREBENT/.test(x.name));
    const dsum = Math.round(seq.reduce((s, x) => s + x.discount, 0) * 100) / 100;
    if (seq.length !== 5 || tre.length !== 1 || tre[0].discount !== 0.44 || dsum !== 12.89)
      fail(`跨照片合并：重叠的商品应合并成 5 行、TREBENT 保留 −0.44、优惠合计 12.89，实际 ${seq.length} 行、TREBENT ${tre.map(x => x.discount)}、合计 ${dsum}。某张照片切掉了优惠行时要用另一张读到的优惠`);
  }
}
if (failed) process.exit(1);
console.log('✓ index.html 检查通过');
