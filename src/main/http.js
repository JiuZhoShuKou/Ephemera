'use strict';
// 通用 HTTP 客户端（主进程）。基于 Node http/https，支持重定向、解压、超时、代理、编码。
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');
const iconv = require('iconv-lite');

const DEFAULT_UA = 'okhttp/3.12.13';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

// ---------- DNS over HTTPS ----------
const dns = require('dns');
const net = require('net');
let dohUrl = '';
const dohCache = new Map();

function dohQuery(host) {
  return new Promise((resolve, reject) => {
    const u = new URL(dohUrl);
    u.searchParams.set('name', host);
    u.searchParams.set('type', 'A');
    const req = https.get(u, { headers: { Accept: 'application/dns-json' }, timeout: 4000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const j = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const ips = (j.Answer || []).filter((x) => x.type === 1 && net.isIP(x.data)).map((x) => x.data);
          if (ips.length) resolve(ips); else reject(new Error('no answer'));
        } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('doh timeout')));
    req.on('error', reject);
  });
}

function lookup(hostname, options, cb) {
  if (typeof options === 'function') { cb = options; options = {}; }
  if (!dohUrl || net.isIP(hostname) || hostname === 'localhost' || hostname === new URL(dohUrl).hostname) return dns.lookup(hostname, options, cb);
  const done = (ips) => (options && options.all ? cb(null, ips.map((address) => ({ address, family: 4 }))) : cb(null, ips[0], 4));
  const hit = dohCache.get(hostname);
  if (hit && hit.exp > Date.now()) return done(hit.ips);
  dohQuery(hostname).then((ips) => { dohCache.set(hostname, { ips, exp: Date.now() + 300000 }); done(ips); }, () => dns.lookup(hostname, options, cb));
}

function setDoh(url) {
  dohUrl = /^https:\/\//.test(url || '') ? url.trim() : '';
  dohCache.clear();
}

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32, lookup });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32, rejectUnauthorized: false, lookup });

// ---------- 代理：system（跟随系统）/ custom（自定义，支持 http、socks5）/ direct ----------
let proxyCfg = { type: 'direct', url: '', bypass: '' };
let systemResolver = null;
const agentCache = new Map();
const sysCache = new Map();
// 配置文件里的 headers 规则：[{host, header:{}}]
let hostHeaders = [];
// 配置文件里的 hosts 映射：["a.com=b.com"]
let hostMap = [];

function makeAgents(proxyUrl) {
  if (agentCache.has(proxyUrl)) return agentCache.get(proxyUrl);
  let agents = null;
  try {
    if (/^socks/i.test(proxyUrl)) {
      const { SocksProxyAgent } = require('socks-proxy-agent');
      const a = new SocksProxyAgent(proxyUrl);
      agents = { http: a, https: a };
    } else {
      const { HttpsProxyAgent } = require('https-proxy-agent');
      const { HttpProxyAgent } = require('http-proxy-agent');
      agents = { http: new HttpProxyAgent(proxyUrl), https: new HttpsProxyAgent(proxyUrl, { rejectUnauthorized: false }) };
    }
  } catch (e) { console.error('proxy agent error', e.message); }
  agentCache.set(proxyUrl, agents);
  return agents;
}

function bypassed(host) {
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  return String(proxyCfg.bypass || '').split(/[,;\s]+/).filter(Boolean).some((b) => host === b || host.endsWith('.' + b.replace(/^\*?\./, '')));
}

async function agentFor(u) {
  const isHttps = u.protocol === 'https:';
  const direct = isHttps ? httpsAgent : httpAgent;
  if (proxyCfg.type === 'direct' || bypassed(u.hostname)) return direct;
  let proxyUrl = '';
  if (proxyCfg.type === 'custom') proxyUrl = (proxyCfg.url || '').trim();
  else if (proxyCfg.type === 'system' && systemResolver) {
    const hit = sysCache.get(u.origin);
    if (hit && hit.exp > Date.now()) proxyUrl = hit.url;
    else {
      try { proxyUrl = await systemResolver(u.href); } catch { proxyUrl = ''; }
      sysCache.set(u.origin, { url: proxyUrl, exp: Date.now() + 60000 });
      if (sysCache.size > 500) sysCache.clear();
    }
  }
  if (!proxyUrl) return direct;
  const agents = makeAgents(proxyUrl);
  return agents ? (isHttps ? agents.https : agents.http) : direct;
}

