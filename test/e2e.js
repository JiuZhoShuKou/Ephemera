'use strict';
// 界面端到端测试：真实启动程序 + 模拟源，走一遍主要流程并截图
const path = require('path');
const fs = require('fs');
const os = require('os');
process.env.EPHEMERA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-e2e-'));
process.env.MOCK_PORT = '18080';
const { app, BrowserWindow } = require('electron');
require('./mock-server');
const rec = require('../src/main/rec');
const BASE = 'http://127.0.0.1:18080';
process.env.EPHEMERA_SSDP = '127.0.0.1:18090';
process.env.EPHEMERA_MUSEUM_DOUBAN = BASE + '/douban';
process.env.EPHEMERA_MUSEUM_360 = BASE + '/qh';
process.env.EPHEMERA_MUSEUM_QUARK = BASE + '/quark';
process.env.EPHEMERA_MUSEUM_BAIDU = BASE + '/baidu';
process.env.EPHEMERA_MUSEUM_DOUBAN_WEB = BASE + '/dbweb';
process.env.EPHEMERA_MUSEUM_FROM = '1980';
process.env.EPHEMERA_MUSEUM_GAP = '5';
process.env.EPHEMERA_CLIP_SECS = '6'; // 测试用的视频只有 12 秒，把「提示短片」的门槛调低
const YEAR = new Date().getFullYear();
// 弹幕接口在测试环境不可达，这里换成本地假数据
rec.barrage = async () => Array.from({ length: 40 }, (_, i) => ({ time: 0.3 + i * 0.25, text: ['前排', '好看', '这段配乐绝了', '镜头真美', '终于等到这一集'][i % 5], mode: 'scroll', color: ['#ffffff', '#ffd166', '#7bdcff'][i % 3] }));
require('../src/main/main.js');

