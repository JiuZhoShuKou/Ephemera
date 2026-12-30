'use strict';
// 站点接口测试（纯 Node 环境，不需要 Electron）
process.env.MOCK_PORT = '18080';
const path = require('path');
const os = require('os');
const fs = require('fs');
if (!process.env.MOCK_EXTERNAL) require('./mock-server');
const config = require('../src/main/config');
const sites = require('../src/main/sites');
const { SpiderManager } = require('../src/main/spider/manager');
const log = require('../src/main/log');

const BASE = 'http://127.0.0.1:18080';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tvbox-test-'));
let failed = 0;
function ok(cond, msg) { if (!cond) { failed++; console.log('  ✗ ' + msg); } else console.log('  ✓ ' + msg); }

(async () => {
  await new Promise((r) => setTimeout(r, 300));
  console.log('# 沿用的连接被服务器关掉');
  {
    const h = require('../src/main/http');
    const seen = new Map();
    let cut = 0;
    const s = require('http').createServer((req, res) => {
      const n = (seen.get(req.socket) || 0) + 1;
      seen.set(req.socket, n);
      if (n > 1) { cut++; req.socket.destroy(); return; }
      res.end('ok');
    });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${s.address().port}/`;
    const got = [];
    for (let i = 0; i < 4; i++) { got.push((await h.text(url)).body || 'ok'); await new Promise((r) => setTimeout(r, 30)); }
    ok(got.length === 4 && cut > 0, `连着请求 ${got.length} 次都拿到了，中间被关掉 ${cut} 次`);
    s.closeAllConnections();
    s.close();
    // 回应收到一半断开：这一次算失败，不悄悄再发一遍
    const hit = new Map();
    let asked = 0;
    const s2 = require('http').createServer((req, res) => {
      asked++;
      const n = (hit.get(req.socket) || 0) + 1;
      hit.set(req.socket, n);
      if (n === 1) { res.end('ok'); return; }
      res.writeHead(200, { 'Content-Length': '100' });
      res.write('half');
      setTimeout(() => (req.socket.resetAndDestroy ? req.socket.resetAndDestroy() : req.socket.destroy()), 30); // 像网络突然断掉那样
    });
    await new Promise((r) => s2.listen(0, '127.0.0.1', r));
    const url2 = `http://127.0.0.1:${s2.address().port}/`;
    await h.text(url2);
    const second = await h.text(url2).then(() => '拿到了', (e) => '失败：' + e.message);
    await new Promise((r) => setTimeout(r, 300));
    ok(/^失败/.test(second) && asked === 2, `回应收到一半断开：${second}，一共只发了 ${asked} 次`);
    s2.closeAllConnections();
    s2.close();
  }

  console.log('# 配置加载');
  const a = await config.load(BASE + '/config.json');
  ok(a.kind === 'config' && a.config.sites.length === 14, '普通配置 sites=' + a.config.sites.length);
  ok(a.config.sites.find((s) => s.key === 'drpy_lazy').api === BASE + '/lib/drpy2.js', '相对路径修复: ' + a.config.sites.find((s) => s.key === 'drpy_lazy').api);
  ok(a.config.sites.find((s) => s.key === 'jar').supported === false, 'jar 站点标记为不支持');
  ok(a.config.lives[0].url === BASE + '/live.txt', '直播地址修复: ' + a.config.lives[0].url);
  const b = await config.load(BASE + '/config.png');
  ok(b.kind === 'config' && b.config.sites.length === 14, '图片隐藏配置');
  const c = await config.load(BASE + '/config.enc');
  ok(c.kind === 'config' && c.config.sites.length === 14, '2423 加密配置');
  const pk = await config.load(BASE + '/config.pk;pk;mykey');
  ok(pk.kind === 'config' && pk.config.sites.length === 14, ';pk; 加密配置');
  const d = await config.load(BASE + '/depot.json');
  ok(d.kind === 'depot' && d.urls.length === 2 && d.urls[0].url === BASE + '/config.json', '多仓配置');

  const cfg = a.config;
  const mgr = new SpiderManager({
    jslibDirs: [path.join(tmp, 'jslib'), path.join(__dirname, '..', 'resources', 'jslib')],
    cacheDir: path.join(tmp, 'cache'), localDir: path.join(tmp, 'local'),
    getPort: () => 9978, getMirrors: () => [],
  });
  sites.setManagers(mgr, null);
  const S = (k) => cfg.sites.find((s) => s.key === k);

  for (const key of ['cms_json', 'cms_xml', 't4', 'drpy_lazy', 'es', 'cat']) {
    const site = S(key);
    console.log(`# 站点 ${site.name} (${site.kind})`);
    try {
      const t0 = Date.now();
      const home = await sites.homeContent(site);
      ok(home.class.length > 0, `首页分类 ${home.class.map((x) => x.type_name).join(',')} (${Date.now() - t0}ms)`);
      ok(home.list.length > 0 || key === 'es' || key === 'cms_xml' || key === 'cms_json', `首页推荐 ${home.list.length} 条 ${home.list[0] ? home.list[0].vod_name + ' pic=' + home.list[0].vod_pic : ''}`);
      const tid = home.class[0].type_id;
      const cat = await sites.categoryContent(site, tid, 1, true, key === 't4' || key === 'es' ? { year: '2024' } : {});
      ok(cat.list.length > 0, `分类 ${tid} 第1页 ${cat.list.length} 条: ${cat.list[0] && cat.list[0].vod_name} ${cat.list[0] && cat.list[0].vod_remarks}`);
      const vid = cat.list[0].vod_id;
      const vod = await sites.detailContent(site, vid);
      ok(vod.flags.length > 0, `详情 ${vod.vod_name} 线路 ${vod.flags.map((f) => f.flag + '(' + f.episodes.length + ')').join(',')}`);
      const ep = vod.flags[0].episodes[0];
      const play = await sites.playerContent(site, vod.flags[0].flag, ep.url, cfg.flags);
      ok(!!play.url, `播放 parse=${play.parse} jx=${play.jx} url=${play.url} header=${JSON.stringify(play.header)}`);
      if (site.searchable) {
        const sr = await sites.searchContent(site, '浮生', false, 1);
        ok(sr.list.length > 0, `搜索 浮生 -> ${sr.list.length} 条 ${sr.list[0] && sr.list[0].vod_name}`);
      }
      if (key === 'es') {
        const p2 = await sites.playerContent(site, 'es', 'proxy', []);
        ok(p2.url.includes('/proxy?do=js&siteKey=es'), 'getProxy: ' + p2.url);
        const pr = await mgr.proxy(site, { do: 'js', siteKey: 'es', url: BASE + '/video/test.m3u8' });
        ok(pr.code === 200 && pr.body.toString().includes(BASE + '/video/seg000.ts'), 'proxy() 返回 ' + pr.mime + ' ' + pr.body.length + ' bytes');
      }
    } catch (e) {
      failed++;
      console.log('  ✗ 出错: ' + e.stack);
    }
  }
  console.log('# drpy 嗅探型');
  try {
    const site = S('drpy_sniff');
    const vod = await sites.detailContent(site, 'http://127.0.0.1:18081/voddetail/102.html');
    const play = await sites.playerContent(site, vod.flags[0].flag, vod.flags[0].episodes[0].url, cfg.flags);
    ok(play.parse === 1, `需要嗅探 parse=${play.parse} url=${play.url}`);
  } catch (e) { failed++; console.log('  ✗ 出错: ' + e.stack); }
  console.log('# jar 站点');
  try { await sites.homeContent(S('jar')); ok(false, 'jar 应该报错'); } catch (e) { ok(true, 'jar 报错: ' + e.message); }

  console.log('\n# 日志（最后 15 条）');
  for (const l of log.all().slice(-15)) console.log(`  [${l.level}] ${l.tag}: ${l.msg.slice(0, 200)}`);
  mgr.reset();
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})();