function setProxy(cfg, resolver) {
  if (typeof cfg === 'string') cfg = cfg ? { type: 'custom', url: cfg } : { type: 'direct' };
  proxyCfg = Object.assign({ type: 'direct', url: '', bypass: '' }, cfg || {});
  if (resolver !== undefined) systemResolver = resolver;
  sysCache.clear();
}

/** 把 Chromium 的 PAC 结果（"PROXY host:port; DIRECT"）转成代理地址 */
function pacToUrl(pac) {
  for (const part of String(pac || '').split(';')) {
    const m = /^\s*(PROXY|HTTPS|SOCKS5?|SOCKS4)\s+(\S+)/i.exec(part);
    if (!m) continue;
    const kind = m[1].toUpperCase();
    return (kind.startsWith('SOCKS') ? 'socks5://' : kind === 'HTTPS' ? 'https://' : 'http://') + m[2];
  }
  return '';
}

function setHostRules(headers, hosts) {
  hostHeaders = Array.isArray(headers) ? headers : [];
  hostMap = [];
  if (Array.isArray(hosts)) {
    for (const h of hosts) {
      const i = String(h).indexOf('=');
      if (i > 0) hostMap.push([String(h).slice(0, i).trim(), String(h).slice(i + 1).trim()]);
    }
  }
}

function hostMatch(host, pattern) {
  if (!pattern) return false;
  if (pattern === '*') return true;
  if (host === pattern || host.endsWith('.' + pattern) || host.includes(pattern)) return true;
  try { return new RegExp(pattern).test(host); } catch { return false; }
}

function extraHeadersFor(urlObj) {
  const out = {};
  for (const rule of hostHeaders) {
    if (rule && rule.header && hostMatch(urlObj.hostname, rule.host)) Object.assign(out, rule.header);
  }
  return out;
}

function hasHeader(headers, name) {
  const n = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === n);
}

function getHeader(headers, name) {
  const n = name.toLowerCase();
  for (const k of Object.keys(headers || {})) if (k.toLowerCase() === n) return headers[k];
  return undefined;
}

function normalizeHeaders(h) {
  const out = {};
  if (!h) return out;
  if (typeof h === 'string') {
    try { h = JSON.parse(h); } catch { return out; }
  }
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined || v === null) continue;
    if (/^(ua|user_agent)$/i.test(k)) out['User-Agent'] = String(v);
    else out[k] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

function decompress(buf, encoding) {
  try {
    encoding = (encoding || '').toLowerCase();
    if (encoding.includes('gzip')) return zlib.gunzipSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
    if (encoding.includes('deflate')) {
      try { return zlib.inflateSync(buf); } catch { return zlib.inflateRawSync(buf); }
    }
    if (encoding.includes('br')) return zlib.brotliDecompressSync(buf);
  } catch (e) {
    // 有些服务器声明了压缩但实际未压缩
  }
  return buf;
}

async function rawRequest(urlStr, opts, again = 0) {
  let u;
  try { u = new URL(urlStr); } catch (e) { throw new Error('无效的地址: ' + urlStr); }
  for (const [from, to] of hostMap) {
    if (u.hostname === from) { u.hostname = to; break; }
  }
  const agent = (u.protocol === 'http:' || u.protocol === 'https:') ? await agentFor(u) : null;
  return new Promise((resolve, reject) => {
    const isHttps = u.protocol === 'https:';
    if (u.protocol !== 'http:' && !isHttps) return reject(new Error('不支持的协议: ' + u.protocol));
    const headers = Object.assign({}, extraHeadersFor(u), opts.headers || {});
    if (!hasHeader(headers, 'user-agent')) headers['User-Agent'] = DEFAULT_UA;
    if (!hasHeader(headers, 'accept-encoding') && !opts.stream) headers['Accept-Encoding'] = 'gzip, deflate, br';
    if (!hasHeader(headers, 'accept')) headers['Accept'] = '*/*';
    // 去掉 host 头，避免与目标冲突
    for (const k of Object.keys(headers)) if (k.toLowerCase() === 'host') delete headers[k];
    let body = opts.body;
    if (body !== undefined && body !== null && !Buffer.isBuffer(body)) body = Buffer.from(String(body));
    if (body) headers['Content-Length'] = body.length;
    let got = false; // 已经开始收到回应
    const req = (isHttps ? https : http).request({
      protocol: u.protocol,
      hostname: u.hostname.replace(/^\[|\]$/g, ''),
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: (opts.method || 'GET').toUpperCase(),
      headers,
      agent,
      rejectUnauthorized: false,
      servername: u.hostname,
    }, (res) => { got = true; resolve({ res, url: u.href }); });
    const timeout = opts.timeout || 15000;
    req.setTimeout(timeout, () => req.destroy(new Error('请求超时')));
    req.on('error', (e) => {
      // 沿用的旧连接恰好被服务器关掉了：换一条连接再发，不算失败。已经开始收回应的不重发
      if (!got && req.reusedSocket && /^(ECONNRESET|EPIPE)$/.test(e.code) && again < 5 && !(opts.signal && opts.signal.aborted)) resolve(rawRequest(urlStr, opts, again + 1));
      else reject(e);
    });
    if (opts.signal) {
      if (opts.signal.aborted) req.destroy(new Error('已取消'));
      else opts.signal.addEventListener('abort', () => req.destroy(new Error('已取消')), { once: true });
    }
    if (body) req.write(body);
    req.end();
  });
}

