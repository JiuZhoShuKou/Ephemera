'use strict';
// 手机版的界面测试：手机大小、只有触摸的窗口，打开手机版主程序给出的页面，一页页走一遍
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:18080';
const W = 390;
const H = 844;
// 资料库、投屏都指到假的服务器上
const ENV = { EPHEMERA_SSDP: '127.0.0.1:18090', EPHEMERA_MUSEUM_DOUBAN: BASE + '/douban', EPHEMERA_MUSEUM_360: BASE + '/qh', EPHEMERA_MUSEUM_QUARK: BASE + '/quark', EPHEMERA_MUSEUM_BAIDU: BASE + '/baidu', EPHEMERA_MUSEUM_DOUBAN_WEB: BASE + '/dbweb', EPHEMERA_MUSEUM_FROM: '1980', EPHEMERA_MUSEUM_GAP: '5', EPHEMERA_CLIP_SECS: '6' };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t > ms) return v; await pause(120); } };

/** 一页页走一遍。js 在界面里运行一句，shot 存一张截图；host 是假的系统那一侧（真机、模拟器上没有，那几项就不查） */
async function steps({ js, shot, c, ok, sleep, host, os, demo }) {
  const sent = (m) => host.seen.filter((x) => x.m === m); // 只在有假的系统那一侧时用
  const ios = os === 'ios';
  const back = async () => { const v = await js('window.__back()'); await sleep(450); return v; };
  const click = async (sel, text) => { const v = await until(() => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => ${text ? `x.textContent.includes(${JSON.stringify(text)})` : 'true'}); if (e) e.click(); return !!e; })()`), 8000); if (!v) throw new Error('找不到：' + sel + ' ' + (text || '')); await sleep(500); };
  /** 有没有东西伸到屏幕外面（能左右滑的那几排不算） */
  const wide = () => js(`(() => { const out = []; for (const e of document.querySelectorAll('.app *, .sheet-body *, .popover *')) { const r = e.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) continue; let p = e.parentElement; let clip = false; while (p) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX) && p.getBoundingClientRect().right <= innerWidth + 1) { clip = true; break; } p = p.parentElement; } if (!clip) out.push(e.tagName + '.' + String(e.className).slice(0, 30)); } return out.slice(0, 5).join(' '); })()`);
  const fits = async (name) => { const x = await wide(); await shot(name); ok(!x, `${name}：都在屏幕以内${x ? '，伸出去的：' + x : ''}`); };
  ok(await until(() => js(`!!document.querySelector('.sheet-body') && /使用须知/.test(document.body.innerText)`)), '第一次打开：先看使用须知');
  ok(await js('window.__back()') === false, '须知没同意时按返回键：回桌面，不会绕过去');
  await click('.sheet-foot .btn.primary');
  ok(await js(`document.querySelector('.tabs .on').textContent.includes('源管理')`), '还没有源：停在源管理');
  await click('.add-btn');
  await fits('添加源');
  if (host) await click('.pick-file');
  else { await js(`(() => { const i = document.querySelector('.link input'); i.value = ${JSON.stringify(demo)}; i.dispatchEvent(new Event('input')); })()`); await click('.sheet-foot .btn.primary'); }
  ok(await until(() => js(`/demo/.test(document.querySelector('.results').textContent) && !/正在识别/.test(document.querySelector('.results').textContent)`), 30000), '从手机里选文件：选中的脚本加进来了');
  await back();
  ok(!(await js(`!!document.querySelector('.scrim:not(.sheet-leave-active)')`)), '返回键关掉弹窗');
  await c.call('lib.import', BASE + '/config.json', { mode: 'override', type: 'tvbox' });
  await sleep(600);
  await fits('源管理');
  await click('.pick-mode');
  await fits('批量管理');
  ok(await back() && !(await js(`!!document.querySelector('.pick-done')`)), '返回键退出批量管理');
  await click('.sources .seg-item', '解析源');
  await fits('解析源');
  await click('.row-src [title=编辑]');
  await fits('编辑');
  await back();
  await click('[data-nav=settings]');
  let all = '';
  for (const t of ['外观', '影视', '播放', '直播', '网络', '系统', '实验室', '数据', '日志', '关于']) {
    if (ios && t === '系统') continue; // iPhone 上没有这一页
    await click('.settings .nav .item', t);
    all += await js(`document.querySelector('.settings .body').innerText`);
    await fits('设置 ' + t);
  }
  ok(!/托盘|老板键|窗口位置|硬件加速|Electron\n|外部播放器/.test(all) && (ios || /WebView/.test(all)) && /下载目录/.test(all), '手机上没有的功能（托盘、快捷键、窗口）不列出来');
  await click('.settings .nav .item', '外观');
  await click('.settings .seg-item', '浅色');
  if (host) ok(await until(() => sent('theme').some((x) => x.p.mode === 'light')) && await until(() => sent('bars').some((x) => x.p.light === true)), '换成浅色：状态栏的字跟着变深');
  await shot('浅色');
  await click('.settings .seg-item', '深色');
  ok(await back() && await js(`document.querySelector('.tabs .on').textContent`) === '影视', '返回键从设置回到影视');

  ok(await until(() => js(`document.querySelectorAll('.film .vcard').length > 5`), 30000), '影视页有片子');
  await fits('影视');
  await click('.site-btn');
  await fits('选站点');
  ok(await back() && !(await js(`!!document.querySelector('.popover:not(.pop-leave-active)')`)), '返回键收起菜单');
  await click('.lan-btn');
  await click('.lan-switch .sw');
  if (host) ok(await until(() => sent('alive').some((x) => x.p.on && /联动/.test(x.p.why))), '打开局域网联动：让系统在后台留着程序');
  await sleep(600);
  const lan = await until(() => js(`(document.querySelector('.lan-url') || {}).textContent || ''`), 5000);
  ok(host ? lan.includes('192.168.1.23') : /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+/.test(lan), '联动地址用的是手机的 Wi-Fi 地址：' + lan);
  await fits('局域网联动');
  await click('.lan-switch .sw');
  if (host) ok(await until(() => { const a = sent('alive'); return a[a.length - 1].p.on === false; }), '关掉联动：不再占着后台');
  await back();
  if (host) { // 真机、模拟器上用代码点不出输入框的焦点，那边另外用手指点着试
    await js(`document.querySelector('.search').click(); document.querySelector('.search input').focus()`);
    await sleep(500);
    await fits('搜索');
    ok(await back() && !(await js(`document.querySelector('.search').classList.contains('open')`)), '返回键收起搜索');
  }

  console.log('# 播放');
  await click('.film .vcard');
  await until(() => js(`!!document.querySelector('.cover-btn')`), 15000);
  await fits('播放页');
  await click('.cover-btn');
  const playing = () => js(`(() => { const v = document.querySelector('.overlay video'); return !!v && v.videoWidth > 0 && v.currentTime > 0.5; })()`);
  ok(await until(playing, 45000), '点播放：视频放出来了');
  await shot('正在播放');
  const seen = (sel) => js(`(() => { const p = document.querySelector(${JSON.stringify(sel)}); if (!p) return false; const r = p.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 40)); return !!e && p.contains(e); })()`);
  const bar = (re) => `[...document.querySelectorAll('.pl-bar .pb')].find((b) => ${re}.test(b.dataset.tip || b.textContent))`;
  await js(`${bar('/全屏/')}.click()`, true);
  const full = () => js(`!!document.querySelector('.pl.fs')`);
  ok(await until(full, 4000), '进了全屏');
  if (ios) ok(await until(() => js(`(() => { const r = document.querySelector('.pl').getBoundingClientRect(); return Math.round(r.width) === innerWidth && Math.round(r.height) === innerHeight && document.querySelector('.pl').contains(document.elementFromPoint(innerWidth / 2, 40)) && document.querySelector('.pl').contains(document.elementFromPoint(60, 40)); })()`), 8000), '播放器铺满整个屏幕，顶栏让开了');
  await js(`${bar('/倍速/')}.click()`);
  await sleep(500);
  ok(await until(() => seen('.popover'), 8000), '全屏时点倍速：菜单看得见');
  ok(await until(() => js(`(() => { const p = document.querySelector('.popover').getBoundingClientRect(), b = document.querySelector('.pl-bar').getBoundingClientRect(); return p.bottom <= b.top + 4 && p.top >= 0; })()`), 6000), '菜单在控制条上面，不盖住按钮');
  await shot('全屏菜单');
  ok(await js('window.__back()') && await full(), '返回键先收菜单，还在全屏');
  await sleep(400);
  await js(`${bar('/投屏/')}.click()`);
  await sleep(700);
  ok(await seen('.sheet-body'), '全屏时点投屏：窗口看得见');
  await back();
  if (ios) ok(await js('window.__back()') && !(await full()), '再返回一次：退出全屏');
  else await js('document.exitFullscreen()');
  await sleep(ios ? 1500 : 500);
  await js(`${bar('/倍速/')}.click()`);
  await sleep(500);
  ok(await js(`document.querySelector('.popover').parentElement === document.body`) && await seen('.popover'), '退出全屏以后菜单照旧');
  await back();
  await js('window.__background()');
  ok(await until(() => js(`document.querySelector('.overlay video').paused`), 5000), '切到后台：视频停下来');
  // 正好在换集的时候切走：新的一集载入完会去放，这时也得停着
  await js(`document.querySelector('.overlay video').play().catch(() => {}), 1`);
  await sleep(1200);
  ok(await js(`document.querySelector('.overlay video').paused`), '人不在的时候不会自己放起来');
  await js('window.__foreground()');
  await js(`document.querySelector('.overlay video').play().catch(() => {}), 1`);
  ok(await until(() => js(`!document.querySelector('.overlay video').paused`), 5000), '回来以后照常能放');
  await js(`document.querySelector('.overlay video').pause()`);
  if (host) await click('.actions .btn', '外部');
  if (host) ok(await until(() => sent('open.video').length > 0), '外部播放器：交给系统选应用打开 ' + JSON.stringify((sent('open.video')[0] || {}).p || {}).slice(0, 90));
  await click('.actions .btn', '下载');
  await click('.dl-eps .ep');
  await fits('选要下载的集');
  await click('.sheet-foot .btn.primary');
  const file = await until(() => c.call('download.list').then((l) => l.find((x) => x.state === 'done')), 40000);
  if (!host) ok(!!file, '下载完成：' + (file && file.file));
  else ok(file && path.dirname(file.file) === (ios ? host.downloads : path.join(host.downloads, '浮生缀影录')) && fs.statSync(file.file).size > 1000, '下载：存进系统的「下载/浮生缀影录」' + (file ? '（' + path.basename(file.file) + '）' : ''));
  if (host) ok(sent('alive').some((x) => x.p.on && /下载/.test(x.p.why)), '下载时让系统在后台留着程序，放完就不留了');
  await back();
  if (!await until(() => js(`!document.querySelector('.overlay')`), 3000)) await back();
  ok(await until(() => js(`!document.querySelector('.overlay')`), 5000), '返回键离开播放页');
  ok(await js('window.__back()') === false, '在首页再按返回键：回桌面');
  await click('[data-nav=downloads]');
  await fits('下载列表');
  await back();
  await click('[data-nav=live]');
  await until(() => js(`document.querySelectorAll('.ch').length > 0`));
  await fits('直播');
  await click('.ch');
  ok(await until(() => js(`(() => { const v = document.querySelector('.live video'); return !!v && v.currentTime > 0.3; })()`), 30000), '直播放出来了');
  await fits('看直播');
  await back();
  await click('.tabs .seg-item', '历史');
  await fits('历史');
}

async function desktop({ startHost, client, pages, ok, sleep, NODE, STAGE, OS, ARGS }) {
  const { BrowserWindow, session } = require('electron');
  const sent = (m) => host.seen.filter((x) => x.m === m);
  process.env.MOCK_PORT = '18080';
  require('./mock-server');
  console.log('# 界面：手机竖屏');
  const demo = path.join(__dirname, 'fixtures', 'py', 'demo.py');
  const host = await startHost({ node: NODE, root: STAGE, os: OS, args: ARGS, env: Object.assign({ EPHEMERA_TEST: '1' }, ENV), handlers: Object.assign(pages(), { pick: ({ dir }) => (dir ? null : [demo]) }) });
  const c = await client(host);

  const w = new BrowserWindow({ width: W, height: H, useContentSize: true });
  const errors = [];
  w.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  await w.loadURL('about:blank');
  const dbg = w.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Page.enable');
  await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await session.defaultSession.cookies.set({ url: host.ui.url, name: 'jzui', value: host.ui.token });
  if (OS === 'ios') await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__host = { dark: true }; window.webkit = { messageHandlers: { host: { postMessage() {} } } };' });
  const js = (x, gesture) => w.webContents.executeJavaScript(x, gesture);
  const shots = process.env.EPHEMERA_SHOTS;
  const shot = async (n) => { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); await sleep(700); const r = await dbg.sendCommand('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, n + '.png'), Buffer.from(r.data, 'base64')); };

  try {
    const denied = await fetch(host.ui.url + 'api', { method: 'POST', headers: { 'X-JZ': '1' }, body: '{}' });
    ok(denied.status === 403 || denied.status === 401, '没有凭据的请求不给用：' + denied.status);
    const px = (await c.call('app.info')).port;
    const from = async (origin) => (await fetch(`http://127.0.0.1:${px}/img?u=${Buffer.from(BASE + '/img/1.png').toString('base64url')}`, { headers: { Origin: origin } })).status;
    ok(await from(new URL(host.ui.url).origin) === 200 && await from('http://evil.example') === 403 && await from('http://127.0.0.1:1') === 403, '播放代理只认自己的界面，别的网页用不了');

    await w.loadURL(host.ui.url);
    await js('window.__insets(32, 0, 18, 0)');
    await steps({ js, shot, c, ok, sleep, host, os: OS, demo });

    console.log('# 系统');
    const bak = await c.call('data.export').catch((e) => e.message);
    ok(fs.readdirSync(OS === 'ios' ? host.downloads : path.join(host.downloads, '浮生缀影录')).some((f) => /\.json$/.test(f)), '导出备份：放进「下载/浮生缀影录」' + (typeof bak === 'string' ? '（' + path.basename(bak) + '）' : ''));
    await w.loadURL(host.ui.url);
    ok(await until(() => js(`document.querySelectorAll('.film .vcard').length > 5`), 20000), '界面被系统收走以后重新载入：照常能用');
    // 在后台停久了，系统收走端口和连接：回来以后点什么都得有回应
    const had = errors.length;
    host.notify('test.drop', {});
    await sleep(300);
    const down = await fetch(host.ui.url).then(() => false, () => true);
    const asked = js(`window.ephemera.invoke('app.info').then((x) => x.name, (e) => '出错：' + e.message)`);
    await sleep(1200);
    host.notify('resume', {});
    const said = await Promise.race([asked, sleep(15000).then(() => '一直没有回应')]);
    ok(down && said === '浮生缀影录', '端口被系统收走再回来：接着用（' + said + '）');
    ok(await js(`Promise.all(Array.from({ length: 12 }, () => window.ephemera.invoke('settings.get'))).then((x) => x.length)`) === 12, '后面的请求也都有回应');
    errors.length = had;
    host.notify('save', {});
    await sleep(500);
    ok(fs.existsSync(path.join(host.data, 'settings.json')) && JSON.parse(fs.readFileSync(path.join(host.data, 'settings.json'), 'utf8')).disclaimerAgreed === true, '切到后台：设置已经存好');
    c.call('app.relaunch').catch(() => {});
    ok(await until(() => sent('restart').length > 0), '重启应用：告诉系统重新打开');
    ok(!errors.length, '界面没有报错' + (errors.length ? '：' + [...new Set(errors)].slice(0, 3).join(' | ').slice(0, 400) : ''));
  } finally { w.destroy(); await host.stop(); }
}

module.exports = { desktop, steps, until, BASE, ENV };