const OUT = process.env.E2E_OUT || path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mainWin = () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'));
const js = (code) => mainWin().webContents.executeJavaScript(code).catch((e) => { throw new Error(e.message + ' ← ' + code.slice(0, 160)); });
const inv = async (name, ...args) => { const r = await js(`window.ephemera.invoke(${JSON.stringify(name)}, ...${JSON.stringify(args)}).then(r => ({ok:true, r}), e => ({ok:false, e: e.message}))`); if (!r.ok) throw new Error(r.e); return r.r; };
// 无显卡环境下合成较慢，多等一会儿，免得截到过渡动画的中间帧
const shot = async (name, clean) => { if (clean) await waitFor(`!document.querySelector('.toast')`, 9000); await sleep(1100); fs.writeFileSync(path.join(OUT, name + '.png'), (await mainWin().webContents.capturePage()).toPNG()); };
const click = (sel, idx = 0) => js(`(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${idx}]; if (!e) return false; e.click(); return true; })()`);
const clickText = (sel, text) => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.click(); return true; })()`);
const count = (sel) => js(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
// 条件里用到的元素可能还没渲染出来，取不到就当作还没满足，继续等
const waitFor = async (code, ms = 12000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(`(async () => { try { return !!(await (${code})); } catch (e) { return false; } })()`)) return true; await sleep(250); } return false; };
const nav = (name) => clickText('.tabs .seg-item', name);
const videoTime = (sel = 'video') => js(`(document.querySelector(${JSON.stringify(sel)})||{}).currentTime || 0`);

app.whenReady().then(async () => {
  for (let i = 0; i < 60 && !(mainWin() && !mainWin().webContents.isLoading()); i++) await sleep(200);
  await sleep(1200);
  const errors = [];
  mainWin().webContents.on('console-message', (e) => { if (e.level === 'error' || /error/i.test(String(e.level))) errors.push(e.message + ' @' + String(e.sourceId || '').split('/').pop() + ':' + e.lineNumber); });
  try {
    console.log('# 首次启动');
    ok(await count('.scrim') === 1, '显示使用须知');
    await shot('01-disclaimer');
    await clickText('.sheet-foot .btn', '同意并继续');
    await sleep(600);
    ok(await waitFor(`!!document.querySelector('.sources')`), '没有源时进入源管理页');
    await shot('02-sources-empty');
    await click('.add-btn');
    ok(await waitFor(`!!document.querySelector('.sheet-body .link input')`), '打开「添加源」窗口');
    const typeUrl = async (u) => { await waitFor(`!!document.querySelector('.sheet-body .link input')`); return js(`(() => { const i = document.querySelector('.sheet-body .link input'); i.value = ${JSON.stringify(u)}; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`); };
    await typeUrl(BASE + '/depot.json');
    ok(await waitFor(`document.querySelectorAll('.res .item').length === 2`), '多仓：列出两个仓库');
    await click('.res .item', 0);
    ok(await waitFor(`document.querySelectorAll('.src').length === 13 && ![...document.querySelectorAll('.src')].some(e => e.textContent.includes('Jar爬虫'))`), '导入后源管理页出现 13 张卡片，跑不了的 Jar 源没有进来');
    ok(await waitFor(`[...document.querySelectorAll('.res')].some(e => /13 个影视源；另有 1 个安卓 Jar 源电脑上跑不了，没有导入/.test(e.textContent))`), '导入结果里说明清掉了几个 Jar 源');
    ok(await waitFor(`/13 个影视源，13 个已启用，\\d+ 个失效/.test(document.querySelector('.sources .head .muted').textContent)`), '统计：13 个影视源，13 个已启用，外加失效数量');
    await typeUrl(BASE + '/es/spider.js');
    ok(await waitFor(`[...document.querySelectorAll('.res')].some(e => /已添加 JS 源.*检测可用/.test(e.textContent))`, 20000), '粘贴 JS 链接：自动识别、部署并检测可用');
    const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-e2e-pack-'));
    fs.mkdirSync(path.join(pack, '规则', '子目录'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'fixtures/rules/test.js'), path.join(pack, '规则', '子目录', '本地规则.js'));
    fs.copyFileSync(path.join(__dirname, 'fixtures/cat/spider.js'), path.join(pack, '猫爬虫.js'));
    fs.writeFileSync(path.join(pack, '说明.txt'), '说明');
    await typeUrl(pack);
    ok(await waitFor(`[...document.querySelectorAll('.res')].some(e => /扫描了 3 个文件，部署了 2 个影视源/.test(e.textContent)) && document.querySelectorAll('.res .details > div').length === 2`, 20000), '填一个文件夹路径：扫描子文件夹并按类型部署');
    await sleep(1800);
    await shot('03-add-source');
    await click('.sheet-head .btn');
    ok(await waitFor(`document.querySelectorAll('.src').length === 16`), '新加的源都出现在卡片里');
    await waitFor(`[...document.querySelectorAll('.src')].some(e => e.textContent.includes('测试XML'))`);
    await js(`[...document.querySelectorAll('.src')].find(e => e.textContent.includes('测试XML')).querySelector('.sw input').click()`);
    ok(await waitFor(`document.querySelector('.sources .head .muted').textContent.includes('15 个已启用') && [...document.querySelectorAll('.src')].find(e => e.textContent.includes('测试XML')).classList.contains('off')`), '关掉一个源：卡片变暗，启用数减一');
    await sleep(500);
    await shot('03b-sources');
    await waitFor(`[...document.querySelectorAll('.src')].some(e => e.textContent.includes('测试XML'))`);
    await js(`[...document.querySelectorAll('.src')].find(e => e.textContent.includes('测试XML')).querySelector('.sw input').click()`);
    ok(await waitFor(`document.querySelector('.sources .head .muted').textContent.includes('16 个已启用')`), '重新打开');
    await clickText('.sources .head .seg-item', '解析源');
    ok(await waitFor(`document.querySelectorAll('.row-src').length === 5`), '解析源列表');
    await clickText('.sources .head .seg-item', '影视源');

    console.log('# 批量删除 / 删除失效');
    await inv('lib.save', 'site', { name: '多余的源甲', kind: 'cms', api: BASE + '/cms/json?x=1' });
    await inv('lib.save', 'site', { name: '多余的源乙', kind: 'cms', api: BASE + '/cms/json?x=2' });
    await inv('lib.save', 'site', { name: '坏掉的源', kind: 'cms', api: BASE + '/gone/api' });
    await clickText('.sources .head .seg-item', '解析源');
    await clickText('.sources .head .seg-item', '影视源');
    ok(await waitFor(`document.querySelectorAll('.src').length === 19`), '又加了三个源');
    // 后台更新片库时连不上的源：不用手动检测，头上的失效数量和卡片上都标出来
    ok(await waitFor(`/1 个失效/.test(document.querySelector('.sources .head .muted').textContent)`, 40000), '源管理头上显示失效数量：' + await js(`document.querySelector('.sources .head .muted').textContent`));
    ok(await waitFor(`[...document.querySelectorAll('.src')].find(e => e.textContent.includes('坏掉的源')).textContent.includes('失效')`, 8000), '失效的源卡片上标出来');
    await click('.pick-mode');
    for (const n of ['多余的源甲', '多余的源乙']) await js(`[...document.querySelectorAll('.src')].find(e => e.textContent.includes(${JSON.stringify(n)})).click()`);
    ok(await waitFor(`document.querySelector('.bar-row .muted').textContent.includes('已选 2 个') && document.querySelectorAll('.src.picked').length === 2`), '批量管理：点卡片选中两个');
    await sleep(500);
    await shot('03c-batch-select');
    await click('.pick-del');
    ok(await waitFor(`document.querySelector('.confirm-del') && document.querySelector('.confirm-del').textContent.includes('删除 2 个') && document.querySelectorAll('.names .row').length === 2`), '删除前列出要删的源，等确认');
    await click('.confirm-del');
    ok(await waitFor(`document.querySelectorAll('.src').length === 17 && !document.querySelector('.pick-done')`), '批量删除后剩 17 个，退出批量管理');
    await click('.purge');
    ok(await waitFor(`document.querySelector('.names') && document.querySelector('.names').textContent.includes('坏掉的源') && document.querySelector('.confirm-del').textContent.includes('删除 1 个')`, 60000), '删除失效：把连不上的再确认一遍，列出来等确认');
    await sleep(500);
    await shot('03d-purge');
    await click('.confirm-del');
    ok(await waitFor(`document.querySelectorAll('.src').length === 16 && ![...document.querySelectorAll('.src')].some(e => /坏掉的源/.test(e.textContent))`), '失效的源删掉了，剩 16 个');
    ok(await waitFor(`/0 个失效/.test(document.querySelector('.sources .head .muted').textContent)`, 8000), '失效数量跟着变回 0');

    console.log('# 影视');
    ok((await inv('settings.get')).theme === 'auto' && await js(`document.documentElement.dataset.theme === (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')`), '默认外观跟随系统');
    // 后面的截图照旧用深色看
    await inv('settings.set', { theme: 'dark' });
    ok(await waitFor(`document.documentElement.dataset.theme === 'dark'`, 4000), '换成深色');
    await nav('影视');
    ok(await waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 30`, 40000), '片库：各个源的内容汇总成一份，' + await count('.film .grid .vcard') + ' 部');
    ok(await js(`document.querySelector('.site-btn').textContent.trim()`) === '全部站点', '左上角默认是「全部站点」');
    ok(await waitFor(`!!document.querySelector('.hero-title') && document.querySelector('.hero-play').textContent.trim() === '播放'`), '还没看过东西时大屏放最新的片子');
    ok(await js(`!document.querySelector('.hero-meta .box')`), '大屏上不带片源自己写的 VIP、预告这类备注');
    // 首页两栏读的是同步来的榜单（和源里有什么无关）：源里没有的片子也在，能播的带标记；还没播的不推
    ok(await waitFor(`document.querySelectorAll('.hot .vcard').length >= 12 && document.querySelectorAll('.hot .mark.can').length >= 3 && [...document.querySelectorAll('.hot .vcard')].some(e => !e.querySelector('.mark.can'))`, 30000), '热播：同步来的榜单 ' + await count('.hot .vcard') + ' 部，其中 ' + await count('.hot .mark.can') + ' 部你的源里能播');
    ok(await count('.fresh .vcard') >= 6 && await js(`[...document.querySelectorAll('.fresh .vcard .name')].every(e => e.textContent !== '还没播的剧')`), '最近新剧 ' + await count('.fresh .vcard') + ' 部，还没播的不在里面');
    ok(!(await count('.top10, .hot .num')) && await js(`!/霸总|战神|赘婿/.test(document.querySelector('.fresh').textContent + document.querySelector('.hot').textContent)`), '热播不带序号，两栏里都没有短剧');
    ok(await js(`[...document.querySelectorAll('.fresh .badge, .hot .badge')].some(e => /更新至\\d+集/.test(e.textContent))`), '卡片上带着更新到第几集');
    // 翻页的小圆钮：平时不出现，指针在片单中间也不出现；移到片单的那一端才浮出来
    await js(`document.querySelector('.hot').scrollIntoView({ block: 'center' })`);
    await sleep(1200);
    const rb = await js(`(() => { const r = document.querySelector('.hot .rail').getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), y: Math.round(r.top + 120) }; })()`);
    const moveTo = async (x, y) => { mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: x - 4, y }); mainWin().webContents.sendInputEvent({ type: 'mouseMove', x, y }); await sleep(500); };
    const navLook = (side) => js(`(() => { const n = document.querySelector('.hot .rail-nav.${side}'); const c = getComputedStyle(n); return { show: n.classList.contains('show'), can: n.classList.contains('can'), op: Number(c.opacity), w: Math.round(n.getBoundingClientRect().width), round: c.borderRadius, blur: c.backdropFilter }; })()`);
    await moveTo(5, 500);
    let nv = await navLook('next');
    ok(nv.can && !nv.show && nv.op === 0, '翻页按钮平时不出现');
    await moveTo(Math.round((rb.l + rb.r) / 2), rb.y);
    nv = await navLook('next');
    ok(!nv.show && nv.op === 0, '指针在片单中间时也不出现');
    await moveTo(rb.r - 70, rb.y);
    ok(await waitFor(`Number(getComputedStyle(document.querySelector('.hot .rail-nav.next')).opacity) > 0.95`, 4000), '指针移到片单右端：右边的按钮浮出来');
    nv = await navLook('next');
    const pv = await navLook('prev');
    ok(nv.show && nv.w === 38 && nv.round === '50%' && /blur/.test(nv.blur) && !pv.show && pv.op === 0, `是一枚小的玻璃圆钮（${nv.w}px），左边还没法往回翻所以不出现`);
    await sleep(300);
    await shot('04e-rail-arrows');
    await click('.hot .rail-nav.next');
    ok(await waitFor(`document.querySelector('.hot .rail-box').scrollLeft > 100`, 4000), '点一下往后翻一页');
    await moveTo(rb.l + 70, rb.y);
    ok(await waitFor(`document.querySelector('.hot .rail-nav.prev').classList.contains('show') && !document.querySelector('.hot .rail-nav.next').classList.contains('show')`, 4000), '翻过以后指针移到左端：左边的按钮出现，右边的收回去');
    await moveTo(5, 500);
    await js(`document.querySelector('.hot .rail-box').scrollLeft = 0`);
    await sleep(500);
    await js(`[...document.querySelectorAll('.hot .vcard')].find(e => !e.querySelector('.mark.can')).querySelector('.poster').click()`);
    ok(await waitFor(`[...document.querySelectorAll('.toast')].some(e => e.textContent.includes('暂无片源'))`, 25000) && !(await js(`!!document.querySelector('.play-head')`)), '点榜单里一部源里没有的：提示暂无片源');
    await waitFor(`!document.querySelector('.toast')`, 9000);
    await js(`document.querySelector('.film').scrollTop = 0`);
    await waitFor(`document.querySelector('.film').scrollTop === 0 && document.querySelector('.topbar').classList.contains('clear')`, 6000);
    ok(await js(`!/豆瓣|百度|夸克|云合|热榜/.test(document.querySelector('.film').textContent)`), '首页没有豆瓣、百度、夸克这些榜单来源');
    ok(await js(`[...document.querySelectorAll('.lib-head .mode .seg-item')].map(e => e.textContent.trim()).join('|') === '剧集博物馆|片库' && document.querySelector('.lib-head .mode .seg-item.on').textContent.trim() === '剧集博物馆' && !!document.querySelector('.museum-grid')`), '首页默认展示剧集博物馆，排在片库前面');
    await clickText('.lib-head .mode .seg-item', '片库');
    await waitFor(`document.querySelectorAll('.film .grid:not(.museum-grid) .vcard').length >= 10 && !document.querySelector('.museum-grid')`);
    await sleep(600); // 片库正在后台更新，等这一屏稳下来再数（换内容时盖在上面的那张旧画面不算）
    await waitFor(`(() => { const names = [...document.querySelectorAll('.film .grid:not(.museum-grid):not(.grid-ghost .grid) .vcard .name')].map(e => e.textContent); return new Set(names).size === names.length; })()`, 12000);
    ok(await js(`(() => { const names = [...document.querySelectorAll('.film .grid:not(.museum-grid):not(.grid-ghost .grid) .vcard .name')].map(e => e.textContent); return new Set(names).size === names.length; })()`), '同一部片子只出现一次：' + await js(`(() => { const names = [...document.querySelectorAll('.film .grid:not(.museum-grid):not(.grid-ghost .grid) .vcard .name')].map(e => e.textContent); return names.filter((n, i) => names.indexOf(n) !== i).join(',') || '没有重复'; })()`));
    ok(await js(`!/霸总|战神|赘婿/.test(document.querySelector('.film').textContent)`), '源里的短剧不出现在首页');
    ok(await js(`document.querySelector('.topbar').classList.contains('clear')`), '大图在顶部时顶栏透明');
    ok(await js(`(() => { const h = document.querySelector('.hero').getBoundingClientRect(); const f = document.querySelector('.film'); return Math.round(h.right) === window.innerWidth && f.offsetWidth === f.clientWidth; })()`), '大图铺到窗口最右边，整页不再让出滚动条的那条槽');
    await waitFor(`document.querySelectorAll('.film .vcard img.in').length >= 12`, 8000);
    await sleep(700);
    await shot('04-film-first', true);
    await js(`document.querySelector('.film').scrollTop = 1500`);
    ok(await waitFor(`document.querySelector('.subbar').classList.contains('pinned') && !document.querySelector('.topbar').classList.contains('clear')`), '向下滚动后站点和类型栏吸顶');
    ok(await waitFor(`(() => { const b = document.querySelector('.vbar'); const t = b && b.querySelector('i'); return !!t && b.classList.contains('show') && /translateY\\((\\d+)/.test(t.style.transform) && +RegExp.$1 > 20 && parseFloat(t.style.height) >= 36 && b.getBoundingClientRect().right === window.innerWidth; })()`, 3000), '滚动时右边浮出一根细滚动条，位置跟着走');
    await shot('04b-film-scrolled');
    {
      const r = await js(`(() => { const b = document.querySelector('.vbar').getBoundingClientRect(); return { x: Math.round(b.left + 9), y: Math.round(b.top + b.height - 30) }; })()`);
      mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: r.x, y: r.y });
      mainWin().webContents.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1 });
      mainWin().webContents.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1 });
      await sleep(400);
      ok(await js(`(() => { const f = document.querySelector('.film'); return f.scrollTop > f.scrollHeight - f.clientHeight - 200; })()`), '点滚动条的槽：跳到点的位置（拖着它也能滚）');
    }
    await js(`document.querySelector('.film').scrollTop = 0`);
    await clickText('.film .types .seg-item', '电视剧');
    ok(await waitFor(`document.querySelector('.lib-head .h2').textContent === '电视剧' && document.querySelector('.hero').offsetParent === null && document.querySelector('.fresh').offsetParent === null && document.querySelectorAll('.film .grid .vcard').length >= 10`), '按类型检索：电视剧（大图和榜单收起来了）');
    await clickText('.filters .area .chips > .chip', '日本');
    ok(await waitFor(`document.querySelector('.lib-head .h2').textContent === '日本 · 电视剧' && document.querySelectorAll('.film .grid .vcard').length >= 1 && [...document.querySelectorAll('.film .grid .vcard .sub')].every(e => e.textContent.includes('日本'))`), '再加地区：日本');
    ok(await js(`(() => { const a = [...document.querySelectorAll('.filters .area .chips > .chip')].map(e => e.textContent.trim()); return a.includes('港澳台') && !a.includes('台湾'); })()`), '地区里「台湾」改成了「港澳台」');
    await clickText('.filters .area .chips > .chip', '港澳台');
    ok(await waitFor(`document.querySelector('.lib-head .h2').textContent === '港澳台 · 电视剧' && [...document.querySelectorAll('.film .grid .vcard .sub')].every(e => /台湾|香港|澳门/.test(e.textContent))`), '按港澳台检索');
    await clickText('.filters .area .chips > .chip', '全部');
    ok(await js(`(() => { const rows = [...document.querySelectorAll('.filters .frow .flabel')].map(e => e.textContent); const g = [...document.querySelectorAll('.filters .genre .chips > .chip')].map(e => e.textContent.trim()); return rows.join() === '类型,地区,年份' && g[0] === '全部' && g[g.length - 1] === '其他' && g.includes('古装') && g.includes('悬疑') && !g.includes('西部') && !g.includes('脱口秀') && !g.includes('儿童'); })()`), '检索多了一行「类型」，排在地区、年份前面；电视剧给的是电视剧常见的那几种，没有「儿童」，片库末尾多一个「其他」');
    await clickText('.filters .genre .chips > .chip', '悬疑');
    ok(await waitFor(`document.querySelector('.lib-head .h2').textContent === '悬疑 · 电视剧' && document.querySelectorAll('.film .grid .vcard').length >= 1`), '按类型检索：悬疑电视剧');
    ok((await inv('catalog.query', { type: 'tv', genre: '悬疑', size: 100 })).list.every((v) => v.genres.includes('悬疑')), '筛出来的都是悬疑');
    await sleep(500);
    await shot('04c-film-genre');
    await clickText('.filters .genre .chips > .chip', '其他');
    ok(await waitFor(`document.querySelector('.lib-head .h2').textContent === '其他类型 · 电视剧'`), '选「其他」：标题写着其他类型');
    {
      const none = await inv('catalog.query', { genre: '其他', size: 120 });
      const all = await inv('catalog.query', { size: 1 });
      ok(none.total >= 1 && none.list.every((v) => !v.genres.length) && none.total < all.total, `「其他」里是没有类型讯息的片子：${none.total} 部`);
    }
    await clickText('.lib-head .mode .seg-item', '剧集博物馆');
    ok(await waitFor(`(() => { const g = [...document.querySelectorAll('.filters .genre .chips > .chip')].map(e => e.textContent.trim()); return !g.includes('其他') && document.querySelector('.filters .genre .chips > .chip.on').textContent.trim() === '全部'; })()`), '切到剧集博物馆：没有「其他」（博物馆的片子都有类型），选着的「其他」回到全部');
    await clickText('.lib-head .mode .seg-item', '片库');
    await waitFor(`[...document.querySelectorAll('.filters .genre .chips > .chip')].some(e => e.textContent.trim() === '其他')`);
    await clickText('.filters .genre .chips > .chip', '古装');
    await clickText('.film .types .seg-item', '综艺');
    ok(await waitFor(`(() => { const g = [...document.querySelectorAll('.filters .genre .chips > .chip')].map(e => e.textContent.trim()); return g.includes('真人秀') && g.includes('脱口秀') && !g.includes('古装') && document.querySelector('.filters .genre .chips > .chip.on').textContent.trim() === '全部' && document.querySelector('.lib-head .h2').textContent === '综艺'; })()`), '换成综艺：类型换成综艺那一套（真人秀、脱口秀…），综艺里没有的「古装」自动回到全部');
    await clickText('.film .types .seg-item', '电视剧');
    await waitFor(`document.querySelector('.lib-head .h2').textContent === '电视剧'`);
    await clickText('.filters .year .chips > .chip', String(YEAR - 1));
    ok(await waitFor(`document.querySelector('.lib-head .h2').textContent === '${YEAR - 1} 年 · 电视剧' && document.querySelectorAll('.film .grid .vcard').length >= 1 && [...document.querySelectorAll('.film .grid .vcard .sub')].every(e => e.textContent.includes('${YEAR - 1}'))`), '再加年份：' + (YEAR - 1));
    await sleep(600);
    await shot('04c-film-filter', true);
    ok(await waitFor(`!!document.querySelector('.tail .faint')`, 90000), '翻到头：再往更早的内容里找过一轮才显示到底');
    ok(await js(`(() => { const t = [...document.querySelectorAll('.filters .year .chips > .chip')].map(e => e.textContent.trim()); return t.includes('2010') && t.includes('2000 年代') && t.includes('90 年代') && t.includes('更早') && !!document.querySelector('.year-input input'); })()`), '年份一直列到 2010 年，再往前按年代，另有输入框');
    await js(`(() => { const i = document.querySelector('.year-input input'); i.focus(); i.value = '2005'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    ok(await waitFor(`document.querySelector('.chip.custom') && document.querySelector('.chip.custom').textContent.trim() === '2005' && document.querySelector('.lib-head .h2').textContent === '2005 年 · 电视剧'`), '输入 2005 回车：按这一年检索');
    await sleep(500);
    await shot('04d-film-year-input');
    await click('.chip.custom');
    await clickText('.film .types .seg-item', '全部');
    ok(await waitFor(`!!document.querySelector('.hero') && document.querySelector('.lib-head .h2').textContent === '片库'`), '清掉条件回到首页');
    await click('.site-btn');
    ok(await waitFor(`!!document.querySelector('.popover .all-sites.on')`), '站点列表第一项是「全部站点」');
    await sleep(500);
    await shot('05-site-switcher');
    await clickText('.popover .item', '测试XML');
    ok(await waitFor(`document.querySelector('.site-btn').textContent.includes('测试XML') && document.querySelector('.lib-head').textContent.includes('37 部') && document.querySelector('.hero').offsetParent === null`), '只看一个站点：测试XML 的 37 部');
    await click('.site-btn');
    await waitFor(`!!document.querySelector('.popover .all-sites')`);
    await click('.popover .all-sites');
    ok(await waitFor(`document.querySelector('.site-btn').textContent.trim() === '全部站点' && !!document.querySelector('.hero')`), '切回全部站点');

    console.log('# 剧集博物馆');
    // 记下页面上出现过哪些过渡，免得动画放完了才去看
    await js(`(() => { window.__tr = []; const note = (el) => { const c = el && typeof el.className === 'string' ? el.className : ''; const m = c.match(/over-enter-active|over-leave-active|view-in|(?:^| )vt(?: |$)/); if (m) window.__tr.push(m[0]); }; const mo = new MutationObserver((ms) => { for (const m of ms) { note(m.target); m.addedNodes.forEach(note); } }); mo.observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true }); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); })()`);
    ok(!(await count('.museum-rail')) && await js(`[...document.querySelectorAll('.lib-head .mode .seg-item')].map(e => e.textContent.trim()).join('|')`) === '剧集博物馆|片库', '首页没有另外一栏博物馆，只留剧集博物馆和片库的切换');
    const tm = Date.now();
    await clickText('.lib-head .mode .seg-item', '剧集博物馆');
    ok(await waitFor(`document.querySelectorAll('.museum-grid .vcard').length >= 30`, 8000), `切到博物馆：${await count('.museum-grid .vcard')} 部，${Date.now() - tm} 毫秒内就出来了（资料在本机）`);
    ok(await waitFor(`document.querySelectorAll('.museum-grid .mark.can').length >= 5`, 8000) && !(await count('.mark.ok')), '源里已经有的用一枚小的玻璃标记标出来，不再是绿色块');
    await js(`document.querySelector('.lib-head').scrollIntoView({ block: 'start' })`);
    await waitFor(`document.querySelectorAll('.museum-grid .vcard img.in').length >= 8`, 8000);
    await sleep(700);
    await shot('05b-museum');
    await clickText('.film .types .seg-item', '电视剧');
    ok(await waitFor(`!document.querySelector('.grid-ghost') && document.querySelectorAll('.museum-grid .vcard').length >= 8 && [...document.querySelectorAll('.museum-grid .vcard .name')].some(e => e.textContent === '星河旅店')`, 20000), '检索条件对博物馆同样管用');
    await js(`[...document.querySelectorAll('.museum-grid .vcard')].find(e => e.querySelector('.name').textContent === '星河旅店').querySelector('.poster').click()`);
    ok(await waitFor(`[...document.querySelectorAll('.toast')].some(e => e.textContent.includes('暂无片源'))`, 25000) && !(await js(`!!document.querySelector('.play-head')`)), '点一部源里没有的：提示暂无片源，不进播放页');
    await shot('05c-museum-no-source');
    ok(await js(`!document.querySelector('.toast .dot') && !document.querySelector('.toast i')`), '提示文字左边没有小圆点');
    await js(`[...document.querySelectorAll('.museum-grid .vcard')].find(e => e.querySelector('.mark.can')).querySelector('.poster').click()`);
    ok(await waitFor(`window.__tr.includes('over-enter-active')`, 3000), '点开一部片子：整页有浮上来的过渡');
    ok(await waitFor(`!!document.querySelector('.cover-btn')`, 25000), '点一部源里有的：转到片源，进入播放页');
    ok(await js(`!getComputedStyle(document.querySelector('.side .ep')).transitionProperty.includes('transform')`), '选集按钮按下不再缩放，字不会被挤变形');
    // 片源和选集那张卡片待在画面旁边：页面往下滑，它跟画面一起走，不停在屏幕上
    const sideGo = await js(`(async () => { const o = document.querySelector('.overlay.play'); const s = document.querySelector('.play .side'); const st = document.querySelector('.play .stagebox'); const gap = () => Math.round(s.getBoundingClientRect().top - st.getBoundingClientRect().top); const top0 = s.getBoundingClientRect().top; const g0 = gap(); const max = o.scrollHeight - o.clientHeight; const y = Math.min(max, 240); o.scrollTop = y; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); const moved = Math.round(top0 - s.getBoundingClientRect().top); const g1 = gap(); o.scrollTop = 0; return { max, y, moved, g0, g1, pos: getComputedStyle(s).position }; })()`);
    ok(sideGo.max >= 40 && sideGo.moved === sideGo.y && sideGo.g0 === sideGo.g1 && sideGo.pos !== 'sticky', `页面往下滑：片源和选集的卡片和画面一起滑走，不停在屏幕上跟着（页面滑了 ${sideGo.y}，卡片也走了 ${sideGo.moved}）`);
    await click('.play-head .btn');
    ok(await waitFor(`window.__tr.includes('over-leave-active')`, 3000), '点返回：整页有沉下去的过渡');
    ok(await waitFor(`!document.querySelector('.play-head')`, 4000), '过渡完以后播放页收起');
    await sleep(300);
    await clickText('.film .types .seg-item', '全部');
    await clickText('.lib-head .mode .seg-item', '片库');
    ok(await waitFor(`document.querySelectorAll('.film .grid:not(.museum-grid) .vcard').length >= 20`), '切回片库');
    await js(`document.querySelector('.film').scrollTop = 0`);

    console.log('# 搜索');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
    await sleep(200);
    ok(await js(`document.activeElement !== document.querySelector('.tools .search input') && !document.querySelector('.tools .search kbd') && document.querySelector('.tools .search input').placeholder.includes('演员')`), '搜索框没有快捷键了，提示里写着可以搜演员');
    await js(`(() => { const i = document.querySelector('.tools .search input'); i.focus(); i.value = '演员甲'; i.dispatchEvent(new Event('input')); })()`);
    ok(await waitFor(`document.querySelectorAll('.search-panel .item').length >= 5 && [...document.querySelectorAll('.search-panel .item')].every(e => e.textContent.includes('演员甲 出演'))`), '输入演员名：联想出他出演的片子');
    await sleep(300);
    await shot('06a-search-actor-suggest');
    await js(`document.querySelector('.tools .search input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    ok(await waitFor(`document.querySelectorAll('.overlay .grid:not(.extra) .vcard').length >= 30 && !document.querySelector('.overlay .spinner')`, 40000), '按演员搜索：找到出演的 ' + await count('.overlay .grid:not(.extra) .vcard') + ' 部');
    ok(await waitFor(`document.querySelectorAll('.overlay .grid.extra .vcard').length >= 3`), '资料库里知道、源里还没有的另外列出 ' + await count('.overlay .grid.extra .vcard') + ' 部');
    await sleep(500);
    await shot('06b-search-actor', true);
    await click('.overlay .btn.icon');
    await sleep(600);
    await js(`(() => { const i = document.querySelector('.tools .search input'); i.focus(); i.value = '浮生'; i.dispatchEvent(new Event('input')); })()`);
    ok(await waitFor(`document.querySelector('.tools .search').classList.contains('open')`), '搜索框展开');
    ok(await waitFor(`[...document.querySelectorAll('.search-panel .item')].some(e => e.textContent.includes('浮生缀影录'))`), '搜索联想来自片库');
    await shot('06-search-suggest');
    await js(`document.querySelector('.tools .search input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    ok(await waitFor(`document.querySelectorAll('.overlay .vcard').length >= 1 && document.querySelector('.overlay .vcard .name').textContent === '浮生缀影录' && /\\d+ 个源/.test(document.querySelector('.overlay .vcard .sub').textContent) && !document.querySelector('.overlay .spinner')`, 30000), '搜索结果按片名合并：' + await js(`document.querySelector('.overlay .vcard .sub').textContent`));
    await sleep(600);
    await shot('07-search-results', true);

    console.log('# 播放：片源与清晰度');
    await click('.overlay .vcard');
    ok(await waitFor(`!!document.querySelector('.cover-btn')`, 20000), '点片名直接进入播放页');
    ok(await waitFor(`document.querySelectorAll('.srow').length === 4 && !!document.querySelector('.srcs .more') && !document.querySelector('.srcs .spinner')`, 40000), '片源先只摆出 4 个，其余收起：' + await js(`document.querySelector('.srcs .more').textContent.trim()`));
    const labels = await js(`[...document.querySelectorAll('.srow')].map(e => e.querySelector('.q').textContent + ' ' + e.querySelector('.grow').textContent)`);
    ok(labels[0] === '1080P 测试XML' && labels.slice(1).every((x) => /^(1080|720)P/.test(x)) && await js(`document.querySelector('.srow').classList.contains('on') && document.querySelector('.play-head .muted').textContent === '测试XML'`), '每个片源标出清晰度，最清晰的排第一并自动选中：' + labels.join('、'));
    ok(await waitFor(`document.querySelectorAll('.rec').length >= 4`) && await js(`!document.querySelector('.score') && !/豆瓣/.test(document.querySelector('.play').textContent)`), '相关推荐来自片库，没有豆瓣评分');
    ok(await js(`![...document.querySelectorAll('.side .faint')].some(e => e.textContent.trim() === '解析') && !document.querySelector('.side .sel')`), '播放页不用再手选解析接口');
    await sleep(1800); // 等海报到播放页的过渡动画走完
    await shot('08-play-cover');
    await click('.srcs .more');
    ok(await waitFor(`document.querySelectorAll('.srow').length >= 10`), '展开后看到全部 ' + await count('.srow') + ' 个片源');
    const order = await js(`[...document.querySelectorAll('.srow .q')].map(e => e.textContent)`);
    const rank = { '4K': 5, '2K': 4, '1080P': 3, '720P': 2, '未知': 1.5, '480P': 1, '标清': 0.5, '抢先版': 0 };
    ok(order.every((x, i) => i === 0 || rank[order[i - 1]] >= rank[x]), '清晰度从高到低：' + order.join(' '));
    await sleep(400);
    await shot('08b-play-sources');
    await click('.srcs .more');
    await inv('settings.set', { barrage: { enabled: true, url: 'http://dm.test/?id={id}', support: ['m3u8'] } });
    await click('.cover');
    let t = 0;
    for (let i = 0; i < 40; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 2.5) break; }
    ok(t > 2.5, '视频正在播放 ' + t.toFixed(1) + 's');
    await js(`document.querySelector('.pl').dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))`);
    await shot('09-playing', true);

    console.log('# 全屏时的菜单');
    {
      const hand = (code) => mainWin().webContents.executeJavaScript(code, true); // 算手点的，系统才给全屏
      const bar = (re) => `[...document.querySelectorAll('.pl-bar .pb')].find((b) => ${re}.test(b.dataset.tip || b.textContent))`;
      const seen = (sel) => `(() => { const p = document.querySelector(${JSON.stringify(sel)}); if (!p) return false; const r = p.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 40)); return !!e && p.contains(e); })()`;
      const esc = () => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await hand(`${bar('/全屏/')}.click()`);
      ok(await waitFor(`document.fullscreenElement === document.querySelector('.pl')`, 8000), '点全屏：播放器铺满屏幕');
      for (const [re, name] of [['/倍速/', '倍速'], ['/播放设置/', '播放设置']]) {
        await js(`${bar(re)}.click()`);
        ok(await waitFor(seen('.popover'), 5000), `全屏时点${name}：菜单看得见`);
        ok(await js(`(() => { const p = document.querySelector('.popover').getBoundingClientRect(), b = document.querySelector('.pl-bar').getBoundingClientRect(); return p.bottom <= b.top + 4 && p.top >= 0 && p.right <= innerWidth; })()`), `${name}的菜单在控制条上面，没有伸到屏幕外`);
        if (name === '倍速') await shot('09b-full-menu');
        await esc();
        await waitFor(`!document.querySelector('.popover')`, 3000);
      }
      await js(`${bar('/投屏/')}.click()`);
      ok(await waitFor(seen('.sheet-body'), 5000), '全屏时点投屏：窗口看得见');
      await esc();
      await waitFor(`!document.querySelector('.sheet-body')`, 3000);
      await hand(`${bar('/全屏/')}.click()`);
      ok(await waitFor(`!document.fullscreenElement && !document.querySelector('.pl').classList.contains('fs')`, 8000), '再点一下：退出全屏');
      await js(`${bar('/倍速/')}.click()`);
      ok(await waitFor(seen('.popover'), 5000) && await js(`document.querySelector('.popover').parentElement === document.body`), '退出全屏以后菜单照旧');
      await esc();
      await waitFor(`!document.querySelector('.popover')`, 3000);
      await js(`document.querySelector('.pl').dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))`);
    }

    console.log('# 投屏');
    ok(await js(`!document.querySelector('[data-tip="截图"]') && !!document.querySelector('.pl .cast-btn')`), '播放器里没有截图按键了，原来的位置是投屏');
    await click('.pl .cast-btn');
    ok(await waitFor(`[...document.querySelectorAll('.dev')].some(e => e.textContent.includes('客厅电视'))`, 15000), '找到同一个网络里的电视');
    await sleep(500);
    await shot('09b-cast-devices');
    await click('.dev');
    ok(await waitFor(`!!document.querySelector('.casting') && document.querySelector('.play video').paused`, 15000), '投过去以后电脑上的播放暂停');
    const tvLog = JSON.parse(await js(`fetch('${BASE}/dlna/log').then(r => r.text())`));
    const setUri = tvLog.filter((x) => x.action === 'SetAVTransportURI').pop();
    ok(setUri && setUri.code === 200 && setUri.m3u8 && setUri.seg === 200 && tvLog.some((x) => x.action === 'Play') && setUri.title.includes('浮生缀影录'), '电视收到了播放指令，也取到了视频');
    ok(await waitFor(`/\\d:\\d\\d \\/ 42:00/.test(document.querySelector('.casting').textContent)`, 8000), '显示电视上的播放进度');
    await shot('09c-casting');
    await click('.cast-stop');
    ok(await waitFor(`(async () => (await (await fetch('${BASE}/dlna/log')).json()).pop().action === 'Stop')()`), '结束投屏');
    await click('.sheet-head .btn');
    await sleep(500);

    console.log('# 换源 / 历史 / 下载');
    await js(`[...document.querySelectorAll('.srow')].find(e => e.textContent.includes('测试JSON')).click()`);
    ok(await waitFor(`document.querySelector('.play-head .muted').textContent === '测试JSON' && !!document.querySelector('.play video')`, 15000), '点另一个片源：换到测试JSON');
    for (let i = 0; i < 40; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 1) break; }
    ok(t > 1, '换源后接着播放 ' + t.toFixed(1) + 's');
    const epLook = () => js(`(() => { const b = document.querySelectorAll('.side .ep')[1]; const r = b.querySelector('.ell').getBoundingClientRect(); const br = b.getBoundingClientRect(); return [getComputedStyle(b).fontWeight, Math.round((r.left - br.left) * 10), Math.round(r.width * 10), b.children.length, getComputedStyle(b).transform].join(' '); })()`);
    const epBefore = await epLook();
    await click('.side .ep', 1);
    for (let i = 0; i < 40; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 1 && await js(`document.querySelectorAll('.side .ep')[1].classList.contains('on')`)) break; }
    ok(t > 1, '切到第 2 集（带广告的片源）并播放');
    await sleep(500);
    const epAfter = await epLook();
    ok(epBefore === epAfter && await js(`!document.querySelector('.side .ep .eq')`), '点选集：按钮上的字不加粗、不挪位置、旁边不再塞东西，只换底色（' + epAfter + '）');
    await shot('09d-episode-picked');
    ok((await inv('history.list')).length >= 1, '写入观看历史');
    await clickText('.actions .btn', '收藏');
    await clickText('.actions .btn', '下载');
    await sleep(500);
    await click('.dl-eps .ep', 0);
    await shot('10-download-sheet');
    await clickText('.sheet-foot .btn', '开始下载');
    ok(await waitFor(`(async () => (await window.ephemera.invoke('download.list')).some(d => d.state === 'done'))()`, 20000), '下载任务完成');
    await click('.play-head .btn');
    await sleep(600);
    await click('.overlay .btn.icon');
    await sleep(600);

    console.log('# 大屏：继续播放');
    ok(await waitFor(`!!document.querySelector('.hero-play') && document.querySelector('.hero-play').textContent.trim() === '继续播放' && document.querySelector('.hero-title').textContent === '浮生缀影录' && /第2集/.test(document.querySelector('.hero-meta').textContent)`, 15000), '看过以后，大屏显示这部剧和看到哪一集');
    await waitFor(`document.querySelectorAll('.film .vcard img.in').length >= 12`, 8000);
    await sleep(900);
    await shot('04-film-home', true);
    await click('.hero-play');
    ok(await waitFor(`!!document.querySelector('.play video') && !document.querySelector('.cover')`, 20000), '点「继续播放」直接接着放，不用再点一次');
    for (let i = 0; i < 40; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 1) break; }
    ok(t > 1 && await js(`document.querySelectorAll('.side .ep')[1].classList.contains('on') && document.querySelector('.play-head .muted').textContent === '测试JSON'`), '接的是上次那个源的第 2 集 ' + t.toFixed(1) + 's');
    await click('.play-head .btn');
    await sleep(600);

    console.log('# 放不了时自动换解析、换片源');
    const openBySearch = async (name) => {
      await js(`(() => { const i = document.querySelector('.tools .search input'); i.focus(); i.value = ${JSON.stringify(name)}; i.dispatchEvent(new Event('input')); })()`);
      await sleep(300);
      await js(`document.querySelector('.tools .search input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
      await waitFor(`[...document.querySelectorAll('.overlay .vcard .name')].some(e => e.textContent === ${JSON.stringify(name)}) && !document.querySelector('.overlay .spinner')`, 40000);
      await js(`[...document.querySelectorAll('.overlay .vcard')].find(e => e.querySelector('.name').textContent === ${JSON.stringify(name)}).querySelector('.poster').click()`);
      return waitFor(`!!document.querySelector('.cover-btn')`, 25000);
    };
    // 播放器上、提示条里出现过的文字都记下来
    await js(`(() => { window.__st = []; new MutationObserver(() => { const m = document.querySelector('.pl-msg'); const t = m && m.textContent.trim(); if (t && window.__st[window.__st.length - 1] !== t) window.__st.push(t); for (const e of document.querySelectorAll('.toast')) { const x = 'toast:' + e.textContent.trim(); if (!window.__st.includes(x)) window.__st.push(x); } }).observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
    ok(await openBySearch('解析测试片'), '打开一部要走解析接口的片子');
    // 搜到的同名条目里有只带一集的爬虫源：换到带解析线路的那个源上
    await waitFor(`[...document.querySelectorAll('.srow')].some(e => e.textContent.includes('测试JSON')) && !document.querySelector('.srcs .spinner')`, 40000);
    if (await js(`document.querySelector('.play-head .muted').textContent !== '测试JSON'`)) await js(`[...document.querySelectorAll('.srow')].find(e => e.textContent.includes('测试JSON')).click()`);
    await waitFor(`document.querySelector('.play-head .muted').textContent === '测试JSON' && document.querySelectorAll('.side .ep').length === 2`, 15000);
    await click('.side .ep', 1); // 这一集：最先解析出来的那个接口给的地址验得过、实际放不了
    t = 0;
    for (let i = 0; i < 120; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 1) break; }
    let seenSt = await js(`window.__st`);
    ok(t > 1 && seenSt.some((x) => x.includes('坏流解析') && x.includes('自动换下一个')), '解析出来的地址放不了：不用人点，自动排除那个接口换下一个，接着放出来了 ' + t.toFixed(1) + 's（' + seenSt.filter((x) => /换/.test(x)).join(' | ') + '）');
    ok(await js(`!/换个解析/.test(document.querySelector('.play').textContent)`), '「换个解析」的按钮没有了，全程自动');
    await click('.play-head .btn');
    await sleep(700);
    await click('.overlay .btn.icon');
    await sleep(600);
    await js(`window.__st.length = 0`);
    ok(await openBySearch('海盐与麦田'), '打开另一部：其中一个片源的地址是坏的');
    await waitFor(`document.querySelectorAll('.srow').length >= 4 && !document.querySelector('.srcs .spinner')`, 40000);
    await click('.cover');
    for (let i = 0; i < 40; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 1) break; }
    const goodSrc = await js(`document.querySelector('.play-head .muted').textContent`);
    if (await count('.srcs .more')) await click('.srcs .more');
    await waitFor(`[...document.querySelectorAll('.srow')].some(e => e.textContent.includes('测试XML'))`, 5000);
    await js(`[...document.querySelectorAll('.srow')].find(e => e.textContent.includes('测试XML')).click()`);
    ok(await waitFor(`window.__st.some(x => x.startsWith('toast:') && x.includes('自动换到'))`, 40000), '换到坏的那个片源：放不了，自动换到下一个（' + (await js(`window.__st`)).filter((x) => /自动换到/.test(x)).join(' | ') + '）');
    t = 0;
    for (let i = 0; i < 60; i++) { await sleep(400); t = await videoTime('.play video'); if (t > 1 && await js(`document.querySelector('.play-head .muted').textContent !== '测试XML'`)) break; }
    ok(t > 1 && await js(`document.querySelector('.play-head .muted').textContent`) !== '测试XML', `自动换过去以后接着放：${await js(`document.querySelector('.play-head .muted').textContent`)} ${t.toFixed(1)}s（原来在 ${goodSrc}）`);
    if (await js(`![...document.querySelectorAll('.srow')].some(e => e.textContent.includes('测试XML'))`) && await count('.srcs .more')) await click('.srcs .more');
    ok(await waitFor(`(() => { const r = [...document.querySelectorAll('.srow')].find(e => e.textContent.includes('测试XML')); return !!r && r.classList.contains('bad') && r.textContent.includes('放不了'); })()`, 5000), '放不了的片源在列表里标出来');
    await sleep(400);
    await shot('09e-auto-switched', true);
    // 人自己再点回那个被换掉的片源：停在它上面，不再替人换走
    await js(`window.__st.length = 0`);
    await js(`[...document.querySelectorAll('.srow')].find(e => e.textContent.includes('测试XML')).click()`);
    await sleep(14000);
    ok(await js(`document.querySelector('.play-head .muted').textContent === '测试XML' && !window.__st.some(x => x.startsWith('toast:') && x.includes('自动换到'))`), '再点回被换掉的片源：留在这个源上，不再自动换走');
    await click('.play-head .btn');
    await sleep(700);
    await click('.overlay .btn.icon');
    await sleep(600);

    console.log('# 直播 / 历史 / 实验室');
    await js(`window.__tr.length = 0`);
    ok(await js(`![...document.querySelectorAll('.tabs .seg-item')].some(e => e.textContent.includes('直播'))`), '直播默认不在导航里');
    await click('[data-nav="live"]');
    ok(await waitFor(`document.querySelectorAll('.ch').length === 2`), '从右上角进入直播，频道列表');
    await clickText('.ch', 'CCTV-2');
    for (let i = 0; i < 40; i++) { await sleep(400); t = await videoTime('.live video'); if (t > 1.5) break; }
    ok(t > 1.5, '直播 FLV 播放 ' + t.toFixed(1) + 's');
    ok(await waitFor(`document.querySelectorAll('.prog').length === 2`), '节目单');
    await shot('11-live', true);
    const lsel = await js(`(() => { const b = document.querySelector('.live .sel'); if (!b) return null; b.click(); return new Promise((res) => requestAnimationFrame(() => { const p = document.querySelector('.popover'); const r = p && { quick: p.classList.contains('quick'), dur: getComputedStyle(p).transitionDuration }; b.click(); setTimeout(() => res(r), 400); })); })()`);
    ok(lsel && lsel.quick && /0\.16s/.test(lsel.dur), '直播左上角选源的下拉出来得快（' + (lsel ? lsel.dur : '没出来') + '）');
    await nav('历史');
    ok(await waitFor(`document.querySelectorAll('.vcard').length >= 1`), '历史：观看记录');
    ok(await js(`window.__tr.includes('view-in') && document.querySelectorAll('.stage > *').length === 1`), '切栏目有淡入过渡，旧的一页不留在画面上');
    await shot('13-moment');
    // 从别的栏目切回历史：「观看历史 / 我的收藏」那块滑块每一帧都正好盖在选中项上，不会一边快一边慢地挪（看着像变形）
    await nav('影视'); await sleep(700);
    await nav('历史');
    const pillOff = await js(`new Promise((res) => { let worst = 0, n = 0; const t0 = performance.now(); const step = () => { const seg = document.querySelector('.stage .page .seg'); const on = seg && seg.querySelector('.seg-item.on'); const p = seg && seg.querySelector('.pill'); if (on && p && on.offsetWidth) { const a = on.getBoundingClientRect(), b = p.getBoundingClientRect(); worst = Math.max(worst, Math.abs(a.left - b.left), Math.abs(a.right - b.right)); n++; } if (performance.now() - t0 < 900) requestAnimationFrame(step); else res({ worst: Math.round(worst * 10) / 10, n }); }; step(); })`);
    ok(pillOff.n > 5 && pillOff.worst <= 1, `切回历史：选中项的滑块每一帧都在原位，没有变形（看了 ${pillOff.n} 帧，最多偏 ${pillOff.worst} 像素）`);
    // 实验室默认不在导航栏里，收在设置里
    ok(await js(`![...document.querySelectorAll('.tabs .seg-item')].some(e => e.textContent.includes('实验室'))`), '实验室默认不在导航栏里');
    await click('[data-nav="settings"]');
    await waitFor(`[...document.querySelectorAll('.settings .nav .item')].some(e => e.textContent.includes('实验室'))`);
    await clickText('.settings .nav .item', '实验室');
    ok(await waitFor(`!!document.querySelector('.settings .lab.embedded input') && !document.querySelector('.settings .lab .nav')`), '在设置里打开实验室：几样工具排成一排切换');
    await sleep(500);
    await js(`(() => { const i = document.querySelector('.lab input'); i.value = 'http://127.0.0.1:18081/vodplay/101-1-1.html'; i.dispatchEvent(new Event('input')); })()`);
    await clickText('.lab .btn', '开始嗅探');
    ok(await waitFor(`!!document.querySelector('.lab .dot.ok')`), '实验室：嗅探到视频地址');
    await shot('14-lab-sniff');
    await clickText('.lab .tools-seg .seg-item', '写源调试');
    await sleep(700);
    await shot('15-lab-debug');
    await js(`[...document.querySelectorAll('.settings .line')].find(e => e.textContent.includes('在导航栏显示实验室')).querySelector('.sw input').click()`);
    ok(await waitFor(`[...document.querySelectorAll('.tabs .seg-item')].some(e => e.textContent.includes('实验室'))`), '想放回导航栏的话，设置里有开关');
    await nav('实验室');
    ok(await waitFor(`!!document.querySelector('.stage > .lab.page .nav .tool')`), '放回导航栏以后还是原来整页的样子');
    await click('[data-nav="settings"]');
    await waitFor(`[...document.querySelectorAll('.settings .nav .item')].some(e => e.textContent.includes('实验室'))`);
    await clickText('.settings .nav .item', '实验室');
    await waitFor(`[...document.querySelectorAll('.settings .line')].some(e => e.textContent.includes('在导航栏显示实验室'))`);
    await js(`[...document.querySelectorAll('.settings .line')].find(e => e.textContent.includes('在导航栏显示实验室')).querySelector('.sw input').click()`);
    await waitFor(`![...document.querySelectorAll('.tabs .seg-item')].some(e => e.textContent.includes('实验室'))`);

    console.log('# 设置 / 主题');
    await click('[data-nav="settings"]');
    await sleep(500);
    ok(await js(`!/强调色/.test(document.querySelector('.settings').textContent) && !document.querySelector('.swatch')`), '外观里没有强调色选项了');
    for (const [name, file] of [['外观', '17-settings-look'], ['播放', '18-settings-play'], ['直播', '18a-settings-live']]) { await clickText('.settings .nav .item', name); await sleep(700); await shot(file); }
    await clickText('.settings .nav .item', '外观');
    await waitFor(`[...document.querySelectorAll('.settings .seg-item')].some(e => e.textContent.includes('浅色'))`);
    await sleep(500);
    await clickText('.settings .seg-item', '浅色');
    await sleep(900);
    ok(await js(`document.documentElement.dataset.theme`) === 'light', '切换到浅色主题');
    {
      const txt = await js(`document.querySelector('.settings').textContent`);
      ok(!/量出真实清晰度|预载下一集|自动连播/.test(txt), '设置里没有「量出真实清晰度」「预载下一集」「自动连播」的开关：这几样一直开着');
      const line = (label) => `[...document.querySelectorAll('.settings .line')].find((e) => e.querySelector('.lab') && e.querySelector('.lab').firstChild.textContent.trim() === ${JSON.stringify(label)})`;
      const hintOf = (label) => js(`(() => { const r = ${line(label)}; const h = r && r.querySelector('.lab small'); return h ? h.textContent.trim() : ''; })()`);
      await clickText('.settings .nav .item', '播放');
      await waitFor(`!!(${line('解析方式')})`, 4000);
      await sleep(400);
      const parse = await hintOf('解析方式');
      ok(parse && parse.length <= 40, '解析方式的说明只写要点：' + parse);
      const sel = await js(`(() => { const r = ${line('解析方式')}; const b = r && r.querySelector('.sel'); if (!b) return null; b.click(); return new Promise((res) => requestAnimationFrame(() => { const p = document.querySelector('.popover'); const c = p && getComputedStyle(p); res(p ? { quick: p.classList.contains('quick'), dur: c.transitionDuration } : null); b.click(); })); })()`);
      ok(sel && sel.quick && /0\.16s/.test(sel.dur), '点解析方式旁边的按钮：下拉出来得快（' + (sel ? sel.dur : '没出来') + '）');
      await waitFor(`!document.querySelector('.popover')`, 3000);
      ok(!/自动连播|预载下一集/.test(await js(`document.querySelector('.settings').textContent`)), '播放这一页也没有那几个开关');
      await js(`document.querySelector('.settings .body').scrollTop = 0`);
      const sb = await js(`new Promise((res) => { const b = document.querySelector('.settings .body'); b.scrollTop = 120; setTimeout(() => { const v = document.querySelector('.vbar'); const r = b.getBoundingClientRect(); const vr = v.getBoundingClientRect(); const t = v.querySelector('i').getBoundingClientRect(); res({ native: b.offsetWidth - b.clientWidth, bodyRight: Math.round(innerWidth - r.right), on: v.classList.contains('on') && v.classList.contains('show'), barRight: Math.round(innerWidth - vr.right), top: Math.round(vr.top - r.top), tw: Math.round(t.width), th: Math.round(t.height) }); b.scrollTop = 0; }, 200); })`);
      ok(sb.native === 0 && sb.bodyRight === 0 && sb.on && sb.barRight === 0 && sb.top === 0 && sb.th >= 36, `设置页的滚动条和别的页面一样：浮在窗口最右边，右边不空出一条，滑块是正常的细条（${JSON.stringify(sb)}）`);
      await shot('18b-settings-scrollbar');
      await clickText('.settings .nav .item', '外观');
      await sleep(500);
    }
    await shot('19-light-settings');
    await nav('影视');
    await waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 5`);
    await waitFor(`document.querySelectorAll('.film .vcard img.in').length >= 12`, 8000);
    await sleep(900);
    await shot('20-light-film', true);
    // 指针停在导航胶囊和工具胶囊上：高光只是一层很淡的色，不把字和图标洗白
    const hover = async (sel, name) => {
      const r = await js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(b.left + b.width * 0.3), y: Math.round(b.top + b.height / 2), box: { x: Math.max(0, Math.round(b.left - 24)), y: 0, width: Math.round(b.width + 48), height: Math.round(b.bottom + 20) } }; })()`);
      mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: r.x - 6, y: r.y });
      mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: r.x, y: r.y });
      await sleep(1200);
      fs.writeFileSync(path.join(OUT, name + '.png'), (await mainWin().webContents.capturePage(r.box)).toPNG());
    };
    await hover('.tabs', '20c-light-hover-tabs');
    await hover('.tools', '20d-light-hover-tools');
    mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 600 });
    await click('.film .grid .vcard', 2);
    ok(await waitFor(`!!document.querySelector('.cover-btn') && document.querySelectorAll('.srow').length >= 3`, 30000), '浅色主题下从片库打开播放页');
    await sleep(900);
    await shot('20b-light-play');
    await click('.play-head .btn');
    await sleep(600);
    await click('[data-nav="settings"]');
    await waitFor(`!!document.querySelector('.settings .nav .item')`);
    await sleep(400);
    await clickText('.settings .nav .item', '直播');
    await waitFor(`[...document.querySelectorAll('.settings .line')].some(e => e.textContent.includes('在导航栏显示直播'))`);
    await js(`[...document.querySelectorAll('.settings .line')].find(e => e.textContent.includes('在导航栏显示直播')).querySelector('.sw input').click()`);
    ok(await waitFor(`[...document.querySelectorAll('.tabs .seg-item')].some(e => e.textContent.includes('直播')) && !document.querySelector('[data-nav="live"]')`), '设置里可以把直播放回导航栏');

    console.log('# Jar 自动清除的开关 / 恢复默认设置');
    await clickText('.settings .nav .item', '影视');
    ok(await waitFor(`!!document.querySelector('.settings .jar-sw input') && document.querySelector('.settings .jar-sw input').checked && [...document.querySelectorAll('.settings .line')].every(e => !e.textContent.includes('内置源'))`), '影视设置里有「自动清除跑不了的源」，默认开着；没有内置源');
    await sleep(500);
    await shot('21-settings-film');
    await clickText('.settings .nav .item', '数据');
    await waitFor(`!!document.querySelector('.settings .defaults-btn')`);
    await click('.settings .defaults-btn');
    ok(await waitFor(`!!document.querySelector('.defaults-ok')`), '恢复默认设置：先问一句');
    await sleep(500);
    await shot('22-restore-defaults');
    await click('.defaults-ok');
    ok(await waitFor(`document.documentElement.dataset.theme === (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') && ![...document.querySelectorAll('.tabs .seg-item')].some(e => e.textContent.includes('直播')) && [...document.querySelectorAll('.toast')].some(e => e.textContent.includes('已恢复默认设置'))`, 8000), '确认后设置回到默认：外观回到跟随系统，导航栏的直播收回去');
    ok((await inv('lib.list', 'site')).length === 16 && (await inv('history.list')).length >= 1, '源和观看记录都还在');

    console.log('# 源管理里的文件夹');
    const tile = (n) => `[...document.querySelectorAll('.fold')].find(e => e.querySelector('b').textContent === ${JSON.stringify(n)})`;
    await nav('源管理');
    await waitFor(`document.querySelectorAll('.src').length === 16`);
    ok(!(await count('.fold')) && !!(await count('.fold-new')), '还没有文件夹时不占地方，工具栏里有「新建文件夹」');
    await click('.fold-new');
    await waitFor(`!!document.querySelector('input[maxlength="24"]')`);
    await js(`(() => { const i = document.querySelector('input[maxlength="24"]'); i.value = '常看的'; i.dispatchEvent(new Event('input')); })()`);
    await click('.fold-save');
    ok(await waitFor(`!!${tile('常看的')} && ${tile('常看的')}.textContent.includes('0 个影视源')`), '新建文件夹：起个名字就有了');
    await click('.pick-mode');
    for (const n of ['drpy测试', 'Cat爬虫']) await js(`[...document.querySelectorAll('.src')].find(e => e.querySelector('.src-name').textContent === ${JSON.stringify(n)}).click()`);
    await click('.pick-move');
    ok(await waitFor(`[...document.querySelectorAll('.move-to')].some(e => e.textContent.includes('常看的'))`), '批量管理里选中两个，点「移到文件夹」列出文件夹');
    await sleep(400);
    await shot('23-move-to-folder');
    await js(`[...document.querySelectorAll('.move-to')].find(e => e.textContent.includes('常看的')).click()`);
    ok(await waitFor(`document.querySelectorAll('.src').length === 14 && ${tile('常看的')}.textContent.includes('2 个影视源') && !document.querySelector('.pick-done')`), '移进去以后外面少了两张卡片，文件夹上写着 2 个');
    ok(await js(`document.querySelector('.sources .head .muted').textContent.includes('16 个影视源，16 个已启用')`), '页头的总数不变：放进文件夹只是归类');
    await js(`(() => { const i = document.querySelector('.find input'); i.value = 'Cat爬虫'; i.dispatchEvent(new Event('input')); })()`);
    ok(await waitFor(`document.querySelectorAll('.src').length === 1 && document.querySelector('.src .src-name').textContent === 'Cat爬虫' && !document.querySelector('.fold')`), '搜索不分文件夹：放进文件夹的源照样搜得到');
    await js(`(() => { const i = document.querySelector('.find input'); i.value = ''; i.dispatchEvent(new Event('input')); })()`);
    await waitFor(`!!${tile('常看的')}`);
    await js(`${tile('常看的')}.click()`);
    ok(await waitFor(`document.querySelector('.crumb-name') && document.querySelector('.crumb-name').textContent === '常看的' && document.querySelectorAll('.src').length === 2 && !document.querySelector('.fold')`), '点开文件夹：只看里面的两个源，上面写着在哪个文件夹');
    await click('.fold-rename');
    await waitFor(`!!document.querySelector('input[maxlength="24"]')`);
    await js(`(() => { const i = document.querySelector('input[maxlength="24"]'); i.value = '我的最爱'; i.dispatchEvent(new Event('input')); })()`);
    await click('.fold-save');
    ok(await waitFor(`document.querySelector('.crumb-name').textContent === '我的最爱' && document.querySelectorAll('.src').length === 2`), '文件夹可以改名');

    console.log('# Animeko 规则源：只用于搜索，首页站点列表里没有它们；搜到的能直接播');
    {
      const ak = require('../src/main/sites/animeko');
      const sub = ak.fromSubscription(JSON.parse((await require('../src/main/http').text(BASE + '/ak/css1.json')).text));
      const akKeys = [];
      for (const x of sub.sites.filter((y) => y.name === '甲番' || y.name === '丁番')) akKeys.push((await inv('lib.save', 'site', Object.assign({}, x, { group: 'Animeko' }))).id);
      await nav('影视');
      await sleep(800);
      await click('.site-btn');
      ok(await waitFor(`!!document.querySelector('.popover .all-sites')`) && await js(`![...document.querySelectorAll('.popover .site-row')].some(e => /甲番|丁番/.test(e.textContent)) && ![...document.querySelectorAll('.popover .seg-item')].some(e => e.textContent.includes('Animeko'))`), '首页的站点列表里没有 Animeko 的源（它们只能搜），分组里也不列');
      await click('.site-btn');
      await waitFor(`!document.querySelector('.popover')`);
      await js(`(() => { const i = document.querySelector('.tools .search input'); i.focus(); i.value = '测试番'; i.dispatchEvent(new Event('input')); })()`);
      await sleep(300);
      await js(`document.querySelector('.tools .search input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
      ok(await waitFor(`[...document.querySelectorAll('.overlay .vcard .name')].some(e => e.textContent === '测试番')`, 20000), '搜「测试番」：Animeko 的源搜到了');
      await sleep(1500);
      await shot('24b-animeko-search', true);
      ok(await js(`document.querySelector('.overlay .vcard .name').textContent === '测试番' && /2 个源/.test(document.querySelector('.overlay .vcard').textContent)`), '两个 Animeko 源搜到的同一部合在一起：2 个源');
      await click('.overlay .vcard');
      ok(await waitFor(`!!document.querySelector('.cover-btn') || !!document.querySelector('.pl-video')`, 20000), '点开进入播放页');
      ok(await waitFor(`[...document.querySelectorAll('.srow')].some(e => /甲番|丁番/.test(e.textContent))`, 30000), '片源里列着 Animeko 的源：' + await js(`[...document.querySelectorAll('.srow')].map(e => e.textContent.trim()).join(' / ')`));
      await js(`document.querySelector('.cover-btn') && document.querySelector('.cover-btn').click()`);
      ok(await waitFor(`!!document.querySelector('.pl-video') && document.querySelector('.pl-video').readyState >= 2`, 40000), '能播：' + await js(`document.querySelector('.pl-video') ? document.querySelector('.pl-video').currentSrc.slice(0, 120) + '（' + [...document.querySelectorAll('.srow.on')].map(e => e.textContent.trim()).join() + '）' : '没有视频'`));
      await shot('24c-animeko-play');
      await click('.overlay .btn.icon');
      await sleep(800);
      if (await js(`!!document.querySelector('.overlay')`)) { await click('.overlay .btn.icon'); await sleep(800); }
      await inv('lib.remove', 'site', akKeys);
      ok(!(await inv('lib.list', 'site')).some((x) => x.kind === 'animeko'), '测试用的 Animeko 源删干净了');
      await nav('源管理');
      await sleep(900);
    }

    console.log('# 文件夹：源管理里只有自己建的 / 删除');
    await click('.crumb-back');
    ok(await waitFor(`!!${tile('我的最爱')}`) && (await count('.fold')) === 1 && (await inv('lib.list', 'site')).length === 16, '外面只列着自己建的文件夹，源还是自己加的那 16 个');
    await sleep(600);
    await shot('24-folders');
    await js(`${tile('我的最爱')}.click()`);
    await waitFor(`!!document.querySelector('.fold-del')`);
    await click('.fold-del');
    await waitFor(`!!document.querySelector('.fold-del-ok')`);
    await click('.fold-del-ok');
    ok(await waitFor(`!${tile('我的最爱')} && document.querySelectorAll('.src').length === 16 && [...document.querySelectorAll('.src .src-name')].some(e => e.textContent === 'Cat爬虫')`), '删掉自己建的文件夹：里面的源不删，回到外面');
  } catch (e) {
    failed++;
    console.log('  ✗ 测试异常 ' + e.stack);
    await shot('99-error').catch(() => {});
  }
  if (errors.length) console.log('# 渲染进程报错\n  ' + [...new Set(errors)].slice(0, 8).join('\n  '));
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  app.exit(failed ? 1 : 0);
});