/**
 * 发起请求（读取完整响应体）。
 * @returns {Promise<{code:number, headers:object, body:Buffer, url:string}>}
 */
async function request(url, opts = {}) {
  let method = (opts.method || 'GET').toUpperCase();
  let body = opts.body;
  let current = url;
  const follow = opts.redirect !== false;
  const deadline = Date.now() + (opts.timeout || 15000);
  for (let i = 0; i < 10; i++) {
    const left = Math.max(1000, deadline - Date.now());
    const { res, url: finalUrl } = await rawRequest(current, { ...opts, method, body, timeout: left });
    const code = res.statusCode;
    if (follow && [301, 302, 303, 307, 308].includes(code) && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, finalUrl).href;
      if (code === 303 || ((code === 301 || code === 302) && method === 'POST')) { method = 'GET'; body = undefined; }
      continue;
    }
    const chunks = [];
    let size = 0;
    const max = opts.maxSize || 64 * 1024 * 1024;
    await new Promise((resolve, reject) => {
      res.on('data', (c) => { size += c.length; if (size > max) { res.destroy(new Error('响应过大')); return; } chunks.push(c); });
      res.on('end', resolve);
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('连接中断')));
    });
    let buf = Buffer.concat(chunks);
    if (method !== 'HEAD') buf = decompress(buf, res.headers['content-encoding']);
    return { code, headers: res.headers, rawHeaders: res.rawHeaders, body: buf, url: finalUrl };
  }
  throw new Error('重定向次数过多');
}

/** 流式请求：返回未读取的响应流（用于视频转发）。 */
async function stream(url, opts = {}) {
  let current = url;
  for (let i = 0; i < 10; i++) {
    const { res, url: finalUrl } = await rawRequest(current, { ...opts, stream: true, timeout: opts.timeout || 20000 });
    const code = res.statusCode;
    if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, finalUrl).href;
      continue;
    }
    return { code, headers: res.headers, res, url: finalUrl };
  }
  throw new Error('重定向次数过多');
}

function charsetOf(contentType) {
  const m = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType || '');
  return m ? m[1].toLowerCase() : '';
}

function decodeText(buf, charset) {
  charset = (charset || 'utf-8').toLowerCase();
  if (charset === 'utf-8' || charset === 'utf8') {
    let s = buf.toString('utf8');
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    return s;
  }
  try { return iconv.decode(buf, charset); } catch { return buf.toString('utf8'); }
}

/** 以文本读取，自动识别响应编码（gbk/gb2312 等）。 */
async function text(url, opts = {}) {
  const r = await request(url, opts);
  let cs = charsetOf(r.headers['content-type']);
  if (!cs) {
    const head = r.body.subarray(0, 2048).toString('latin1');
    const m = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head);
    if (m) cs = m[1].toLowerCase();
  }
  return { ...r, text: decodeText(r.body, cs || 'utf-8') };
}

async function json(url, opts = {}) {
  const r = await text(url, opts);
  return JSON.parse(r.text);
}

function buildQuery(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v)))
    .join('&');
}

function withQuery(url, params) {
  const q = buildQuery(params);
  if (!q) return url;
  return url + (url.includes('?') ? (/[?&]$/.test(url) ? '' : '&') : '?') + q;
}

module.exports = {
  DEFAULT_UA, CHROME_UA, MOBILE_UA,
  request, stream, text, json, decodeText, charsetOf,
  setProxy, setDoh, pacToUrl, setHostRules, normalizeHeaders, getHeader, hasHeader, buildQuery, withQuery, hostMatch,
};
