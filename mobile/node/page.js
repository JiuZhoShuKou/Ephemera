// 先于界面运行：给界面提供和电脑版一样的 window.ephemera。开头的参数由 electron.js 填进来
(function () {
  var BOOT = __BOOT__;
  var IOS = BOOT.os === 'ios';
  var subs = {};
  var wait = {};
  var n = 0;
  var es = null;
  var up;
  var opened = new Promise(function (ok) { up = ok; }); // 推送通道通了才发请求，不然最先几个结果没人接

  // 系统那一侧给界面用的几样功能。安卓是直接调用的对象，iPhone 是发消息过去
  var ios = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.host;
  var tell = function (m, p) { ios.postMessage({ m: m, p: p || {} }); };
  var start = window.__host || {}; // iPhone：页面载入前就放好的初始值
  var host = window.AndroidHost || (ios && {
    dark: function () { return !!start.dark; },
    insets: function () { return '[0,0,0,0]'; },
    canPip: function () { return false; },
    face: function (w, h) { tell('face', { w: w, h: h }); },
  });

  var last = 0; // 收到的最后一条的编号
  function listen(ch) {
    if (es) es.addEventListener(ch, function (e) { last = e.lastEventId; var d = null; try { d = JSON.parse(e.data); } catch (x) { return; } (subs[ch] || []).slice().forEach(function (f) { f(d); }); });
  }
  function open() {
    es = new EventSource(last ? '/events?last=' + last : '/events');
    es.onopen = function () { up(); };
    es.onerror = function () { if (es.readyState === 2) setTimeout(open, 400); }; // 断了一般会自己接上；放弃了就重新开一条
    es.addEventListener('rpc', function (e) {
      last = e.lastEventId;
      var m = JSON.parse(e.data);
      var w = wait[m.n];
      if (!w) return;
      delete wait[m.n];
      if (m.ok) w[0](m.data); else w[1](new Error(m.error));
    });
    es.addEventListener('zoom', function (e) { zoom(JSON.parse(e.data)); });
    Object.keys(subs).forEach(listen);
  }
  /** 发请求。刚从后台回来时连接可能断了、端口还在重新打开：等一下再发，同一个编号主程序只做一遍 */
  function post(text, left) {
    return fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JZ': '1' }, body: text }).catch(function (e) {
      if (!left) throw e;
      return new Promise(function (ok) { setTimeout(ok, 400); }).then(function () { return post(text, left - 1); });
    });
  }
  // 页面重新载入过：编号接着往上走，不和上一页还没回来的请求混在一起
  var base = Date.now().toString(36) + '-';
  window.ephemera = {
    platform: BOOT.os,
    invoke: function (name) {
      var args = Array.prototype.slice.call(arguments, 1);
      while (args.length && args[args.length - 1] === undefined) args.pop();
      var id = base + (++n);
      return new Promise(function (ok, no) {
        wait[id] = [ok, no];
        opened.then(function () { return post(JSON.stringify({ n: id, name: name, args: args }), 20); })
          .then(function (r) { if (!r.ok) throw new Error('程序没有回应（' + r.status + '）'); })
          .catch(function (e) { if (wait[id]) { delete wait[id]; no(e); } });
      });
    },
    on: function (ch, cb) {
      if (!subs[ch]) { subs[ch] = []; listen(ch); }
      subs[ch].push(cb);
      return function () { subs[ch] = subs[ch].filter(function (f) { return f !== cb; }); };
    },
    pathOf: function () { return ''; },
    // iPhone：全屏由系统那一侧配合（横过来、藏起状态栏），播放器自己铺满
    full: ios ? function (on, w, h) { tell('full', { on: on, w: w || 16, h: h || 9 }); } : null,
  };
  open();

  // 界面缩放：设置里的「小 / 标准 / 大 / 特大」
  function zoom(z) {
    var m = document.querySelector('meta[name=viewport]');
    if (m) m.content = z === 1 ? 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover' : (IOS ? 'width=' + Math.round(screen.width / z) + ', ' : '') + 'initial-scale=' + z + ', minimum-scale=' + z + ', maximum-scale=' + z + ', viewport-fit=cover';
  }
  document.addEventListener('DOMContentLoaded', function () { zoom(BOOT.zoom); });

  // 「跟随系统」的深浅：以系统告诉的为准（安卓的网页引擎自己报的不准）
  var DARK = '(prefers-color-scheme: dark)';
  var real = window.matchMedia.bind(window);
  var fns = [];
  var mq = { media: DARK, matches: !!(host && host.dark()), addEventListener: function (_, f) { fns.push(f); }, removeEventListener: function (_, f) { fns = fns.filter(function (x) { return x !== f; }); }, addListener: function (f) { fns.push(f); }, removeListener: function (f) { fns = fns.filter(function (x) { return x !== f; }); }, onchange: null };
  window.matchMedia = function (q) { return host && q === DARK ? mq : real(q); };
  window.__dark = function (on) { if (mq.matches === on) return; mq.matches = on; fns.slice().forEach(function (f) { f(mq); }); };

  // 状态栏、导航条、刘海占掉的地方：iPhone 的网页引擎自己知道，安卓由系统那一侧量好
  var root = document.documentElement.style;
  if (IOS) [['--sat', 'top'], ['--sar', 'right'], ['--sab', 'bottom'], ['--sal', 'left']].forEach(function (x) { root.setProperty(x[0], 'env(safe-area-inset-' + x[1] + ', 0px)'); });
  window.__insets = function (t, r, b, l) { if (IOS) return; root.setProperty('--sat', t + 'px'); root.setProperty('--sar', r + 'px'); root.setProperty('--sab', b + 'px'); root.setProperty('--sal', l + 'px'); };
  if (host) { try { window.__insets.apply(null, JSON.parse(host.insets())); } catch (x) { /* 还没量好，稍后会再告诉 */ } }

  // 全屏时跟着视频的方向转：横的视频横过来，竖的（短剧）保持竖着
  function face() { var f = document.fullscreenElement; var v = f && (f.tagName === 'VIDEO' ? f : f.querySelector('video')); if (host && v) host.face(v.videoWidth || 16, v.videoHeight || 9); }
  document.addEventListener('fullscreenchange', face);
  document.addEventListener('loadedmetadata', face, true);

  // 画中画：安卓的网页引擎里没有这个接口，用系统的
  if (host && host.canPip() && !HTMLVideoElement.prototype.requestPictureInPicture) {
    HTMLVideoElement.prototype.requestPictureInPicture = function () {
      var v = this;
      var box = v.closest('.pl') || v;
      var go = function () { host.pip(v.videoWidth || 16, v.videoHeight || 9); };
      if (document.fullscreenElement) { go(); return Promise.resolve(); }
      return box.requestFullscreen().then(function () { setTimeout(go, 250); });
    };
  }
  // 切到后台：正在放的先停住（画中画时照常放）。正好在换集时切走的，回来之前新的一集也不会自己放起来
  var away = false;
  function hush(v) { if (!v.paused && !document.pictureInPictureElement && v.webkitPresentationMode !== 'picture-in-picture') v.pause(); }
  window.__background = function () { away = true; document.querySelectorAll('video').forEach(hush); };
  window.__foreground = function () { away = false; };
  document.addEventListener('play', function (e) { if (away && e.target && e.target.tagName === 'VIDEO') hush(e.target); }, true);
  // 回到前台的几种迹象，有一样就算回来了：系统告诉的、页面重新看得见、手指点了屏幕
  document.addEventListener('visibilitychange', function () { if (!document.hidden) away = false; });
  document.addEventListener('pointerdown', function () { away = false; }, true);
})();
