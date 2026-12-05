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

// 用宜家实拍小票（逐行录入）检查单品优惠核对，以及均分时零头是否轮流分
const fx = JSON.parse(readFileSync(new URL('./fixtures/ikea-receipt.json', import.meta.url), 'utf8'));
const mk = () => fx.items.map(([name, line_total, discount]) => ({ name, qty: 1, line_total, discount }));
const cd = html.match(/\/\/ <test:checkDiscounts>([\s\S]*?)\/\/ <\/test>/);
if (!cd) fail('找不到 checkDiscounts（单品优惠核对），请保留它和前后的 test 标记');
else {
  const check = new Function(cd[1] + '\nreturn checkDiscounts;')();
  const sum = (its) => Math.round(its.reduce((s, i) => s + i.discount, 0) * 100) / 100;
  let its = mk(); let r = check(its, fx.savings);
  if (r.suspects.length || r.fixed || sum(its) !== 53.58) fail(`单品优惠核对：正确识别的小票不应有可疑行或更正，实际可疑 ${r.suspects.map(i => i.name)}、更正 ${r.fixed?.item?.name}`);
  for (const [k, wrong] of [[2, 0.94], [6, 0.50], [23, 7.54], [0, 1.25]]) {   // 读错 0.05 的各种情况
    its = mk(); its[k].discount = wrong; r = check(its, fx.savings);
    if (r.fixed?.item !== its[k] || sum(its) !== 53.58) fail(`单品优惠核对：${fx.items[k][0]} 优惠读成 ${wrong} 时，应按小票总优惠 53.58 更正回 ${fx.items[k][2]}，实际 ${its[k].discount}，合计 ${sum(its)}`);
    its = mk(); its[k].discount = wrong; r = check(its, 0);
    if (r.fixed || r.suspects.length !== 1 || r.suspects[0] !== its[k] || !its[k].flag) fail(`单品优惠核对：没有小票总优惠时，${fx.items[k][0]} 读成 ${wrong} 应只标出可疑、不改数`);
  }
  its = mk(); its[2].discount = 0.94; its[8].discount = 1.00; r = check(its, fx.savings);
  if (r.fixed || r.suspects.length !== 2) fail('单品优惠核对：两行都可疑时不能自动更正，只能都标出来');
}
const pr = html.match(/\/\/ <test:proportion>([\s\S]*?)\/\/ <\/test>/);
if (!pr) fail('找不到 proportion（按比例拆分），请保留它和前后的 test 标记');
else {
  const proportion = new Function(pr[1] + '\nreturn proportion;')();
  for (const n of [2, 3, 4]) {
    const got = {}, tot = {}; const ids = [...Array(n).keys()].map(i => 'p' + i); ids.forEach(k => tot[k] = 0);
    for (const [, price, disc] of fx.items) { const a = proportion(Math.round((price - disc) * 100), ids.map(k => [k, 1]), got); ids.forEach(k => tot[k] += a[k]); }
    const items = { ...tot }; const t = proportion(Math.round(fx.tax * 100), ids.map(k => [k, items[k]]), got); ids.forEach(k => tot[k] += t[k]);
    const v = Object.values(tot), all = v.reduce((s, x) => s + x, 0);
    if (all !== 33551 || Math.max(...v) - Math.min(...v) > 1) fail(`均分：${n} 人全部均分时每人最多差 1 分、合计 335.51，实际 ${v.map(x => (x / 100).toFixed(2)).join(' / ')}。零头要轮流分，不能总给同一个人`);
  }
}
// 识别模型：设置里选哪个就用哪个（以前把“+u”后缀带进去查模型，导致选大模型实际一直用 small）
const pm = html.match(/\/\/ <test:pickModel>([\s\S]*?)\/\/ <\/test>/);
if (!pm) fail('找不到 pickModel（选识别模型），请保留它和前后的 test 标记');
else {
  const pickModel = new Function(pm[1] + '\nreturn pickModel;')();
  const lib = { V6_TINY_MODEL: 't', V6_SMALL_MODEL: 's', V6_MEDIUM_MODEL: 'm' };
  for (const [k, v] of [['tiny', 't'], ['small', 's'], ['medium', 'm']]) if (pickModel(lib, k) !== v) fail(`选识别模型：${k} 应取 V6_${k.toUpperCase()}_MODEL，实际 ${pickModel(lib, k)}`);
  if (!/pickModel\(lib,\s*getModelKey\(\)\)/.test(html)) fail('getOcr 里要用 pickModel(lib,getModelKey()) 取模型：别把带“+u”后缀的缓存键拿去查模型，否则选什么都会退回 small');
}
// 小票逐行解析：用实拍中餐小票的识别原文检查（以前名字里带 table 的菜被当成桌号行漏掉，行首数量被当成名字）
const pp = html.match(/\/\/ <test:parsePhoto>([\s\S]*?)\/\/ <\/test>/);
if (!pp) fail('找不到 parsePhoto（小票逐行解析），请保留它和前后的 test 标记');
else {
  const parsePhoto = new Function(pp[1] + '\nreturn parsePhoto;')();
  const dx = JSON.parse(readFileSync(new URL('./fixtures/dimsum-receipt.json', import.meta.url), 'utf8'));
  const o = parsePhoto(dx.lines.map(text => ({ text, conf: 95 })));
  const got = o.items.map(i => `${i.name} ×${i.qty} ${i.line_total}`);
  const ok = o.items.length === dx.items.length && dx.items.every(([n, q, t], k) => o.items[k].name.startsWith(n) && o.items[k].qty === q && Math.abs(o.items[k].line_total - t) < .005);
  if (!ok) fail(`中餐小票解析：应得 ${dx.items.length} 道菜 ${JSON.stringify(dx.items)}，实际 ${JSON.stringify(got)}。英文跳过词要加 \\b 词边界（Vegetables 不是 table），行首数字能整除总价才是数量`);
  if (Math.abs(o.subtotal - dx.subtotal) > .005 || Math.abs(o.tax - dx.tax) > .005 || Math.abs(o.service - dx.service) > .005 || Math.abs(o.total - dx.total) > .005)
    fail(`中餐小票解析：小计/税/小费/合计应为 ${dx.subtotal}/${dx.tax}/${dx.service}/${dx.total}，实际 ${o.subtotal}/${o.tax}/${o.service}/${o.total}。Tips 要算作服务费`);
  if (!/上海小笼包/.test(o.items[0].name)) fail('中餐小票解析：英文菜名下一行的中文名要接到菜名后面');
}
if (failed) process.exit(1);
console.log('✓ index.html 检查通过');
