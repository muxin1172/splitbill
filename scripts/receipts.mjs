// 小票测试集：把页面里“识别原文 → 商品清单”这条整理流水线拿出来，逐张对照真值
// 单独运行 node scripts/receipts.mjs 可看每张小票的结果
import { readFileSync, readdirSync } from 'node:fs';
const dir = new URL('./fixtures/receipts/', import.meta.url);
const BLOCKS = ['test:rowsFromBoxes', 'test:reconcileOrderDisc', 'test:parsePhoto', 'test:mergeGroup', 'pipe:build', 'pipe:norm', 'test:checkDiscounts', 'pipe:post'];
export function loadPipeline(html) {
  const code = BLOCKS.map(b => {
    const m = html.match(new RegExp(`// <${b}>([\\s\\S]*?)// </${b.startsWith('pipe') ? 'pipe' : 'test'}>`));
    if (!m) throw new Error(`找不到 ${b} 代码块，请保留它前后的标记`);
    return m[1];
  }).join('\n');
  return new Function(code + '\nreturn {parsePhoto,buildReceipts,postProcess,rowsFromBoxes};')();
}
const c = x => Math.round((Number(x) || 0) * 100);
const nk = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// 名字允许 OCR 错一两个字：期望名字和实际名字开头一段的双字相似度 ≥ 0.5
const grams = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) || 0) + 1); return m; };
function nameLike(exp, got) { const a = nk(exp), b = nk(got).slice(0, a.length + 2); if (nk(got).includes(a)) return true; const A = grams(a), B = grams(b); let i = 0, t = 0; for (const [k, v] of A) { i += Math.min(v, B.get(k) || 0); t += v; } for (const v of B.values()) t += v; return t > 0 && 2 * i / t >= .5; }
export function runOne(P, fx) {
  // photos：每张照片识别出的文字行；boxes：识别模型给的原始文字框（连同按坐标拼行一起测）
  const photos = fx.boxes ? fx.boxes.map(b => P.rowsFromBoxes(b)) : fx.photos.map(lines => lines.map(text => ({ text, conf: 95 })));
  const results = photos.map((rows, i) => ({ idx: i + 1, raw: rows, ...P.parsePhoto(rows) }));
  const data = P.postProcess({ currency: '', warnings: [], receipts: P.buildReceipts(results.filter(r => r.items.length || r.total)) });
  const errs = [], r = data.receipts[0];
  if (data.receipts.length !== 1) errs.push(`应合并成 1 张小票，实际 ${data.receipts.length} 张`);
  if (!r) return { errs, got: [] };
  const got = r.items.filter(i => i.checked);
  const exp = fx.expect.items;
  const show = got.map(i => `${i.flag ? '⚑' : ''}${i.name}×${i.qty} ${(+i.line_total).toFixed(2)}${i.discount ? ' -' + (+i.discount).toFixed(2) : ''}`);
  const same = (g, [n, q, t, d = 0]) => g && g.qty === q && c(g.line_total) === c(t) && c(g.discount) === c(d) && (!n || nameLike(n, g.name));
  if (got.length !== exp.length || !exp.every((e, k) => same(got[k], e))) errs.push(`商品应为 ${JSON.stringify(exp)}\n    实际 ${JSON.stringify(show)}`);
  if (fx.expect.flagged) { const f = got.map((g, k) => g.flag ? k : -1).filter(k => k >= 0); if (JSON.stringify(f) !== JSON.stringify(fx.expect.flagged)) errs.push(`应标出第 ${fx.expect.flagged.map(k => k + 1)} 行，实际标出 ${f.map(k => k + 1)}`); }
  if (fx.expect.taxable) { const t = got.map((g, k) => g.taxable ? k : -1).filter(k => k >= 0); if (JSON.stringify(t) !== JSON.stringify(fx.expect.taxable)) errs.push(`应税商品应为第 ${fx.expect.taxable.map(k => k + 1)} 行，实际第 ${t.map(k => k + 1)} 行（按“税 on $X”的应税金额找唯一一组商品）`); }
  for (const [k, rk] of [['subtotal', 'subtotal'], ['tax', 'tax'], ['service', 'service_charge'], ['total', 'total'], ['order_discount', 'order_discount']])
    if (k in fx.expect && c(r[rk]) !== c(fx.expect[k])) errs.push(`${k} 应为 ${fx.expect[k]}，实际 ${r[rk]}`);
  return { errs, got: show, r };
}
export function runCorpus(html) {
  const P = loadPipeline(html), out = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const fx = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    let res; try { res = runOne(P, fx); } catch (e) { res = { errs: ['出错：' + e.message] }; }
    if (res.errs.length) out.push(`小票测试集 ${f}（${fx.about}）：\n    ${res.errs.join('\n    ')}`);
  }
  return out;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const P = loadPipeline(html); let pass = 0, n = 0;
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const fx = JSON.parse(readFileSync(new URL(f, dir), 'utf8')); n++;
    let res; try { res = runOne(P, fx); } catch (e) { res = { errs: ['出错：' + e.stack] }; }
    if (!res.errs.length) pass++;
    console.log(`${res.errs.length ? '✗' : '✓'} ${f}${res.errs.length ? '\n    ' + res.errs.join('\n    ') : ''}`);
  }
  console.log(`${pass}/${n} 张通过`);
}
