// 用公开小票数据集给“文字框 → 商品清单”整理逻辑打分（不进每次提交的检查，改整理逻辑前后各跑一次对比）
// 用法：node scripts/dataset-eval.mjs [数据目录，默认 /tmp/receipt-ds] [--fails=N]
// 数据（只取标注 JSON，不进仓库）：
//   WildReceipt（1740 张英文为主的小票，逐框标注品名/价格/小计/税/合计）git clone --depth 1 --filter=blob:none --sparse https://github.com/xoiga123/menu-ocr && git -C menu-ocr sparse-checkout set code/data/wildreceipt
//   CORD（1000 张印尼小票，整数货币、千位分隔）git clone --depth 1 --filter=blob:none --sparse https://github.com/ZhangjinXu24/Uncertainty-Aware-Document-AI cord && git -C cord sparse-checkout set data/CORD
// 指标：合计对的比例；商品金额（按金额多重集合匹配）的准确率/召回；整张全对（合计对且商品金额一一对上）
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { loadPipeline } from './receipts.mjs';
const args = process.argv.slice(2), dir = args.find(a => !a.startsWith('--')) || '/tmp/receipt-ds';
const showFails = +(args.find(a => a.startsWith('--fails='))?.slice(8) || 0);
const P = loadPipeline(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
const num = s => { const m = String(s ?? '').match(/\d[\d.,]*/g); if (!m) return null; let t = m.at(-1).replace(/[.,]$/, ''); const d = t.match(/[.,](\d{1,2})$/);
  t = d ? t.slice(0, -d[0].length).replace(/[.,]/g, '') + '.' + d[1] : t.replace(/[.,]/g, ''); return Math.round(parseFloat(t) * 100) / 100; };
const bbox = (xs, ys) => ({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
const sets = {};
const wr = `${dir}/menu-ocr/code/data/wildreceipt`;
for (const split of ['train', 'test']) if (existsSync(`${wr}/${split}.txt`)) sets['WildReceipt ' + split] = readFileSync(`${wr}/${split}.txt`, 'utf8').trim().split('\n').map(l => { const d = JSON.parse(l);
  const boxes = d.annotations.map(a => ({ text: a.text, confidence: 1, box: bbox(a.box.filter((_, i) => i % 2 === 0), a.box.filter((_, i) => i % 2 === 1)), label: a.label }));
  const lab = k => boxes.filter(b => b.label === k), vals = k => lab(k).map(b => num(b.text)).filter(v => v != null);
  return { id: d.file_name, boxes, items: lab(15).map(b => num(b.text)), total: vals(23) }; });
const cd = `${dir}/cord/data/CORD`;
if (existsSync(cd)) sets.CORD = ['train', 'validation', 'test'].flatMap(sp => readdirSync(`${cd}/${sp}/json`).map(f => { const g = JSON.parse(JSON.parse(readFileSync(`${cd}/${sp}/json/${f}`, 'utf8')).ground_truth);
  const boxes = g.valid_line.flatMap(v => v.words.map(w => ({ text: w.text, confidence: 1, box: bbox([w.quad.x1, w.quad.x2, w.quad.x3, w.quad.x4], [w.quad.y1, w.quad.y2, w.quad.y3, w.quad.y4]) })));
  const menu = [g.gt_parse.menu || []].flat(), tt = [g.gt_parse.total || {}].flat()[0];
  return { id: `${sp}/${f}`, boxes, items: menu.filter(m => m.price).map(m => num(m.price)), total: [tt.total_price].flat().map(num).filter(v => v != null) }; }));
if (!Object.keys(sets).length) { console.error('没找到数据，先按文件开头的说明下载'); process.exit(1); }
const c = x => Math.round((+x || 0) * 100);
for (const [name, data] of Object.entries(sets)) {
  let tot = 0, totN = 0, tp = 0, fp = 0, fn = 0, exact = 0, exN = 0; const fails = [];
  for (const rec of data) {
    const rows = P.rowsFromBoxes(rec.boxes), pr = P.parsePhoto(rows);
    const r = P.postProcess({ receipts: P.buildReceipts(pr.items.length || pr.total ? [{ idx: 1, raw: rows, ...pr }] : []) }).receipts[0];
    const got = r ? r.items.filter(i => i.checked).map(i => c(i.line_total - (i.discount || 0))).filter(Boolean) : [];
    const want = rec.items.filter(Boolean).map(c), pool = [...want]; let m = 0;
    for (const g of got) { const k = pool.indexOf(g); if (k >= 0) { pool.splice(k, 1); m++; } }
    tp += m; fp += got.length - m; fn += want.length - m;
    const ok = rec.total.length ? rec.total.some(t => c(t) === c(r?.total)) : null;
    if (ok !== null) { totN++; if (ok) tot++; }
    if (want.length && ok !== null) { exN++; if (ok && m === want.length && m === got.length) exact++; else fails.push({ id: rec.id, want: want.map(x => x / 100), got: got.map(x => x / 100), total: [rec.total, r?.total], rows: rows.map(x => x.text) }); }
  }
  const pr = tp / (tp + fp), rc = tp / (tp + fn), f = x => (100 * x).toFixed(1) + '%';
  console.log(`${name}：${data.length} 张 | 合计对 ${f(tot / totN)} | 商品金额 准确率 ${f(pr)} 召回 ${f(rc)} | 整张全对 ${f(exact / exN)}`);
  for (const x of fails.slice(0, showFails)) console.log(JSON.stringify(x));
}
