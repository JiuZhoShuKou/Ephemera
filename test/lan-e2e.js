'use strict';
// 局域网访问的端到端测试：真实启动程序 + 模拟源，在电脑上打开局域网观看，再用一个手机大小的浏览器窗口连进来走一遍
const path = require('path');
const fs = require('fs');
const os = require('os');
process.env.EPHEMERA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-lan-'));
process.env.MOCK_PORT = '18080';
const { app, BrowserWindow, clipboard } = require('electron');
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
process.env.EPHEMERA_CLIP_SECS = '6';
process.env.EPHEMERA_LAN_ADDR = '192.168.1.23'; // 测试环境里没有局域网网卡，给一个地址好让二维码出来
rec.barrage = async () => [];
const main = require('../src/main/main.js');
// 测试环境里的剪贴板不一定能用：把「复制」这个动作记下来，看点了以后要复制的是什么
const copied = [];
{ const orig = main.api['app.copy']; main.api['app.copy'] = (text) => { copied.push(String(text)); try { return orig(text); } catch { return true; } }; }

const OUT = process.env.E2E_OUT || path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mainWin = () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'));
let phone = null;
// 两个窗口各一套：d 是电脑上的窗口，m 是手机
const mk = (get) => {
  const js = (code) => get().webContents.executeJavaScript(code).catch((e) => { throw new Error(e.message + ' ← ' + code.slice(0, 160)); });
  const waitFor = async (code, ms = 12000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(`(async () => { try { return !!(await (${code})); } catch (e) { return false; } })()`)) return true; await sleep(250); } return false; };
  return {
    js, waitFor,
    click: (sel, idx = 0) => js(`(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${idx}]; if (!e) return false; e.click(); return true; })()`),
    clickText: (sel, text) => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.click(); return true; })()`),
    count: (sel) => js(`document.querySelectorAll(${JSON.stringify(sel)}).length`),
    shot: async (name) => { await waitFor(`!document.querySelector('.toast')`, 9000); try { get().moveTop(); get().focus(); } catch { /* 忽略 */ } await sleep(1300); fs.writeFileSync(path.join(OUT, name + '.png'), (await get().webContents.capturePage()).toPNG()); },
  };
};
const d = mk(mainWin);
const m = mk(() => phone);
// 这个窗口眼下有多少个合成层、一共多大（层越多，滚动、换界面时每一帧要拼的东西越多，也越占显存）
async function layersOf(win) {
  const dbg = win.webContents.debugger;
  const mine = !dbg.isAttached();
  if (mine) dbg.attach('1.3');
  let layers = [];
  const on = (e, method, p) => { if (method === 'LayerTree.layerTreeDidChange' && p.layers) layers = p.layers; };
  dbg.on('message', on);
  const cmd = (c, a) => Promise.race([dbg.sendCommand(c, a).catch(() => null), sleep(4000).then(() => null)]);
  try {
    await cmd('LayerTree.enable');
    await win.webContents.executeJavaScript(`(() => { const e = document.querySelector('.film') || document.scrollingElement; e.scrollTop += 1; void document.body.offsetHeight; e.scrollTop -= 1; return 1; })()`);
    win.webContents.invalidate();
    await Promise.race([win.webContents.capturePage(), sleep(3000)]);
    await sleep(700);
    const why = {};
    for (const l of layers.slice().sort((x, y) => y.width * y.height - x.width * x.height).slice(0, 400)) {
      const r = await cmd('LayerTree.compositingReasons', { layerId: l.layerId });
      const k = r && (r.compositingReasonIds || r.compositingReasons || []).join('+') || '?';
      why[k] = (why[k] || 0) + 1;
    }
    const mb = layers.reduce((n, l) => n + (l.drawsContent ? l.width * l.height * 4 : 0), 0) / 1048576;
    return { n: layers.length, mb: +mb.toFixed(1), why };
  } finally {
    await cmd('LayerTree.disable');
    dbg.removeListener('message', on);
    if (mine) try { dbg.detach(); } catch { /* 忽略 */ }
  }
}
const inv = async (name, ...args) => { const r = await d.js(`window.ephemera.invoke(${JSON.stringify(name)}, ...${JSON.stringify(args)}).then(r => ({ok:true, r}), e => ({ok:false, e: e.message}))`); if (!r.ok) throw new Error(r.e); return r.r; };
// 横向有没有被撑出屏幕：手机上最容易出的毛病
const fits = () => m.js(`(() => { const w = innerWidth; const bad = [...document.querySelectorAll('.app *')].filter(e => { if (e.closest('.rail-box, .chips, .seg.scroll, .backdrop, .hero-back, .pl, .vbar, .tools .search, [class*="heroart-"]') || getComputedStyle(e).visibility === 'hidden') return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.right > w + 1 || r.left < -1); }); return bad.length ? bad.slice(0, 4).map(e => e.className + ':' + Math.round(e.getBoundingClientRect().left) + '-' + Math.round(e.getBoundingClientRect().right)).join(' | ') : ''; })()`);

app.whenReady().then(async () => {
  for (let i = 0; i < 60 && !(mainWin() && !mainWin().webContents.isLoading()); i++) await sleep(200);
  await sleep(1200);
  const errors = [];
  mainWin().webContents.setBackgroundThrottling(false);
  // 窗口里有没有东西被裁掉：每个元素都得完整地待在窗口里面，窗口也不该出滚动条
  const clipped = () => d.js(`(() => { const main = document.querySelector('.sheet-main'); const mr = main.getBoundingClientRect(); const br = document.querySelector('.sheet-body').getBoundingClientRect(); const bad = [...document.querySelectorAll('.sheet-body .lan *')].filter(e => { const clip = e.closest('.lan-clip'); if (clip && clip.offsetHeight < 1) return false; const r = e.getBoundingClientRect(); return r.width && r.height && (r.top < mr.top + 0.5 || r.bottom > mr.bottom - 0.5 || r.left < mr.left - 0.5 || r.right > mr.right + 0.5 || r.top < br.top + 10 || r.bottom > br.bottom - 10); }); return (main.scrollHeight > main.clientHeight + 1 || main.scrollWidth > main.clientWidth + 1 ? '出了滚动条 ' : '') + bad.map(e => (e.className && e.className.baseVal === undefined ? e.className : e.tagName)).join(','); })()`);
  // 测试环境里没在前台的窗口不出新的画面，弹出的动画会停在半路：等够时间，再要一帧画面，让它演完了再量
  const settle = async () => { try { mainWin().moveTop(); mainWin().focus(); } catch { /* 忽略 */ } await sleep(1000); await mainWin().webContents.capturePage(); await sleep(150); await mainWin().webContents.capturePage(); };
  // 把窗口单独截一张大的，好放大了看
  const panelShot = async (name) => { await sleep(1400); const z = mainWin().webContents.getZoomFactor(); const q = await d.js(`(() => { const r = document.querySelector('.sheet-body').getBoundingClientRect(); return { x: r.left - 12, y: r.top - 12, width: r.width + 24, height: r.height + 24 }; })()`); const r = { x: Math.round(q.x * z), y: Math.round(q.y * z), width: Math.round(q.width * z), height: Math.round(q.height * z) }; fs.writeFileSync(path.join(OUT, name + '.png'), (await mainWin().webContents.capturePage(r)).toPNG()); };
  try {
    console.log('# 准备：导入源');
    await inv('settings.set', { disclaimerAgreed: true });
    await inv('lib.import', BASE + '/config.json', { mode: 'override', type: 'tvbox' });
    mainWin().webContents.reload();
    await sleep(1500);
    for (let i = 0; i < 60 && mainWin().webContents.isLoading(); i++) await sleep(200);
    ok(await d.waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 20`, 60000), '电脑：片库有内容了');
    ok(await d.waitFor(`document.querySelectorAll('.hot .vcard').length >= 6`, 40000), '电脑：首页榜单有内容了');

    {
      await d.waitFor(`!!document.querySelector('.backdrop .tint.on') && !!document.querySelector('.hero-bg.on')`, 15000);
      const sf = await d.js(`(() => { const one = (sel) => { const e = document.querySelector(sel); if (!e) return null; const c = getComputedStyle(e); return { data: /^url\\("data:image\\/png/.test(c.backgroundImage), filter: c.filter, raw: e.classList.contains('raw'), op: +c.opacity }; }; return { tint: one('.backdrop .tint.on'), hero: one('.hero-bg.on') }; })()`);
      ok(sf.tint && sf.tint.data && sf.tint.filter === 'none' && !sf.tint.raw, '电脑：背后跟着海报变色的那层光，铺的是事先算好的小虚化图，不带实时虚化');
      ok(sf.hero && sf.hero.data && sf.hero.filter === 'none' && !sf.hero.raw, '电脑：首页大图后面那一片也是');
      await settle();
      if (process.env.JZ_AB) {
        // 对照：同一张海报，先截「算好的小图」，再临时换回「原图 + 实时虚化」截一张，放在一起看差多少
        await d.js(`(() => { for (const e of document.querySelectorAll('.backdrop .tint, .backdrop .iris, .hero-bg')) e.style.animationPlayState = 'paused'; return 1; })()`);
        await settle();
        fs.writeFileSync(path.join(OUT, 'ab-soft.png'), (await mainWin().webContents.capturePage()).toPNG());
        await d.js(`(() => { const pic = document.querySelector('.hero-art img').src; for (const e of document.querySelectorAll('.backdrop .tint.on, .hero-bg.on')) { e.dataset.keep = e.style.backgroundImage; e.style.backgroundImage = 'url("' + pic + '")'; e.classList.add('raw'); } return 1; })()`);
        await sleep(1500);
        await settle();
        fs.writeFileSync(path.join(OUT, 'ab-raw.png'), (await mainWin().webContents.capturePage()).toPNG());
        await d.js(`(() => { for (const e of document.querySelectorAll('.backdrop .tint.on, .hero-bg.on')) { e.style.backgroundImage = e.dataset.keep; e.classList.remove('raw'); } for (const e of document.querySelectorAll('.backdrop .tint, .backdrop .iris, .hero-bg')) e.style.animationPlayState = ''; return 1; })()`);
      }
      await d.waitFor(`document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity && a.effect.getComputedTiming().iterations < 3).length === 0`, 8000);
      // 首页大图隔几秒自己换一张，换的那一两秒里正在动的几样各占一层：最多数三回，取最少的那回（没在换的时候）
      let L = await layersOf(mainWin());
      for (let i = 0; i < 3 && (L.n > 37 || !L.n); i++) { await sleep(2600); const again = await layersOf(mainWin()); if (again.n && (!L.n || again.n < L.n)) L = again; }
      console.log('    合成层', JSON.stringify(L));
      if (process.env.JZ_DIAG) console.log('    带虚化的', JSON.stringify(await d.js(`(() => { const out = {}; for (const e of document.querySelectorAll('.app *')) { for (const ps of [null, '::before', '::after']) { const c = getComputedStyle(e, ps); if (ps && c.content === 'none') continue; const r = e.getBoundingClientRect(); if (c.backdropFilter && c.backdropFilter !== 'none' && r.width) { const k = (e.className && e.className.baseVal === undefined ? e.tagName.toLowerCase() + '.' + String(e.className).trim().split(/\\s+/).join('.') : e.tagName) + (ps || ''); out[k] = (out[k] || 0) + 1; } } } const an = {}; for (const a of document.getAnimations()) { if (a.playState !== 'running') continue; const t = a.effect && a.effect.target; if (!t) continue; const k = t.tagName.toLowerCase() + '.' + String(t.className).trim().split(/\\s+/).join('.') + ':' + (a.animationName || a.transitionProperty || ''); an[k] = (an[k] || 0) + 1; } return { blur: out, running: an }; })()`)));
      const cv = await d.js(`(() => { const cards = [...document.querySelectorAll('.film .grid > .vcard')]; const c = getComputedStyle(cards[0]); const far = cards.filter((e) => !e.firstElementChild.checkVisibility({ contentVisibilityAuto: true })).length; return { cv: c.contentVisibility, clip: c.overflowClipMargin, n: cards.length, far }; })()`);
      ok(cv.cv === 'auto' && /72px/.test(cv.clip), `电脑：片库里离屏幕远的海报不排版不画（${cv.n} 张里眼下有 ${cv.far} 张歇着），放大和阴影留了 72 像素的余地`);
      ok(L.n > 0 && L.n <= 50, `电脑首页：一屏海报只占 ${L.n} 个合成层（${L.mb} MB），海报不再一张一层`);
    }

    console.log('# 电脑：鼠标放到海报上，右下角的播放钮');
    // 三角形要落在圆圈的正中（按重心算，三角形这样看上去才居中）。不光看排版数据，还把那一小块截下来数白色的三角占了哪些点；
    // 系统缩放 100%、125%、150% 各量一遍
    for (const z of [1, 1.25, 1.5]) {
      mainWin().webContents.setZoomFactor(z);
      await settle();
      await d.js(`document.querySelectorAll('.film .grid .vcard')[1].scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle();
      // 鼠标停在海报正中（海报是平的）和停在播放钮上（海报朝右下角歪到最厉害）各量一回
      for (const spot of [{ name: '鼠标在海报中间', fx: 0.5, fy: 0.5 }, { name: '鼠标就在播放钮上', px: 26, py: 26 }]) {
        const tag = `缩放 ${z * 100}%、${spot.name}`;
        mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
        await settle();
        const at = await d.js(`(() => { const r = document.querySelectorAll('.film .grid .vcard')[1].querySelector('.poster').getBoundingClientRect(); return ${spot.px ? `{ x: r.right - ${spot.px}, y: r.bottom - ${spot.py} }` : `{ x: r.left + r.width * ${spot.fx}, y: r.top + r.height * ${spot.fy} }`}; })()`);
        // 先挪到旁边再挪上去：窗口刚拿到鼠标时的第一下移动不一定算数
        mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x * z) - 14, y: Math.round(at.y * z) - 14 });
        await sleep(80);
        mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x * z), y: Math.round(at.y * z) });
        await settle();
        await sleep(450);
        await settle();
        const g = await d.js(`(() => { const card = document.querySelector('.film .grid .vcard:hover'); if (!card) return null; const p = card.querySelector('.play'); const s = p.querySelector('svg'); const a = p.getBoundingClientRect(); const b = s.getBoundingClientRect(); const c = getComputedStyle(p); return { op: +c.opacity, bf: c.backdropFilter, ml: getComputedStyle(s).marginLeft, dx: b.left + b.width / 2 - (a.left + a.width / 2), dy: b.top + b.height / 2 - (a.top + a.height / 2), x: a.left, y: a.top, w: a.width, h: a.height, rx: card.style.getPropertyValue('--rx'), ry: card.style.getPropertyValue('--ry') }; })()`);
        if (z === 1.5) {
          // 连着周围一圈截一张：放大的海报和它的阴影要完整，不能被卡片的边界裁掉
          const q = await d.js(`(() => { const r = document.querySelector('.film .grid .vcard:hover').getBoundingClientRect(); return { x: r.left - 60, y: r.top - 50, width: r.width + 120, height: r.height + 110 }; })()`).catch(() => null);
          if (q) fs.writeFileSync(path.join(OUT, `28-card-hover-${spot.px ? 'corner' : 'center'}.png`), (await mainWin().webContents.capturePage({ x: Math.round(q.x * z), y: Math.round(q.y * z), width: Math.round(q.width * z), height: Math.round(q.height * z) })).toPNG());
        }
        ok(!!g && g.op === 1, `${tag}：播放钮出来了${g ? `（海报歪了 ${parseFloat(g.rx || 0).toFixed(1)}°、${parseFloat(g.ry || 0).toFixed(1)}°）` : ''}`);
        if (!g) continue;
        ok(Math.abs(g.dx) < 0.3 && Math.abs(g.dy) < 0.3 && g.ml === '0px' && g.bf === 'none', `${tag}：图标那一格在圆圈正中（差 ${g.dx.toFixed(2)}、${g.dy.toFixed(2)}），没有再往一边推，圆圈底下也不垫虚化了`);
        // 截下圆圈那一块，只数圆圈里面那一圈（半径 10 个界面像素）里的纯白点，算它们的重心离圆心多远
        const rect = { x: Math.floor(g.x * z) - 2, y: Math.floor(g.y * z) - 2, width: Math.ceil(g.w * z) + 4, height: Math.ceil(g.h * z) + 4 };
        const img = await mainWin().webContents.capturePage(rect);
        fs.writeFileSync(path.join(OUT, `28-card-play-${z * 100}-${spot.px ? 'corner' : 'center'}.png`), img.toPNG());
        const { width, height } = img.getSize();
        const k = width / rect.width; // 截图上一个屏幕点占几个像素
        const px = img.toBitmap();
        const lum = (x, y) => { const o = (y * width + x) * 4; return Math.min(px[o], px[o + 1], px[o + 2]); };
        // 圆圈在哪儿也从截图上量（它比底下的海报亮），不拿排版给的坐标：两边要是差上一个像素，量出来的就不是「三角在不在圆心」了
        // 四个角上是海报（鼠标在附近时带一点高光），比它们明显亮的才算圆圈
        let bg = 0;
        for (const [qx, qy] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1], [1, 1], [width - 2, 1], [1, height - 2], [width - 2, height - 2]]) bg = Math.max(bg, lum(qx, qy));
        const edge = bg + 26;
        // 圆心取整块圆面的面积中心：只看最外一圈的话，边上一个半透明的点算不算进来，圆心就要晃半个像素
        let x0 = width; let x1 = -1; let y0 = height; let y1 = -1; let ax = 0; let ay = 0; let an = 0;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (lum(x, y) > edge) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; ax += x + 0.5; ay += y + 0.5; an++; }
        const cx = an ? ax / an : 0; const cy = an ? ay / an : 0;
        const round = Math.abs((x1 - x0 + 1) - g.w * z * k) <= 2.5 && Math.abs((y1 - y0 + 1) - g.h * z * k) <= 2.5 && Math.abs((x1 - x0) - (y1 - y0)) <= 2;
        ok(round, `${tag}：截图上圆圈是圆的，宽 ${x1 - x0 + 1}、高 ${y1 - y0 + 1}`);
        const rad = 10 * z * k;
        let sx = 0; let sy = 0; let n = 0;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > rad) continue;
          const v = lum(x, y);
          if (v > 215) { const wgt = v - 215; sx += (x + 0.5) * wgt; sy += (y + 0.5) * wgt; n += wgt; }
        }
        const offX = n ? (sx / n - cx) / (z * k) : 99;
        const offY = n ? (sy / n - cy) / (z * k) : 99;
        ok(n > 0 && Math.abs(offX) <= 0.5 && Math.abs(offY) <= 0.5, `${tag}：数出来白色三角的重心离圆心 ${offX.toFixed(2)}、${offY.toFixed(2)} 个界面像素`);
      }
    }
    mainWin().webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
    mainWin().webContents.setZoomFactor(1);
    await d.js(`document.querySelector('.film').scrollTo(0, 0)`);
    await settle();

    console.log('# 电脑：主页上的入口');
    ok(await d.count('.subbar .lan-btn') === 1 && await d.js(`(() => { const b = document.querySelector('.lan-btn'); return b.textContent.trim() === '' && !!b.querySelector('svg') && b.classList.contains('icon') && !b.querySelector('.lan-dot, i'); })()`), '影视页上面那一条里是一个普通的图标：没有字，没有圆点');
    ok(!(await inv('lan.state')).running && await d.js(`(() => { const b = document.querySelector('.lan-btn'); const g = document.createElement('i'); g.style.color = 'var(--ok)'; document.body.appendChild(g); const green = getComputedStyle(g).color; g.remove(); return !b.classList.contains('live') && !b.classList.contains('linked') && getComputedStyle(b.querySelector('svg')).animationName === 'none' && getComputedStyle(b, '::before').content === 'none' && getComputedStyle(b).color !== green; })()`), '默认关着，图标是平常的颜色，不动');
    await new Promise((resolve) => { const req = require('http').get('http://127.0.0.1:9980/login', (r) => { r.resume(); ok(false, '没打开时端口不该开着'); resolve(); }); req.on('error', () => { ok(true, '没打开时不占用端口'); resolve(); }); });
    await d.shot('29-home-lan-btn');
    {
      // 换界面的淡入：不光看写的时长，还把动画拨到某个时刻，看它那时候实际走到哪儿了——要看得出是「淡」进来的。
      // 上一版 33 毫秒（两帧）时就已经半透明、100 毫秒时九成，等于没有淡入
      const tok = await d.js(`(() => { const c = getComputedStyle(document.documentElement); const ms = (n) => { const v = c.getPropertyValue(n).trim(); return /ms$/.test(v) ? parseFloat(v) : parseFloat(v) * 1000; }; return { view: ms('--t-view'), rise: ms('--t-rise') }; })()`);
      ok(tok.view === 380 && tok.rise === 560, `换界面的淡入各处用同一套时长：透明度 ${tok.view} 毫秒，位移 ${tok.rise} 毫秒`);
      const probe = (cls, tag) => d.js(`(() => { const el = document.createElement('${tag || 'div'}'); el.className = '${cls}'; el.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px'; document.querySelector('.app').appendChild(el); const as = el.getAnimations(); const at = (t) => { for (const a of as) { a.pause(); a.currentTime = t; } const c = getComputedStyle(el); return { o: +(+c.opacity).toFixed(3), y: +(c.transform === 'none' ? 0 : new DOMMatrixReadOnly(c.transform).m42).toFixed(2) }; }; const r = { names: as.map((a) => a.animationName).sort().join(), a33: at(33), a100: at(100), a250: at(250), a379: at(379), a559: at(559) }; el.remove(); return r; })()`);
      const cv = await probe('fade-in');
      ok(cv.names === 'viewfade,viewrise' && cv.a33.o > 0.08 && cv.a33.o < 0.3 && cv.a100.o > 0.35 && cv.a100.o < 0.6 && cv.a250.o > 0.8 && cv.a250.o < 0.97 && cv.a379.o > 0.99,
        `淡入看得出来：33 毫秒时不透明度 ${cv.a33.o}，100 毫秒 ${cv.a100.o}，250 毫秒 ${cv.a250.o}，380 毫秒到头`);
      ok(cv.a33.y > 9 && cv.a100.y > 3 && cv.a100.y < 9 && cv.a250.y < 1.5 && cv.a559.y < 0.1, `位移先快后慢地停稳：从下面 16 像素上来，33 毫秒时还差 ${cv.a33.y}，100 毫秒 ${cv.a100.y}，250 毫秒 ${cv.a250.y}`);
      const vc = await probe('vcard');
      const vi = await probe('view-in');
      ok(JSON.stringify(vc) === JSON.stringify(cv) && JSON.stringify(vi) === JSON.stringify(cv), '切栏目、换一块内容、海报进来，走的是一模一样的这一套');
      // 切栏目时只演最外面那一层：页面在淡入，里面的大图、榜单、海报各自也带着淡入，叠在一起会越往里出来得越慢
      const layer = () => d.js(`(() => { const page = document.querySelector('.stage > *'); const all = document.getAnimations().filter((a) => /^view(fade|rise)$/.test(a.animationName)); const run = all.filter((a) => a.playState === 'running'); return { root: page.classList.contains('view-in'), run: run.length, onlyRoot: run.length > 0 && run.every((a) => a.effect.target === page), inner: page.querySelectorAll('.fade-in, .vcard, .empty').length, innerDone: all.filter((a) => a.effect.target !== page).every((a) => a.playState === 'finished') }; })()`);
      // 头一回切到别的栏目要多久（从点下去到新的一页画出来）
      const first = async (name) => d.js(`new Promise((res) => { const t = performance.now(); [...document.querySelectorAll('.tabs .seg-item')].find((x) => x.textContent.includes('${name}')).click(); const tick = () => { if (document.querySelector('.stage > *') && !document.querySelector('.stage > .film')) requestAnimationFrame(() => requestAnimationFrame(() => res(Math.round(performance.now() - t)))); else requestAnimationFrame(tick); }; tick(); })`);
      const tHis = await first('历史');
      await sleep(700);
      await d.clickText('.tabs .seg-item', '影视');
      await sleep(700);
      const tSrc = await first('源管理');
      await sleep(700);
      await d.clickText('.tabs .seg-item', '影视');
      await sleep(700);
      console.log(`    头一回切到历史：${tHis} 毫秒，源管理：${tSrc} 毫秒`);
      // 切栏目：旧的一页立刻让位，新的一页自己淡入、从下面滑上来；只演它这一层，里面带淡入的跟着一起出来。这里不用整屏交叠的那种过渡
      const layer2 = () => d.js(`(() => { const page = document.querySelector('.stage > *'); const all = document.getAnimations(); const run = all.filter((a) => /^view(fade|rise)$/.test(a.animationName) && a.playState === 'running'); return { root: page.classList.contains('view-in'), run: run.length, onlyRoot: run.length > 0 && run.every((a) => a.effect.target === page), inner: page.querySelectorAll('.fade-in, .vcard, .empty').length, vt: all.some((a) => a.effect && /view-transition/.test(a.effect.pseudoElement || '')), pages: document.querySelectorAll('.stage > *').length }; })()`);
      await d.clickText('.tabs .seg-item', '历史');
      await sleep(90);
      const l1 = await layer2();
      await d.clickText('.tabs .seg-item', '影视');
      await sleep(90);
      const l2 = await layer2();
      ok(l1.root && l1.onlyRoot && l1.run === 2 && l2.root && l2.onlyRoot && l2.run === 2 && l2.inner > 20 && l2.pages === 1, `切栏目：只有那一页自己在淡入，里面 ${l2.inner} 处带淡入的跟着它一起出来`);
      ok(!l1.vt && !l2.vt, '切栏目不用整屏交叠的过渡（那个只给点开片子、返回，和影视页换类型、换筛选用）');
      await settle();
      if (process.env.JZ_STRIP) {
        // 把切栏目的那一下拨到几个时刻各截一张，连起来看
        await d.clickText('.tabs .seg-item', '历史');
        await sleep(700);
        await d.clickText('.tabs .seg-item', '影视');
        await sleep(60);
        for (const t of [0, 40, 90, 150, 240, 400]) {
          await d.js(`(() => { for (const a of document.querySelector('.stage > *').getAnimations()) { a.pause(); a.currentTime = ${t}; } return 1; })()`);
          await sleep(120);
          fs.writeFileSync(path.join(OUT, `strip-${String(t).padStart(3, '0')}.png`), (await mainWin().webContents.capturePage()).toPNG());
        }
        await d.js(`(() => { for (const a of document.querySelector('.stage > *').getAnimations()) a.finish(); return 1; })()`);
        await settle();
      }
      // 页面里面换一块内容（这里是换类型）：新来的那一批自己淡入
      await d.js(`document.querySelector('.film').scrollTo(0, 0)`);
      const types = await d.js(`[...document.querySelectorAll('.subbar .types .seg-item')].map((e) => e.textContent.trim())`);
      // 换的过程中盯着看：不能先空掉、闪一下占位的色块再出来
      await d.js(`(() => { window.__flash = { sk: 0, empty: 0, n: 0 }; const page = document.querySelector('.film'); const look = () => { window.__flash.n++; if (page.querySelector('.grid .sk')) window.__flash.sk++; if (!page.querySelector('.grid .vcard')) window.__flash.empty++; }; window.__flashMo = new MutationObserver(look); window.__flashMo.observe(page, { childList: true, subtree: true }); return 1; })()`);
      await d.click('.subbar .types .seg-item', 1);
      // 点下去的那一刻：上面的滑块马上过去，下面的内容和版式先不动；新的取回来了，整屏新旧交叠着化过去
      const now = await d.js(`({ tab: document.querySelector('.subbar .types .seg-item.on').textContent.trim(), hero: !!document.querySelector('.film .hero'), cards: document.querySelectorAll('.film .grid .vcard').length })`);
      const quick = await d.waitFor(`document.querySelector('.lib-head .h2').textContent.trim() === '${types[1]}'`, 4000);
      const gh = await d.js(`(() => { const g = document.querySelector('.film .grid-ghost'); if (!g) return null; const c = getComputedStyle(g); const a = g.getAnimations()[0]; return { cards: g.querySelectorAll('.vcard').length, pe: c.pointerEvents, pos: c.position, dur: a ? a.effect.getComputedTiming().duration : 0, imgs: [...g.querySelectorAll('.poster img')].filter((x) => x.complete && x.naturalWidth > 0).length }; })()`);
      ok(gh && gh.cards >= 6 && gh.cards <= 48 && gh.pe === 'none' && gh.pos === 'absolute' && gh.dur === 420, `换的时候旧的那一格（${gh ? gh.cards : 0} 张，图都是现成的）叠在原处淡出去，${gh ? gh.dur : 0} 毫秒，不接鼠标`);
      const after = await d.js(`(() => { const as = document.getAnimations(); return { vt: as.some((a) => a.effect && /view-transition/.test(a.effect.pseudoElement || '')), grid: as.some((a) => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('grid') && !a.effect.target.closest('.grid-ghost') && a.effect.getComputedTiming().duration === 260), hero: !!document.querySelector('.film .hero') && document.querySelector('.film .hero').offsetParent !== null, hit: (() => { const e = document.querySelector('.subbar .types .seg-item'); const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && h !== document.documentElement; })() }; })()`);
      ok(await d.waitFor(`!document.querySelector('.film .grid-ghost')`, 3000), '淡完就撤掉，不留在页面里');
      ok(now.tab === types[1] && now.cards >= 20, `点「${types[1]}」的那一刻：选中的那块已经过去了，下面的海报没有先空掉`);
      ok(quick && !after.vt && after.grid && !after.hero && after.hit, '内容直接换上来，新的一格在底下淡进来（260 毫秒），旧的那一格叠在上面晚一点化掉；不用整屏的过渡，这期间页面上的按钮照常点得到');
      {
        await sleep(2600);
        const warm = await d.js(`!document.querySelector('.pop-warm')`);
        const t = await d.js(`new Promise((res) => { const t0 = performance.now(); document.querySelector('.site-btn').click(); requestAnimationFrame(() => requestAnimationFrame(() => res({ ms: Math.round(performance.now() - t0), rows: document.querySelectorAll('.popover .site-row').length, on: !!document.querySelector('.popover') }))); })`);
        console.log(`    点开「全部站点」到画出来：${t.ms} 毫秒，先摆 ${t.rows} 行`);
        ok(warm && t.on && t.rows > 0 && t.rows <= 24 && t.ms < 260, '「全部站点」点开：预热用的那份已经撤掉，下拉马上出来，先只摆头一屏的行');
        await sleep(1300);
        ok(await d.js(`document.querySelectorAll('.popover .site-row').length`) >= t.rows, '后面的行等展开完再补上');
        await d.js(`document.querySelector('.site-btn').click()`);
        await d.waitFor(`!document.querySelector('.popover')`, 3000);
      }
      if (process.env.JZ_TYPE) {
        await d.js(`document.querySelector('.film').scrollTo(0, 0)`); await sleep(800);
        let k = 0;
        for (const name of ['电影', '全部']) {
          await d.js(`[...document.querySelectorAll('.subbar .types .seg-item')].find((x) => x.textContent.trim() === '${name}').click()`);
          await d.waitFor(`!!document.querySelector('.film .grid-ghost')`, 3000);
          for (const t of [0, 60, 120, 180, 240, 300, 400]) {
            await d.js(`(() => { for (const a of document.getAnimations()) { const e = a.effect && a.effect.target; if (e && e.classList && (e.classList.contains('grid') || e.classList.contains('grid-ghost'))) { a.pause(); a.currentTime = Math.min(${t}, a.effect.getComputedTiming().duration - 1); } } return 1; })()`);
            await sleep(160);
            fs.writeFileSync(path.join(OUT, `type-${String(k++).padStart(2, '0')}-${t}.png`), (await mainWin().webContents.capturePage({ x: 0, y: 0, width: 1480, height: 620 })).toPNG());
          }
          await d.js(`(() => { for (const a of document.getAnimations()) { const e = a.effect && a.effect.target; if (e && e.classList && (e.classList.contains('grid') || e.classList.contains('grid-ghost'))) a.finish(); } return 1; })()`);
          await sleep(900);
        }
      }
      if (process.env.JZ_STRIP) {
        await d.click('.subbar .types .seg-item', 0);
        await sleep(1500);
        await d.click('.subbar .types .seg-item', 2);
        await d.waitFor(`document.getAnimations().some((a) => a.effect && /view-transition-new\\(root\\)/.test(a.effect.pseudoElement || ''))`, 4000);
        for (const t of [0, 80, 160, 260, 419]) {
          await d.js(`(() => { for (const a of document.getAnimations()) if (a.effect && /view-transition/.test(a.effect.pseudoElement || '')) { a.pause(); a.currentTime = ${t}; } return 1; })()`);
          await sleep(150);
          fs.writeFileSync(path.join(OUT, `vt-${String(t).padStart(3, '0')}.png`), (await mainWin().webContents.capturePage()).toPNG());
        }
        await d.js(`(() => { for (const a of document.getAnimations()) if (a.effect && /view-transition/.test(a.effect.pseudoElement || '')) a.finish(); return 1; })()`);
        await sleep(600);
        await d.click('.subbar .types .seg-item', 1);
        await sleep(1500);
      }
      const fl = await d.js(`(() => { window.__flashMo.disconnect(); return window.__flash; })()`);
      ok(fl.n > 0 && fl.sk === 0 && fl.empty === 0, `换类型的过程里海报没有先空掉再出来（盯了 ${fl.n} 次变动，没有一次是空的或是占位的色块）`);
      {
        // 类型、地区、年份：点一下就是底色和字很快地换过去，没有滑来滑去的滑块
        await d.js(`document.querySelector('.film .frow.area').scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await d.click('.film .frow.area .chips > .chip', 3);
        await sleep(700);
        const c = await d.js(`(() => { const box = document.querySelector('.film .frow.area .chips'); const on = box.querySelector('.chip.on'); const cs = getComputedStyle(on); return { pill: document.querySelectorAll('.film .chip-pill').length, label: on.textContent.trim(), bg: cs.backgroundColor, dur: cs.transitionDuration, one: box.querySelectorAll('.chip.on').length }; })()`);
        ok(c.pill === 0 && c.one === 1 && c.bg !== 'rgba(0, 0, 0, 0)' && c.dur.split(', ').every((x) => x === '0.16s'), `检索的标签点一下：${c.label} 的底色和字 160 毫秒换过去，没有滑块`);
        await d.click('.film .frow.area .chips > .chip', 0);
        await d.js(`document.querySelector('.film').scrollTo(0, 0)`);
        await d.waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 20`, 15000);
      }
      ok(await d.js(`!matchMedia('(prefers-reduced-motion: reduce)').matches || true`) && !/prefers-reduced-motion/.test(fs.readFileSync(path.join(__dirname, '..', 'src/renderer/style/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')), '动效不再跟着系统的「动画效果」开关走（系统关着动画时，淡入照样有），只听播放器自己的「减少动效」');
      await d.click('.subbar .types .seg-item', 0);
      await d.waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 20`, 15000);
      await settle();
    }
    await d.click('.lan-btn');
    ok(await d.waitFor(`!!document.querySelector('.lan') && !document.querySelector('.lan-qr')`), '点开是一个窗口');
    // 窗口进来、出去都是淡入淡出（透明度 + 一点位移），进和出一样长
    ok(await d.js(`(() => { const sc = document.querySelector('.scrim'); const body = document.querySelector('.sheet-body'); const read = (cls) => { sc.classList.add(cls); const a = getComputedStyle(sc); const b = getComputedStyle(body); const r = [a.transitionProperty, a.transitionDuration, b.transitionProperty, b.transitionDuration].join('|'); sc.classList.remove(cls); return r; }; return sc.classList.contains('quick') && read('sheet-enter-active') === 'opacity|0.16s|transform, opacity|0.24s, 0.16s' && read('sheet-leave-active') === 'opacity|0.13s|transform, opacity|0.13s, 0.13s'; })()`), '点图标：窗口淡入得轻快（160 毫秒，位移 240 毫秒）；点关闭：130 毫秒就收掉');
    ok(await d.js(`(() => { const p = document.createElement('div'); p.className = 'popover quick pop-enter-active'; document.body.appendChild(p); const a = getComputedStyle(p).transitionDuration; p.className = 'popover pop-enter-active'; const b = getComputedStyle(p).transitionDuration; p.remove(); return a + ' / ' + b; })()`) === '0.16s, 0.24s / 0.38s, 0.56s', '下载的小窗口同样快一点；别的下拉、窗口不变');
    ok(await d.js(`document.querySelector('.sheet-body').innerText.replace(/\\s+/g, '')`) === '开启局域网联动', '窗口里只有一行「开启局域网联动」和开关，没有别的话');
    await settle();
    let cut = await clipped();
    ok(!cut, '关着的时候：字和开关都完整，没有被窗口的边裁到' + (cut ? '：' + cut : ''));
    ok(await d.js(`(() => { const b = document.querySelector('.sheet-body').getBoundingClientRect(); const s = document.querySelector('.lan-switch').getBoundingClientRect(); const sw = document.querySelector('.lan-switch .sw').getBoundingClientRect(); const t = document.querySelector('.lan-switch span').getBoundingClientRect(); return s.top - b.top >= 16 && b.bottom - s.bottom >= 16 && sw.height === 26 && t.height >= 20 && Math.abs((s.top - b.top) - (b.bottom - s.bottom)) <= 6 && Math.abs(s.left + s.width / 2 - (b.left + b.width / 2)) < 2; })()`), '这一行上下左右都留着同样的空，开关和字是完整的高度');
    await d.shot('30-lan-off');
    await panelShot('30b-lan-off-panel');
    await d.js(`document.querySelector('.lan .sw input').click()`);
    ok(await d.js(`(() => { const el = document.querySelector('.lan-more'); const was = el.classList.contains('open'); const read = (on) => { el.classList.toggle('open', on); const m = getComputedStyle(el); const i = getComputedStyle(document.querySelector('.lan-inner')); return [m.transitionProperty, m.transitionDuration, i.transitionProperty, i.transitionDuration].join('|'); }; const a = read(true); const b = read(false); el.classList.toggle('open', was); return a === 'grid-template-rows|0.56s|opacity, transform|0.38s, 0.56s' && b === 'grid-template-rows|0.26s|opacity, transform|0.13s, 0.26s'; })()`), '点开关：打开时下面那一块顺着长出来、里面的东西淡入（和别处同一套时长）；关掉时收得快（130 毫秒淡掉，260 毫秒收回）');
    {
      // 开关里的圆钮和顶上「影视 / 历史 / 源管理」那块滑块是同一种走法：靠左右两条边定位，前沿 380 毫秒先到，后沿 700 毫秒跟上
      const segSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/Seg.vue'), 'utf8');
      const sw = await d.js(`(() => { const box = document.querySelector('.lan .sw'); const k = getComputedStyle(box.querySelector('i'), '::after'); const pill = getComputedStyle(document.querySelector('.tabs .pill')); return { on: box.querySelector('input').checked, prop: k.transitionProperty, dur: k.transitionDuration, fn: k.transitionTimingFunction.split('), ')[0].replace(/\\)$/, '') + ')', pillProp: pill.transitionProperty, pillFn: pill.transitionTimingFunction.split('), ')[0].replace(/\\)$/, '') + ')' }; })()`);
      ok(segSrc.includes(`'700ms, 380ms, 320ms' : '380ms, 700ms, 320ms'`) && sw.on && sw.prop.startsWith('left, right') && sw.dur.startsWith('0.7s, 0.38s') && sw.pillProp.startsWith('left, right') && sw.fn === sw.pillFn,
        `开关打开：圆钮右边那条边先到（${sw.dur.split(', ')[1]}），左边慢慢跟上（${sw.dur.split(', ')[0]}），先拉长再收拢——和顶上那块滑块同样的边、同样的时长、同一条曲线`);
      await settle();
      const geo = await d.js(`(() => { const i = document.querySelector('.lan .sw i'); const k = getComputedStyle(i, '::after'); return { l: parseFloat(k.left), r: parseFloat(k.right), w: i.getBoundingClientRect().width }; })()`);
      ok(geo.l === 21 && geo.r === 3 && geo.w === 44, '停稳以后圆钮靠在右边，还是原来那么大');
    }
    ok(await d.waitFor(`!!document.querySelector('.lan-qr svg path') && /^http:\\/\\/192\\.168\\.1\\.23:\\d+$/.test(document.querySelector('.lan-url').textContent.trim())`, 15000), '打开后出现二维码和地址');
    ok(await d.js(`document.querySelector('.lan-more').classList.contains('open')`), '下面那一块是展开的');
    const st = await inv('lan.state');
    ok(st.running && /^\d{4}$/.test(st.password) && await d.js(`document.querySelector('.lan-digits').textContent.trim()`) === st.password, `校验码是四位数字，端口 ${st.port}`);
    ok(await d.js(`document.querySelector('.sheet-body').innerText.replace(/\\s+/g, '')`) === '开启局域网联动' + `http://192.168.1.23:${st.port}` + '校验码' + st.password, '打开以后也只有地址和校验码，没有提醒的话');
    await settle();
    cut = await clipped();
    ok(!cut, '开着的时候：字、开关、二维码、校验码都完整，没有被裁到' + (cut ? '：' + cut : ''));
    ok(await d.js(`(() => { const b = document.querySelector('.sheet-body').getBoundingClientRect(); const s = document.querySelector('.lan-switch').getBoundingClientRect(); return s.top - b.top >= 16 && document.querySelector('.lan-switch .sw').getBoundingClientRect().height === 26; })()`), '打开以后最上面那一行还是完整的');
    ok(!(await d.count('.lan-code .btn, .lan [title*="换一个"]')), '没有「换一个校验码」的按钮');
    // 地址和校验码：点一下就复制；鼠标放上去不弹任何字
    ok(await d.js(`[...document.querySelectorAll('.lan, .lan *')].every(e => !e.hasAttribute('title') && !e.hasAttribute('data-tip'))`), '窗口里没有哪一处鼠标放上去会弹出字来');
    copied.length = 0;
    await d.click('.lan-digits');
    ok(await d.waitFor(`[...document.querySelectorAll('.toast')].some(e => e.textContent.includes('已复制'))`, 4000) && copied.join() === st.password, '点一下校验码：复制的就是这四位数字，并提示「已复制」');
    copied.length = 0;
    await d.click('.lan-url');
    await sleep(500);
    ok(copied.join() === `http://192.168.1.23:${st.port}`, '点一下地址：复制的是地址');

    ok(await d.js(`(() => { const u = getComputedStyle(document.querySelector('.lan-url')); const c = getComputedStyle(document.querySelector('.lan-digits')); return u.cursor === 'pointer' && c.cursor === 'pointer' && c.transitionDuration.includes('0.38s'); })()`), '两处都是可以点的样子');
    ok(await d.js(`(() => { const box = document.querySelector('.sheet-body').getBoundingClientRect(); const mid = box.left + box.width / 2; return ['.lan-switch', '.lan-qr', '.lan-url', '.lan-digits'].every(q => { const r = document.querySelector(q).getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - mid) < 3; }); })()`), '开关、二维码、地址、校验码都在正中间一条线上');
    ok(await d.js(`(() => { const q = document.querySelector('.lan-qr'); const c = getComputedStyle(q); return !q.classList.contains('glass') && c.backdropFilter === 'none' && c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.backgroundImage === 'none' && c.boxShadow === 'none' && getComputedStyle(q, '::before').content === 'none' && getComputedStyle(q, '::after').content === 'none'; })()`), '二维码底下没有那块玻璃了：没有底色、模糊、高光和阴影');
    ok(await d.js(`(() => { const p = document.querySelectorAll('.lan-qr svg path'); return p.length === 2 && /a0\\.5 0\\.5/.test(p[0].getAttribute('d')) && /a2\\.2 2\\.2/.test(p[1].getAttribute('d')) && getComputedStyle(p[0]).fill === getComputedStyle(document.querySelector('.lan')).color; })()`), '二维码本身的样子没变：码点还是连成一片的圆角，三个定位角是圆角方框');
    await d.shot('31-lan-on');
    {
      await sleep(700); // 颜色是渐变过去的
      const ic = await d.js(`(() => { const b = document.querySelector('.lan-btn'); const g = document.createElement('i'); g.style.color = 'var(--ok)'; document.body.appendChild(g); const green = getComputedStyle(g).color; g.remove(); const sv = getComputedStyle(b.querySelector('svg')); const gl = getComputedStyle(b, '::before'); return { live: b.classList.contains('live'), linked: b.classList.contains('linked'), color: getComputedStyle(b).color, green, beat: sv.animationName, beatN: sv.animationIterationCount, glow: gl.animationName, glowN: gl.animationIterationCount, wave: !!b.querySelector('.lan-wave'), text: b.textContent.trim(), tip: getComputedStyle(b, '::after').content }; })()`);
      ok(ic.live && ic.color === ic.green && ((c) => c && c[2] > c[1] * 1.5 && c[2] > c[3] * 1.5)(/^rgb\((\d+), (\d+), (\d+)\)$/.exec(ic.green) && /^rgb\((\d+), (\d+), (\d+)\)$/.exec(ic.green).map(Number)), `联动开着：主页上的图标变绿了（${ic.color}）`);
      ok(/^lanbeat/.test(ic.beat) && ic.beatN === 'infinite' && /^langlow/.test(ic.glow) && ic.glowN === 'infinite' && !ic.linked && !ic.wave && ic.text === '', '并且一直带着一点动静：图标和底下那团淡淡的绿光缓缓地一呼一吸；还没有设备连着，没有波纹，也没有字和圆点');
      ok(/局域网联动/.test(ic.tip), '鼠标放上去的提示还在（没有被动效占掉）');
    }
    await panelShot('31c-lan-on-panel');
    // 系统缩放 125%、150% 的屏幕上也不能裁到
    for (const z of [1.25, 1.5]) {
      mainWin().webContents.setZoomFactor(z);
      await settle();
      cut = await clipped();
      ok(!cut && await d.js(`(() => { const b = document.querySelector('.sheet-body').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth; })()`), `缩放 ${z * 100}% 时窗口里的东西也都完整` + (cut ? '：' + cut : ''));
      if (z === 1.5) await panelShot('31d-lan-on-zoom150');
    }
    mainWin().webContents.setZoomFactor(1);
    await settle();
    // 这种样子的二维码扫不扫得出来：把它截下来，交给识别引擎认一遍
    {
      const rect = await d.js(`(() => { const r = document.querySelector('.lan-qr').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()`);
      const png = path.join(OUT, '31b-lan-qr.png');
      fs.writeFileSync(png, (await mainWin().webContents.capturePage(rect)).toPNG());
      let got = null;
      try { got = JSON.parse(require('child_process').execFileSync('python3', ['-I', path.join(__dirname, 'qr-decode.py'), png], { encoding: 'utf8', timeout: 60000 }).trim() || 'null'); } catch { got = null; }
      if (!got) console.log('    · 这台机器上没有识别二维码用的 OpenCV，跳过');
      else {
        const want = `http://192.168.1.23:${st.port}/?k=${st.password}`;
        const hit = got.filter((g) => g[1] === want).map((g) => g[0]);
        ok(hit.length > 0, '这种样子的二维码认得出来，内容是带校验码的地址：' + (hit.join('、') || '没认出来 ' + JSON.stringify(got)));
        ok(hit.some((h) => /asis/.test(h)), '不用反色、原样就能认（深色主题下是亮点暗底）：' + hit.filter((h) => /asis/.test(h)).join('、'));
      }
    }
    const URL0 = `http://127.0.0.1:${st.port}`;
    const URLI = `http://127.0.0.1:${st.imgPort}`;

    console.log('# 手机：校验码页');
    phone = new BrowserWindow({ width: 390, height: 844, x: 1060, y: 20, useContentSize: true, show: true, webPreferences: { partition: 'lan-phone', contextIsolation: true, backgroundThrottling: false } });
    mainWin().webContents.setBackgroundThrottling(false);
    phone.webContents.on('console-message', (e) => { if (e.level === 'error' || /error/i.test(String(e.level))) errors.push(e.message + ' @' + String(e.sourceId || '').split('/').pop() + ':' + e.lineNumber); });
    // 按手机的样子来：窄屏、触屏、没有悬停
    await phone.loadURL('about:blank');
    const dbg = phone.webContents.debugger;
    dbg.attach('1.3');
    for (const [cmd, arg] of [['Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }], ['Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }], ['Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] }]]) {
      const r = await Promise.race([dbg.sendCommand(cmd, arg).then(() => 'ok', (e) => e.message), sleep(5000).then(() => '没回应')]);
      if (r !== 'ok') console.log('    …' + cmd + '：' + r);
    }
    // 电脑上换成浅色主题：手机的校验码页跟着是浅色
    await inv('settings.set', { theme: 'light' });
    await Promise.race([phone.loadURL(URL0 + '/'), sleep(15000)]);
    ok(phone.webContents.getURL().endsWith('/login') && await m.waitFor(`!!document.querySelector('#p')`), '没输过校验码：先到校验码页');
    ok(await m.js(`getComputedStyle(document.body).backgroundColor`) === 'rgb(246, 245, 247)' && await m.js(`document.documentElement.dataset.theme`) === 'light', '电脑是浅色主题，这一页也是浅色');
    await m.shot('32b-phone-code-light');
    await inv('settings.set', { theme: 'dark' });
    await Promise.race([phone.loadURL(URL0 + '/'), sleep(15000)]);
    await m.waitFor(`!!document.querySelector('#p')`);
    ok(await m.js(`getComputedStyle(document.body).backgroundColor`) === 'rgb(0, 0, 0)', '电脑换回深色，这一页也跟着换回深色');
    ok(await m.js(`(() => { const p = document.querySelector('#p'); return document.querySelectorAll('input').length === 1 && document.body.innerText.trim() === '校验码' && p.type === 'text' && !document.querySelector('img, h1, h2, button, a, label'); })()`), '整页只有一个输入框（里面一句「校验码」）：没有图标、名字、按钮和说明文字，输的数字不会被遮住');
    // 和播放器是不是一个风格：拿播放器里的东西来比，而不是凭感觉
    ok(await m.js(`(() => { const c = getComputedStyle(document.querySelector('.jz-cap')); const i = getComputedStyle(document.querySelector('#p')); const root = getComputedStyle(document.documentElement); const bd = document.querySelector('.backdrop'); return c.backdropFilter.includes('blur') && parseFloat(c.borderTopLeftRadius) >= 27 && c.boxShadow !== 'none' && getComputedStyle(document.querySelector('.jz-cap'), '::before').content !== 'none' && getComputedStyle(document.querySelector('.jz-cap')).animationName === 'jz-fade, jz-rise' && getComputedStyle(document.querySelector('.jz-cap')).animationDuration === '0.38s, 0.56s' && parseFloat(getComputedStyle(document.querySelector('.jz-field')).borderTopLeftRadius) >= 20 && getComputedStyle(document.querySelector('.jz-field')).backgroundColor !== 'rgba(0, 0, 0, 0)' && !!bd && getComputedStyle(bd).position === 'fixed' && bd.querySelectorAll('.iris').length === 4 && getComputedStyle(bd.querySelector('.iris')).animationName === 'drift' && getComputedStyle(document.body).fontFamily === root.getPropertyValue('--font').trim() && [...document.styleSheets].some(x => /assets\\/index-.*\\.css$/.test(x.href || '')); })()`), '用的是播放器自己的那份样式：流动的背景、带一圈高光的玻璃胶囊、里面一格输入、同样的字体');
    ok(await m.js(`(() => { const r = document.querySelector('#p').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - innerWidth / 2) < 2 && Math.abs(r.top + r.height / 2 - innerHeight / 2) < 60; })()`), '输入框在正中间');
    await m.shot('32-phone-code');
    const type = (v) => m.js(`(() => { const p = document.querySelector('#p'); p.value = ${JSON.stringify(v)}; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await type(st.password === '0000' ? '1111' : '0000');
    ok(await m.waitFor(`document.querySelector('#e').textContent === '校验码不对' && document.querySelector('#e').classList.contains('on') && document.querySelector('#p').value === '' && document.querySelector('.jz-cap').classList.contains('bad')`), '输满四位自动校验，不对就晃一下、在底下弹一条提示（和播放器里的提示一个样子）、清空重输');
    ok(await m.js(`!document.querySelector('.jz-slots b.on') && !document.querySelector('.jz-field').classList.contains('typed')`), '输错以后四位数字退回去，「校验码」三个字回来');
    phone.moveTop(); phone.focus();
    await sleep(700);
    await phone.webContents.capturePage();
    {
      // 提示里的字是不是在气泡的正中间：不看排版数据，直接数截图上红字占了哪几行
      const img = await phone.webContents.capturePage();
      fs.writeFileSync(path.join(OUT, '32c-phone-code-wrong.png'), img.toPNG()); // 提示只停留几秒，直接截
      const { width, height } = img.getSize();
      const k = width / 390;
      const box = await m.js(`(() => { const r = document.querySelector('#e').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
      const px = img.toBitmap();
      let top = -1;
      let bottom = -1;
      for (let y = Math.floor(box.t * k); y < Math.min(height, Math.ceil((box.t + box.h) * k)); y++) {
        for (let x = Math.floor(box.l * k); x < Math.ceil((box.l + box.w) * k); x++) {
          const i = (y * width + x) * 4; // BGRA
          if (px[i + 2] > 190 && px[i + 1] < 120 && px[i] < 120) { if (top < 0) top = y; bottom = y; break; }
        }
      }
      const inkMid = (top + bottom + 1) / 2 / k;
      const boxMid = box.t + box.h / 2;
      ok(top >= 0 && Math.abs(inkMid - boxMid) <= 1, `「校验码不对」几个字在气泡的正中间：字的中线离气泡的中线 ${(inkMid - boxMid).toFixed(1)} 像素（气泡高 ${box.h.toFixed(0)}）`);
    }
    await type(st.password.slice(0, 3));
    await sleep(300);
    ok(await m.js(`document.querySelector('#p').value`) === st.password.slice(0, 3) && phone.webContents.getURL().endsWith('/login'), '没输满不会提交');
    ok(await m.js(`(() => { const on = [...document.querySelectorAll('.jz-slots b.on')]; const c = getComputedStyle(document.querySelector('.jz-slots b')); return on.map(e => e.textContent).join('') === ${JSON.stringify(st.password.slice(0, 3))} && document.querySelectorAll('.jz-slots b').length === 4 && c.transitionProperty === 'opacity, transform' && c.transitionDuration === '0.22s, 0.44s' && c.willChange === 'transform, opacity' && getComputedStyle(document.querySelector('.jz-caret')).transitionProperty === 'transform' && document.querySelector('.jz-field').classList.contains('typed'); })()`), '输的数字一位一位弹上来（每一位都有自己的动画），原样显示');
    phone.moveTop(); phone.focus();
    await sleep(500);
    await phone.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, '32d-phone-code-typing.png'), (await phone.webContents.capturePage()).toPNG());
    // 输对以后：从按下最后一位到看见内容，中间不能是一片空白，也不能冒出「还没有影视源」
    const t0 = Date.now();
    await type(st.password);
    let tShell = 0;
    let tCards = 0;
    let blank = 0;
    let sawEmpty = false;
    let sawWait = false;
    let sawSk = false;
    while (Date.now() - t0 < 30000) {
      const s = await phone.webContents.executeJavaScript(`({ wait: [...document.querySelectorAll('.jz-spin, .jz-cap .spinner')].some(e => getComputedStyle(e).display !== 'none'), app: !!document.querySelector('.app'), empty: !!document.querySelector('.film .empty'), sk: document.querySelectorAll('.film .sk').length, cards: document.querySelectorAll('.film .vcard').length, code: !!document.querySelector('#p') && getComputedStyle(document.querySelector('#p')).display !== 'none' })`).catch(() => null);
      if (s) {
        if (s.empty) sawEmpty = true;
        if (s.wait) sawWait = true;
        if (s.sk) sawSk = true;
        if (!s.wait && !s.app && !s.code) blank++;
        if (s.app && !tShell) tShell = Date.now() - t0;
        if (s.cards >= 6) { tCards = Date.now() - t0; break; }
      }
      await sleep(30);
    }
    ok(tCards > 0 && tCards < 5000, `输对校验码到看见海报：${tCards} 毫秒（界面出来 ${tShell} 毫秒）`);
    ok(sawWait && blank <= 2, '中间一直有东西在：先是转圈，然后是界面' + (blank ? `（有 ${blank} 次取样是空的）` : ''));
    ok(!sawEmpty, '没有冒出「还没有影视源」这种让人以为什么都没有的画面');
    ok(await m.js(`!!document.getElementById('jz-boot') && document.documentElement.dataset.theme === 'dark'`), '源的清单和设置是跟着页面一起到的');
    ok(await m.waitFor(`!!document.querySelector('.app.web')`, 20000), '进到播放器');
    ok(await d.waitFor(`!!document.querySelector('.lan-linked') && document.querySelector('.lan-linked').textContent.includes('1 台设备已连接')`, 10000), '电脑上的窗口显示连上了 1 台设备');
    await d.shot('33-lan-connected');
    await d.click('.lan-close');
    ok(await d.waitFor(`!document.querySelector('.lan') && (() => { const b = document.querySelector('.lan-btn'); return b.classList.contains('linked') && /^lanbeat/.test(getComputedStyle(b.querySelector('svg')).animationName) && /^langlow/.test(getComputedStyle(b, '::before').animationName) && !!b.querySelector('.lan-wave') && /^lanring/.test(getComputedStyle(b.querySelector('.lan-wave')).animationName) && !b.querySelector('.lan-dot') && b.textContent.trim() === ''; })()`), '关掉窗口：图标还是绿的、还在呼吸；有设备连着，多了一圈往外荡开的波纹，没有圆点');
    await d.shot('33b-home-lan-linked');
    {
      // 把图标那一小块单独截几张放大了看（呼吸的不同时刻）
      const q = await d.js(`(() => { const r = document.querySelector('.lan-btn').getBoundingClientRect(); return { x: Math.round(r.left - 14), y: Math.round(r.top - 14), width: Math.round(r.width + 28), height: Math.round(r.height + 28) }; })()`);
      for (let i = 0; i < 4; i++) { fs.writeFileSync(path.join(OUT, `33c-lan-icon-${i}.png`), (await mainWin().webContents.capturePage(q)).toPNG()); await sleep(800); }
    }

    console.log('# 手机：影视页');
    ok(await m.waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 12`, 30000), '片库出来了，' + await m.count('.film .grid .vcard') + ' 部');
    {
      await m.waitFor(`!!document.querySelector('.backdrop .tint.on') && !!document.querySelector('.hero-bg.on')`, 15000);
      const sf = await m.js(`(() => { const one = (sel) => { const e = document.querySelector(sel); if (!e) return null; const c = getComputedStyle(e); return { data: /^url\\("data:image\\/png/.test(c.backgroundImage), filter: c.filter, raw: e.classList.contains('raw'), op: +c.opacity }; }; return { tint: one('.backdrop .tint.on'), hero: one('.hero-bg.on') }; })()`);
      ok(sf.tint && sf.tint.data && sf.tint.filter === 'none' && !sf.tint.raw && sf.hero && sf.hero.data && sf.hero.filter === 'none' && !sf.hero.raw, '手机：背后的光和大图后面那一片同样是算好的小图（海报端口的图页面读得到），不用手机每一帧现算虚化');
      // 等进场的淡入、海报到了以后的淡入都演完再数：正在动的东西各占一层，那是一时的
      await m.waitFor(`document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity && a.effect.getComputedTiming().iterations < 3).length === 0`, 8000);
      await sleep(400);
      // 首页大图隔几秒自己换一张，换的那一两秒里正在动的几样各占一层：数三回，取最少的那回（没在换的时候）
      let L = await layersOf(phone);
      for (let i = 0; i < 3 && (L.n > 56 || !L.n); i++) { await sleep(2600); const again = await layersOf(phone); if (again.n && (!L.n || again.n < L.n)) L = again; }
      console.log('    合成层', JSON.stringify(L));
      if (process.env.JZ_DIAG) console.log('    带虚化的', JSON.stringify(await m.js(`(() => { const out = {}; for (const e of document.querySelectorAll('.app *')) { for (const ps of [null, '::before', '::after']) { const c = getComputedStyle(e, ps); if (ps && c.content === 'none') continue; const r = e.getBoundingClientRect(); if (c.backdropFilter && c.backdropFilter !== 'none' && r.width) { const k = e.tagName.toLowerCase() + '.' + String(e.className).trim().split(/\\s+/).join('.') + (ps || ''); out[k] = (out[k] || 0) + 1; } } } const sc = {}; for (const e of document.querySelectorAll('.app *')) { const c = getComputedStyle(e); if (/(auto|scroll)/.test(c.overflowX + c.overflowY) && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) { const k = e.tagName.toLowerCase() + '.' + String(e.className).trim().split(/\\s+/).join('.'); sc[k] = (sc[k] || 0) + 1; } } return { blur: out, scrollers: sc }; })()`)));
      if (process.env.JZ_DIAG) console.log('    动画', JSON.stringify(await m.js(`(() => { const an = {}; for (const a of document.getAnimations()) { const t = a.effect && a.effect.target; if (!t) continue; const k = a.playState + ' ' + t.tagName.toLowerCase() + '.' + String(t.className).trim().split(/\\s+/).slice(0, 3).join('.') + ':' + (a.animationName || a.transitionProperty || ''); an[k] = (an[k] || 0) + 1; } return an; })()`)));
      ok(L.n > 0 && L.n <= 60, `手机首页：合成层 ${L.n} 个（${L.mb} MB）`);
    }
    ok(await m.js(`[...document.querySelectorAll('.tabs .seg-item')].map(e => e.textContent.trim()).join(',')`) === '影视,历史', '导航只有影视和历史，直播、源管理留在电脑上');
    ok(await m.count('.tools .tb') === 0 && await m.count('.tools .search') === 1 && !(await m.count('.lan-btn')), '右上只有搜索，没有直播、下载、设置，也没有局域网入口');
    ok(await m.waitFor(`!!document.querySelector('.hero-title') && !!document.querySelector('.hero-art img')`), '大图在');
    ok(await m.waitFor(`document.querySelectorAll('.hot .vcard').length >= 6`, 20000), '热播榜单在');
    ok(await m.js(`(() => { const g = document.querySelector('.film .grid'); const cols = getComputedStyle(g).gridTemplateColumns.split(' ').length; return cols === 3; })()`), '海报墙一行三张');
    ok(await m.waitFor(`[...document.querySelectorAll('.film .vcard img')].filter(i => i.complete && i.naturalWidth > 0).length >= 6`, 20000) && await m.js(`[...document.querySelectorAll('.film .vcard img')].every(i => i.src.startsWith(${JSON.stringify(URLI)}))`), '海报从电脑那边取（走海报的端口），能显示');
    ok(await m.js(`document.documentElement.classList.contains('no-lens') && getComputedStyle(document.querySelector('.tabs')).backdropFilter.includes('blur')`), '顶栏还是那块毛玻璃');
    let bad = await fits();
    ok(!bad, '没有东西被撑到屏幕外面' + (bad ? '：' + bad : ''));
    await m.shot('34-phone-home');
    await m.js(`document.querySelector('.filters').scrollIntoView({ block: 'start' })`);
    await sleep(500);
    ok(await m.js(`(() => { const c = document.querySelector('.filters .frow.genre .chips'); return c.scrollWidth > c.clientWidth && c.offsetHeight < 40; })()`), '检索的每一行排成一条横着划');
    await m.shot('35-phone-filters');
    await m.clickText('.subbar .seg-item', '电影');
    ok(await m.waitFor(`document.querySelector('.lib-head .h2').textContent === '电影' && document.querySelector('.hero').offsetParent === null`), '按类型看：电影');
    await m.clickText('.filters .frow.area .chips > .chip', '日本');
    ok(await m.waitFor(`document.querySelector('.filters .frow.area .chips > .chip.on').textContent === '日本'`), '按地区筛');
    bad = await fits();
    ok(!bad, '筛选以后也没有被撑出去' + (bad ? '：' + bad : ''));
    await m.shot('36-phone-filtered');
    await m.clickText('.subbar .seg-item', '全部');
    await m.clickText('.filters .frow.area .chips > .chip', '全部');
    await m.waitFor(`!!document.querySelector('.hero')`);

    console.log('# 手机：搜索');
    await m.js(`document.querySelector('.tools .search input').focus()`);
    ok(await m.waitFor(`!!document.querySelector('.search-panel') && getComputedStyle(document.querySelector('.tabs')).display === 'none'`), '点搜索：整条顶栏让给输入框');
    await sleep(700);
    ok(await m.js(`(() => { const r = document.querySelector('.search-panel').getBoundingClientRect(); return r.left >= 8 && r.right <= innerWidth - 8; })()`), '搜索面板不出屏幕');
    await m.shot('37-phone-search-panel');
    await m.js(`(() => { const i = document.querySelector('.tools .search input'); i.value = '浮生'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    ok(await m.waitFor(`document.querySelectorAll('.overlay .grid .vcard').length >= 1 && /找到 \\d+ 部/.test(document.querySelector('.overlay .muted').textContent)`, 40000), '搜索结果一边找一边推过来：' + await m.js(`document.querySelector('.overlay .muted').textContent.trim()`));
    await m.shot('38-phone-search');

    console.log('# 手机：播放');
    await m.js(`[...document.querySelectorAll('.overlay .grid .vcard')].find(e => e.textContent.includes('浮生缀影录')).click()`);
    ok(await m.waitFor(`document.querySelectorAll('.play .ep').length >= 2`, 40000), '点开片子：找到片源，列出选集');
    ok(await m.js(`(() => { const s = document.querySelector('.stagebox').getBoundingClientRect(); const a = document.querySelector('.side').getBoundingClientRect(); const i = document.querySelector('.info').getBoundingClientRect(); return s.bottom <= a.top && a.bottom <= i.top && a.width > 300; })()`), '从上到下：画面、片源和选集、简介');
    ok(await m.js(`[...document.querySelectorAll('.actions .btn')].map(e => e.textContent.trim()).join(',')`) === '收藏', '只留收藏；下载、分享、外部播放、投屏留在电脑上');
    ok(await m.js(`(() => { const r = (q) => getComputedStyle(document.querySelector(q)).borderTopLeftRadius; const c = getComputedStyle(document.querySelector('.cover')); return r('.cover') === r('.pl') && r('.cover') === r('.stagebox') && /inset\\(0(px)? round/.test(c.clipPath); })()`), '封面、播放器、外框是同一个圆角，封面按圆角裁过：四个角不会支出尖来');
    await m.shot('39-phone-play-cover');
    await m.click('.cover');
    ok(await m.waitFor(`(() => { const v = document.querySelector('video'); return v && v.currentTime > 0.8 && !v.paused; })()`, 40000), '点播放：画面动起来了');
    ok(await m.js(`(() => { const v = document.querySelector('video'); const src = v.currentSrc || v.src; return src.startsWith('blob:') || src.startsWith(${JSON.stringify(URL0)}); })()`), '视频走电脑转发');
    ok(await m.js(`!document.querySelector('.pl .cast-btn') && getComputedStyle(document.querySelector('.pl-vol')).display === 'none' && (() => { const b = document.querySelector('.pl-bar').getBoundingClientRect(); const p = document.querySelector('.pl').getBoundingClientRect(); return [...document.querySelectorAll('.pl-bar > *')].every(e => { const r = e.getBoundingClientRect(); return r.width === 0 || (r.left >= b.left - 1 && r.right <= b.right + 1); }) && b.right <= p.right; })()`), '控制条排得下：没有投屏和音量，按钮都在条里');
    ok(await m.waitFor(`(() => { const t = document.querySelector('.pl-time'); const em = t.querySelector('em'); return getComputedStyle(em).display !== 'none' && em.getBoundingClientRect().width > 0 && /^[0-9]+:[0-9]{2} *[/] *[0-9]+:[0-9]{2}$/.test(t.textContent.trim()) && !/[/] *0:00$/.test(t.textContent.trim()); })()`, 8000), '手机上控制条里看到哪儿、一共多长都显示：' + await m.js(`document.querySelector('.pl-time').textContent.trim()`));
    ok(await m.js(`(async () => { const v = document.querySelector('.pl-video'); v.pause(); Object.defineProperty(v, 'duration', { configurable: true, get: () => Infinity }); Object.defineProperty(v, 'seekable', { configurable: true, get: () => ({ length: 1, start: () => 0, end: () => 754 }) }); v.dispatchEvent(new Event('durationchange')); await new Promise((r) => setTimeout(r, 80)); const t = document.querySelector('.pl-time').textContent.trim(); delete v.duration; delete v.seekable; v.dispatchEvent(new Event('durationchange')); await new Promise((r) => setTimeout(r, 80)); const back = document.querySelector('.pl-time').textContent.trim(); v.play().catch(() => {}); window.__durT = t + ' | ' + back; return /[/] *12:34$/.test(t) && /[/] *0:1[0-9]$/.test(back); })()`), '手机浏览器报不出总时长（说「无限长」）时，按能拖到的尽头算，照样显示一共多长');
    ok(await m.js(`(() => { const t = document.querySelector('.pl-time'); const keep = t.innerHTML; t.innerHTML = '1:23:45 <em>/ 2:01:10</em>'; const b = document.querySelector('.pl-bar').getBoundingClientRect(); const fit = [...document.querySelectorAll('.pl-bar > *')].every(e => { const r = e.getBoundingClientRect(); return r.width === 0 || (r.left >= b.left - 1 && r.right <= b.right + 1); }); t.innerHTML = keep; return fit; })()`), '两个多小时的片子（1:23:45 / 2:01:10）也排得下');
    // 全屏按钮：这里的浏览器不给全屏（不是手点的），播放器自己铺满，再点一下收回去——总之点了一定有反应
    {
      const fullBtn = `[...document.querySelectorAll('.pl .pb')].find((b) => /全屏/.test(b.dataset.tip || ''))`;
      await m.js(`${fullBtn}.click()`);
      await sleep(500);
      const r = await m.js(`(() => { const p = document.querySelector('.pl'); const r = p.getBoundingClientRect(); const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return { fs: !!document.fullscreenElement, fill: p.classList.contains('fill'), w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight, tf: getComputedStyle(p).transform, top: !!(e && e.closest('.pl')) }; })()`);
      ok(r.fs || (r.fill && r.w === r.vw && r.h === r.vh && r.tf === 'none' && r.top), `手机上点全屏有反应：${r.fs ? '进了浏览器的全屏' : `播放器铺满整个页面（${r.w}×${r.h}），不转方向`}`);
      // 铺满时菜单要在播放器里面，不然被它盖住
      await m.js(`[...document.querySelectorAll('.pl-bar .pb')].find((b) => /倍速/.test(b.textContent)).click()`);
      ok(await m.waitFor(`(() => { const p = document.querySelector('.popover'); if (!p) return false; const r = p.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 30)); return !!e && p.contains(e) && r.top >= 0 && r.bottom <= innerHeight; })()`, 5000), '手机上全屏时点倍速：菜单看得见');
      await m.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await m.waitFor(`!document.querySelector('.popover')`, 3000);
      await m.js(`${fullBtn}.click()`);
      await sleep(500);
      ok(await m.js(`(() => { const p = document.querySelector('.pl'); const r = p.getBoundingClientRect(); const s = document.querySelector('.stagebox').getBoundingClientRect(); return !document.fullscreenElement && !p.classList.contains('fill') && Math.abs(r.width - s.width) < 1 && Math.abs(r.height - s.height) < 1; })()`), '再点一下：回到原来的大小');
    }
    // 浏览器不给全屏时（比如 iPhone 的 Safari）：播放器自己铺满，上面不能压着别的东西，菜单照样看得见
    {
      const fullBtn = `[...document.querySelectorAll('.pl .pb')].find((b) => /全屏/.test(b.dataset.tip || ''))`;
      await m.js(`(() => { window.__rf = Element.prototype.requestFullscreen; Element.prototype.requestFullscreen = undefined; })()`);
      await m.js(`${fullBtn}.click()`);
      ok(await m.waitFor(`(() => { const p = document.querySelector('.pl'); return p.classList.contains('fill') && [[innerWidth / 2, 20], [40, 20], [innerWidth - 40, 20], [innerWidth / 2, innerHeight - 20]].every(([x, y]) => p.contains(document.elementFromPoint(x, y))); })()`, 5000), '浏览器不给全屏时：播放器自己铺满，上面没有东西压着');
      await m.js(`[...document.querySelectorAll('.pl-bar .pb')].find((b) => /倍速/.test(b.textContent)).click()`);
      ok(await m.waitFor(`(() => { const p = document.querySelector('.popover'); if (!p) return false; const r = p.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 30)); return !!e && p.contains(e); })()`, 5000), '自己铺满时点倍速：菜单看得见');
      await m.shot('40b-phone-fill-menu');
      await m.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await m.waitFor(`!document.querySelector('.popover')`, 3000);
      await m.js(`${fullBtn}.click()`);
      ok(await m.waitFor(`!document.querySelector('.pl').classList.contains('fill')`, 5000), '再点一下收回去');
      await m.js(`(() => { Element.prototype.requestFullscreen = window.__rf; })()`);
    }
    await m.js(`document.querySelector('.pl').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }))`);
    await sleep(400);
    await m.shot('40-phone-playing');
    // 触屏：控制条藏着时点一下只是把它亮出来，不暂停；亮着时再点才暂停
    await m.js(`(() => { const p = document.querySelector('.pl'); p.classList.contains('idle'); })()`);
    ok(await m.waitFor(`document.querySelector('.pl').classList.contains('idle')`, 8000), '过一会儿控制条自己收起来');
    await m.js(`(() => { const p = document.querySelector('.pl'); p.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true })); p.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' })); p.querySelector('video').click(); })()`);
    await sleep(500);
    ok(await m.js(`!document.querySelector('video').paused && !document.querySelector('.pl').classList.contains('idle')`), '控制条藏着时点一下：只是亮出来，不暂停');
    await m.js(`(() => { const p = document.querySelector('.pl'); p.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true })); p.querySelector('video').click(); })()`);
    ok(await m.waitFor(`document.querySelector('video').paused`, 4000), '亮着时再点：暂停');
    ok(await m.js(`(() => { const b = document.querySelector('.pl-big'); const s = b.querySelector('svg'); const a = b.getBoundingClientRect(); const c = s.getBoundingClientRect(); return Math.abs(c.left + c.width / 2 - (a.left + a.width / 2)) < 0.05 && Math.abs(c.top + c.height / 2 - (a.top + a.height / 2)) < 0.05 && getComputedStyle(s).marginLeft === '0px'; })()`), '画面中间的大播放钮：三角同样在圆圈正中');
    await m.js(`document.querySelector('.pl-big').click()`);
    ok(await m.waitFor(`!document.querySelector('video').paused`, 4000), '点中间的大按钮：接着放');
    await sleep(2500);
    await m.click('.play .ep', 1);
    ok(await m.waitFor(`document.querySelectorAll('.play .ep')[1].classList.contains('on') && document.querySelector('video').currentTime > 0.5`, 40000), '换到第 2 集');
    await sleep(2500);
    bad = await fits();
    ok(!bad, '播放页没有被撑出去' + (bad ? '：' + bad : ''));
    await m.js(`document.querySelector('.overlay.play').scrollTo(0, 320)`);
    await m.shot('41-phone-play-info');
    await m.clickText('.actions .btn', '收藏');
    ok(await m.waitFor(`[...document.querySelectorAll('.actions .btn')].some(e => e.textContent.includes('已收藏'))`), '收藏');

    console.log('# 手机：横过来');
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    await sleep(900);
    ok(await m.js(`(() => { const s = document.querySelector('.stagebox').getBoundingClientRect(); const a = document.querySelector('.side').getBoundingClientRect(); return a.left >= s.right && s.width > 400; })()`), '播放页变回左右两栏：画面在左，选集在右');
    await m.shot('45-phone-landscape-play');
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(900);

    console.log('# 手机：返回手势');
    const depth = await m.js(`history.length`);
    await m.js(`history.back()`);
    ok(await m.waitFor(`!document.querySelector('.overlay')`), '在播放页按返回：关掉播放页回到首页，而不是退出网页');
    ok(phone.webContents.getURL() === URL0 + '/', '地址没变，还在播放器里');
    await m.js(`(() => { const i = document.querySelector('.tools .search input'); i.focus(); i.value = '长夜'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    ok(await m.waitFor(`!!document.querySelector('.overlay .h1')`), '再搜一次');
    await m.click('.overlay .btn.icon');
    ok(await m.waitFor(`!document.querySelector('.overlay')`) && await m.js(`history.length`) === depth, '用页面上的返回键关掉：浏览器的历史里不多留一笔');
    await m.js(`(() => { const s = document.querySelector('.film'); s.scrollTo(0, 0); })()`);
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    await sleep(900);
    ok(await m.js(`document.querySelector('.hero').offsetHeight <= innerHeight`), '横屏首页：大图不超过一屏');
    await m.shot('46-phone-landscape-home');
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(900);

    console.log('# 观看记录各设备共用');
    const hist = await inv('history.list');
    ok(hist.length === 1 && hist[0].vodName === '浮生缀影录' && /第2集/.test(hist[0].episode || hist[0].epName || JSON.stringify(hist[0])), '手机上看的，电脑这边的记录里有：' + (hist[0] ? hist[0].vodName : '无'));
    ok(hist[0] && !hist[0].vodPic.includes(':' + st.port) && !hist[0].vodPic.includes(':' + st.imgPort) && !/[?&]s=/.test(hist[0].vodPic), '存下来的海报地址是源给的原样，不带手机那边的地址：' + String(hist[0] && hist[0].vodPic).slice(0, 60));
    ok(await m.waitFor(`!!document.querySelector('.hero-play') && document.querySelector('.hero-play').textContent.trim() === '继续播放' && document.querySelector('.hero-title').textContent === '浮生缀影录'`, 15000), '手机首页大图变成「继续播放」');
    await m.shot('42-phone-resume');
    await m.clickText('.tabs .seg-item', '历史');
    ok(await m.waitFor(`document.querySelectorAll('.page .grid .vcard').length === 1`, 10000), '手机的历史页里有这一部');
    await m.clickText('.page .seg-item', '我的收藏');
    ok(await m.waitFor(`document.querySelectorAll('.page .grid .vcard').length === 1`), '收藏页里也有');
    const favSeen = await m.js(`(() => { const c = document.querySelector('.page .grid .vcard'); const b = c.querySelector('.badge'); return { badge: b ? b.textContent.trim() : '', prog: !!c.querySelector('.prog i') }; })()`);
    ok(/第2集/.test(favSeen.badge), '收藏页里看过的片子也写着看到哪一集了，和历史页一样：' + favSeen.badge);
    bad = await fits();
    ok(!bad, '历史页没有被撑出去' + (bad ? '：' + bad : ''));
    await m.shot('43-phone-history');
    await d.clickText('.tabs .seg-item', '历史');
    ok(await d.waitFor(`document.querySelectorAll('.page .grid .vcard').length === 1 && document.querySelector('.page .grid .vcard').textContent.includes('浮生缀影录')`, 10000), '电脑的历史页里也有这一部');
    await d.clickText('.tabs .seg-item', '影视');
    ok(await d.waitFor(`!!document.querySelector('.hero-play') && document.querySelector('.hero-play').textContent.trim() === '继续播放'`, 15000), '电脑首页大图也是「继续播放」');

    console.log('# 只留在电脑上的');
    const deny = await m.js(`fetch('/api/lib.list', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JZ': '1' }, body: '["site"]' }).then(r => r.status)`);
    ok(deny === 403, '手机调源管理的接口：拒绝');
    const lib = await m.js(`fetch('/api/lib.summary', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JZ': '1' }, body: '[]' }).then(r => r.text())`);
    ok(!lib.includes('127.0.0.1:18080') && JSON.parse(lib).data.sites.length >= 10 && !JSON.parse(lib).data.lives.length, '手机拿到的源清单里没有接口地址，也没有直播');

    console.log('# 电脑关掉再打开：校验码自动换一个');
    await d.click('.lan-btn');
    await d.waitFor(`!!document.querySelector('.lan .sw input')`);
    await d.js(`document.querySelector('.lan .sw input').click()`);
    ok(await d.waitFor(`!document.querySelector('.lan-qr')`, 8000) && !(await inv('lan.state')).running, '关掉');
    ok(await d.js(`(() => { const b = document.querySelector('.lan-btn'); const g = document.createElement('i'); g.style.color = 'var(--ok)'; document.body.appendChild(g); const green = getComputedStyle(g).color; g.remove(); return !b.classList.contains('linked') && !b.classList.contains('live') && getComputedStyle(b.querySelector('svg')).animationName === 'none' && getComputedStyle(b, '::before').content === 'none' && !b.querySelector('.lan-wave'); })()`) && await d.waitFor(`(() => { const b = document.querySelector('.lan-btn'); const g = document.createElement('i'); g.style.color = 'var(--ok)'; document.body.appendChild(g); const green = getComputedStyle(g).color; g.remove(); return getComputedStyle(b).color !== green; })()`, 4000), '关掉以后主页上的图标恢复原样：不绿了，也不动了');
    ok(await m.waitFor(`!!document.querySelector('.offline')`, 12000), '手机上提示和电脑的连接断开了');
    await m.shot('44-phone-offline');
    await d.js(`document.querySelector('.lan .sw input').click()`);
    ok(await d.waitFor(`!!document.querySelector('.lan-qr svg path')`, 10000), '再打开');
    const st2 = await inv('lan.state');
    ok(/^\d{4}$/.test(st2.password) && st2.password !== st.password && await d.js(`document.querySelector('.lan-digits').textContent.trim()`) === st2.password, `校验码自动换了一个：${st.password} → ${st2.password}`);
    ok(await m.waitFor(`location.pathname === '/login' && !!document.querySelector('#p')`, 20000), '手机原来的凭证作废，自己回到校验码页');
    await type(st2.password);
    ok(await m.waitFor(`!!document.querySelector('.app.web') && document.querySelectorAll('.film .vcard').length >= 6 && !document.querySelector('.offline')`, 20000), '输新的校验码，又连上了');
    ok(await d.waitFor(`!!document.querySelector('.lan-linked')`, 10000), '电脑上的窗口又显示有设备连着');
    await d.click('.lan-close');

    console.log('# 过渡正演着的时候照常能点');
    {
      // 用真的鼠标事件（按坐标点下去，要经过「点到的是谁」这一步）：整屏正化着的时候点别的类型、别的检索，马上就认，不用等它演完
      await d.js(`document.querySelector('.film').scrollTo(0, 0)`);
      await settle();
      const at = (sel, text) => d.js(`(() => { const e = [...document.querySelectorAll('${sel}')].find((x) => x.textContent.trim() === '${text}'); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      const press = async (p) => { const wc = mainWin().webContents; wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y }); wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 }); };
      const VT2 = `document.getAnimations().some((a) => a.effect && /view-transition-new\\(root\\)/.test(a.effect.pseudoElement || ''))`;
      await press(await at('.subbar .types .seg-item', '电影'));
      const t0 = Date.now();
      await press(await at('.subbar .types .seg-item', '综艺'));
      await press(await at('.subbar .types .seg-item', '动画'));
      const picked = await d.waitFor(`document.querySelector('.subbar .types .seg-item.on').textContent.trim() === '动画'`, 1500);
      const took = Date.now() - t0;
      ok(picked && took < 400, `类型连着点三个（电影、综艺、动画）：${took} 毫秒内最后一个就选上了，中间没有哪一下被挡住`);
      ok(await d.waitFor(`document.querySelector('.lib-head .h2').textContent.trim() === '动画'`, 6000), '内容也跟着换成了最后点的那个');
      await press(await at('.film .frow.area .chips > .chip', '韩国'));
      const p2 = await d.waitFor(`document.querySelector('.film .frow.area .chips > .chip.on').textContent.trim() === '韩国'`, 1500);
      await press(await at('.film .frow.area .chips > .chip', '日本'));
      const p3 = await d.waitFor(`document.querySelector('.film .frow.area .chips > .chip.on').textContent.trim() === '日本'`, 1500);
      ok(p2 && p3 && await d.waitFor(`/日本/.test(document.querySelector('.lib-head .h2').textContent)`, 6000), '检索的标签连着点两个：都马上认，最后摆出来的是后点的那个');
      await sleep(700);
      await d.click('.film .frow.area .chips > .chip', 0);
      await sleep(900);
      await d.clickText('.subbar .types .seg-item', '全部');
      await d.waitFor(`document.querySelectorAll('.film .grid .vcard').length >= 20`, 15000);
      await settle();
      // 点开一部片子，正化着的时候马上点返回
      await d.js(`document.querySelector('.film .grid .vcard').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      await settle();
      await press(await d.js(`(() => { const r = document.querySelector('.film .grid .vcard .poster').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`));
      const opened = await d.waitFor(`!!document.querySelector('.overlay .btn.icon')`, 4000);
      await d.waitFor(VT2, 1500);
      if (!opened) console.log('    没点开：', JSON.stringify(await d.js(`({ ov: !!document.querySelector('.overlay'), hit: (() => { const r = document.querySelector('.film .grid .vcard .poster').getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e && e.tagName + '.' + e.className; })(), top: document.querySelector('.film').scrollTop })`)));
      await press(await d.js(`(() => { const r = (document.querySelector('.overlay .btn.icon') || document.body).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`));
      ok(opened && await d.waitFor(`!document.querySelector('.overlay')`, 2500), '点开片子、画面还在化的时候点返回：马上回去');
      ok(await d.js(`!document.documentElement.classList.contains('calm') && !document.documentElement.classList.contains('no-lens')`), '动效和玻璃折射一直开着，没有开关');
      await settle();
    }

    console.log('# 自查：点一下到画面跟上要多久（电脑、手机各走一圈）');
    {
      // 每一步：点下去，等到下一帧画出来，记用了多久；同时盯着有没有把界面卡住超过 50 毫秒的长任务。
      // 测试环境没有显卡，画面全靠处理器算，数字比真机偏大，这里看的是有没有哪一步明显比别的慢
      const arm = (w) => w.js(`(() => { window.__lt = []; if (window.__ltOb) window.__ltOb.disconnect(); window.__ltOb = new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }); window.__ltOb.observe({ type: 'longtask' }); window.__tap = (find) => new Promise((res) => { const el = find(); if (!el) return res(-1); const t = performance.now(); el.click(); requestAnimationFrame(() => requestAnimationFrame(() => res(Math.round(performance.now() - t)))); }); return 1; })()`);
      const tour = async (w, steps) => {
        await arm(w);
        const out = [];
        for (const [label, find, wait] of steps) {
          const t0 = await w.js('Math.round(performance.now())');
          const ms = await w.js(`window.__tap(() => ${find})`);
          await sleep(wait || 900);
          const lt = await w.js(`window.__lt.filter((x) => x[0] >= ${t0}).map((x) => x[1])`);
          await w.js('window.__lt.length = 0');
          out.push({ label, ms, worst: lt.length ? Math.max(...lt) : 0 });
        }
        return out;
      };
      const txt = (sel, t) => `[...document.querySelectorAll('${sel}')].find((x) => x.textContent.trim() === '${t}')`;
      const dsteps = [
        ['切到历史', txt('.tabs .seg-item', '历史')], ['切到源管理', txt('.tabs .seg-item', '源管理')], ['切回影视', txt('.tabs .seg-item', '影视')],
        ['换类型：电影', txt('.subbar .types .seg-item', '电影'), 1200], ['筛选：日本', txt('.film .frow.area .chips > .chip', '日本'), 1200], ['筛选：回到全部', txt('.film .frow.area .chips > .chip', '全部'), 1200], ['换类型：全部', txt('.subbar .types .seg-item', '全部'), 1500],
        ['点开一部片子', `document.querySelector('.film .grid .vcard .poster')`, 1800], ['返回', `document.querySelector('.overlay .btn.icon')`, 1200],
        ['打开联动窗口', `document.querySelector('.lan-btn')`], ['关掉联动窗口', `document.querySelector('.lan-close')`],
        ['打开设置', `document.querySelector('[data-nav="settings"]')`], ['设置里换一页', `[...document.querySelectorAll('.settings .item, .settings .nav-item, .settings [class*="side"] .item')].find((x) => /播放/.test(x.textContent))`], ['切回影视', txt('.tabs .seg-item', '影视')],
      ];
      const msteps = [
        ['切到历史', txt('.tabs .seg-item', '历史')], ['切回影视', txt('.tabs .seg-item', '影视')],
        ['换类型：电影', txt('.subbar .types .seg-item', '电影'), 1200], ['筛选：日本', txt('.film .frow.area .chips > .chip', '日本'), 1200], ['筛选：回到全部', txt('.film .frow.area .chips > .chip', '全部'), 1200], ['换类型：全部', txt('.subbar .types .seg-item', '全部'), 1500],
        ['点开一部片子', `document.querySelector('.film .grid .vcard .poster')`, 1800], ['返回', `document.querySelector('.overlay .btn.icon')`, 1200],
      ];
      await d.js(`document.querySelector('.film').scrollTo(0, 0)`);
      await m.js(`document.querySelector('.film') && document.querySelector('.film').scrollTo(0, 0)`);
      const show = (who, rows) => { for (const r of rows) console.log(`    ${who} ${r.label.padEnd(8, '　')} ${String(r.ms).padStart(4)} 毫秒${r.worst ? `，其间最长的一次卡住 ${r.worst} 毫秒` : ''}`); };
      const dr = await tour(d, dsteps);
      show('电脑', dr);
      // 手机上换类型：和电脑上一样，旧的一格盖着，等新的一格头一屏的海报到了再化过去
      {
        await m.js(`window.__oldImgs = [...document.querySelectorAll('.film .grid .vcard .poster img')]`);
        await m.js(`${txt('.subbar .types .seg-item', '电影')}.click()`);
        const g = await m.waitFor(`!!document.querySelector('.film .grid-ghost')`, 3000);
        const gh = g && await m.js(`(() => { const g = document.querySelector('.film .grid-ghost'); if (!g) return null; const im = [...g.querySelectorAll('.poster img')]; return { cards: g.querySelectorAll('.vcard').length, pe: getComputedStyle(g).pointerEvents, imgs: im.length, ready: im.filter((x) => x.complete && x.naturalWidth > 0 && x === window.__oldImgs[im.indexOf(x)]).length }; })()`);
        ok(gh && gh.cards >= 2 && gh.pe === 'none' && gh.imgs > 0 && gh.ready === gh.imgs, `手机上换类型：盖在原处的就是原来那一格本身（${gh ? gh.cards : 0} 张，${gh ? gh.ready : 0} 张海报都是原来那些已经显示着的，没有重新加载），不接手指`);
        if (process.env.JZ_MTYPE) {
          await sleep(1500);
          await m.js(`${txt('.film .frow.area .chips > .chip', '日本')}.click()`);
          for (let k = 0; k < 16; k++) { fs.writeFileSync(path.join(OUT, `mtype-${String(k).padStart(2, '0')}.png`), (await phone.webContents.capturePage()).toPNG()); await sleep(30); }
          await sleep(1200);
          await m.js(`${txt('.film .frow.area .chips > .chip', '全部')}.click()`);
          await sleep(1500);
        }
        const shown = await m.waitFor(`(() => { const a = document.getAnimations().find((a) => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('grid') && !a.effect.target.closest('.grid-ghost')); if (!a) return false; window.__sw = [...document.querySelectorAll('.film .grid:not(.grid-ghost .grid) .vcard .poster img')].filter((im) => im.getBoundingClientRect().top < innerHeight).map((im) => im.complete && im.naturalWidth > 0); return true; })()`, 3000);
        const imgs = await m.js(`window.__sw || []`);
        ok(shown && imgs.length > 0 && imgs.every(Boolean), `新的一格开始淡进来的那一刻，头一屏的 ${imgs.length} 张海报都已经到了`);
        ok(await m.waitFor(`!document.querySelector('.film .grid-ghost') && [...document.querySelectorAll('.film .grid')].every((g) => g.style.opacity === '')`, 3000), '化完旧的撤掉，新的一格完全显出来');
        await m.js(`${txt('.subbar .types .seg-item', '全部')}.click()`);
        await sleep(1500);
      }
      if (process.env.JZ_MSTRIP) {
        // 手机上连着拍：换类型、换检索的那一下逐帧看有没有空的、白的
        let k = 0;
        const shoot = async (tag, n) => { for (let i = 0; i < n; i++) { fs.writeFileSync(path.join(OUT, `m-${tag}-${String(k++).padStart(2, '0')}.png`), (await phone.webContents.capturePage()).toPNG()); } };
        for (const [tag, find] of [['a', txt('.subbar .types .seg-item', '电影')], ['b', txt('.film .frow.area .chips > .chip', '日本')], ['c', txt('.subbar .types .seg-item', '全部')]]) {
          await m.js(`${find}.click()`);
          await shoot(tag, 14);
          await sleep(1200);
        }
      }
      const mr = await tour(m, msteps);
      show('手机', mr);
      const bad = (rows) => rows.filter((r) => r.ms < 0 || r.ms > 420 || r.worst > 260).map((r) => r.label);
      ok(!bad(dr).length, '电脑上这一圈没有哪一步点下去半天不动' + (bad(dr).length ? '：' + bad(dr).join('、') : `（最慢的一步 ${Math.max(...dr.map((r) => r.ms))} 毫秒）`));
      ok(!bad(mr).length, '手机上这一圈也没有' + (bad(mr).length ? '：' + bad(mr).join('、') : `（最慢的一步 ${Math.max(...mr.map((r) => r.ms))} 毫秒）`));
    }

    ok(!errors.length, '手机这边没有脚本报错' + (errors.length ? '：' + errors.slice(0, 3).join(' | ') : ''));
  } catch (e) {
    failed++;
    console.log('  ✗ 出错：' + e.message);
    try { if (phone) fs.writeFileSync(path.join(OUT, 'lan-error-phone.png'), (await phone.webContents.capturePage()).toPNG()); fs.writeFileSync(path.join(OUT, 'lan-error-desktop.png'), (await mainWin().webContents.capturePage()).toPNG()); } catch { /* 忽略 */ }
  }
  console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
  app.exit(failed ? 1 : 0);
});
