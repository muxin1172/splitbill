// 手机上手动加菜、改价格、优惠/税、删除都要一次点中（以前输入框失去焦点时整列表重画，把刚点的按钮换掉，点了没反应）
// 用法：npm i playwright-core && node scripts/ui-check.mjs（需要本机 Chrome，GitHub Actions 自带）
import { chromium, devices } from 'playwright-core';

const page = new URL('../index.html', import.meta.url);
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const p = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
let failed = false;
const ok = (name, v) => { console.log((v ? '✓ ' : '✗ ') + name); if (!v) failed = true; };
p.on('pageerror', e => ok('页面报错：' + e.message, false));
await p.goto(page.href);
await p.tap('#add-item'); await p.keyboard.type('炒饭');
await p.tap('[data-field="price"]'); await p.waitForTimeout(50);
ok('输完名字直接点单价，单价框能拿到焦点', await p.evaluate(() => document.activeElement?.dataset?.field === 'price'));
await p.keyboard.type('12.5'); await p.waitForTimeout(50);
ok('输入单价时金额实时更新', (await p.textContent('.amt')).includes('12.50'));
await p.tap('[data-more]'); await p.waitForTimeout(50);
ok('改完单价直接点“优惠 / 税”能展开', await p.locator('.extra').count() === 1);
await p.tap('[data-field="disc"]'); await p.keyboard.type('2');
await p.tap('[data-field="taxable"]'); await p.waitForTimeout(50);
ok('单品优惠生效、能勾“应税”', (await p.textContent('.amt')).includes('10.50') && await p.isChecked('[data-field="taxable"]'));
await p.tap('[data-field="qty"]'); await p.keyboard.type('2');
await p.tap('[data-del]'); await p.waitForTimeout(50);
ok('改完数量直接点删除能删掉', await p.locator('.item').count() === 0);
await p.tap('#add-item'); await p.tap('.dp'); await p.waitForTimeout(50);
await p.tap('#add-item'); await p.waitForTimeout(50);
ok('快速分配模式下添加商品会退出分配模式（否则新商品没法编辑）', await p.locator('.paint-banner').count() === 0);
await p.tap('.item:last-child [data-field="price"]'); await p.keyboard.type('5');
await p.tap('.item:last-child [data-del]'); await p.waitForTimeout(50);
ok('新加的商品能删', await p.locator('.item').count() === 1);
await p.tap('[data-pname]'); await p.keyboard.press('End'); await p.keyboard.type('A');
await p.tap('#add-person'); await p.waitForTimeout(800);
ok('改完成员名字直接点“添加”有效', await p.locator('.pchip').count() === 3);
await b.close();
if (failed) { console.error('手机操作检查没通过：编辑输入框后不要立刻重画整个列表，用 patchItems / afterTap'); process.exit(1); }
console.log('✓ 手机操作检查通过');
