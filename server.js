const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3088;
const PUBLIC_DIR = path.join(__dirname, 'public');
const QR_SESSIONS = new Map();
const QUN_APPID = '715030901';
const QUN_DAID = '73';
const QUN_S_URL = 'https://qun.qq.com/member.html';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * 反转义 QQ 群接口返回的 HTML 实体（如 &nbsp; &amp; &lt; &gt; &quot; &#39; 等）
 */
function unescapeHtml(str) {
  if (typeof str !== 'string' || !str) return '';
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * 从 Cookie 字符串提取指定字段
 */
function getCookieValue(cookieStr, name) {
  if (!cookieStr) return '';
  const regex = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`);
  const match = cookieStr.match(regex);
  return match ? match[1].trim() : '';
}

/**
 * 根据 skey / p_skey 计算 QQ 群接口鉴权参数 bkn (g_tk)
 */
function computeBkn(cookieStr) {
  const skey = getCookieValue(cookieStr, 'skey') || getCookieValue(cookieStr, 'p_skey');
  if (!skey) return null;
  let hash = 5381;
  for (let i = 0; i < skey.length; i++) {
    hash += (hash << 5) + skey.charCodeAt(i);
  }
  return hash & 0x7fffffff;
}

/**
 * 根据 qrsig 计算 ptqrlogin 所需的 ptqrtoken
 */
function computePtqrToken(qrsig) {
  let hash = 0;
  for (let i = 0; i < qrsig.length; i++) {
    hash += (hash << 5) + qrsig.charCodeAt(i);
  }
  return 2147483647 & hash;
}

/**
 * 从 fetch Response 的 Set-Cookie 头提取并合并到 cookieMap
 */
function collectSetCookies(response, cookieMap) {
  const setCookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [];
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0];
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = firstPart.slice(0, eqIdx).trim();
    const v = firstPart.slice(eqIdx + 1).trim();
    if (v) {
      cookieMap.set(k, v);
    }
  }
}

function serializeCookieMap(cookieMap) {
  return [...cookieMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function cleanupExpiredQrSessions() {
  const now = Date.now();
  for (const [id, sess] of QR_SESSIONS.entries()) {
    if (now - sess.createdAt > 5 * 60 * 1000) {
      QR_SESSIONS.delete(id);
    }
  }
}

/**
 * 解析 ptuiCB('66','0','','0','二维码未失效。', '') 返回参数数组
 */
function parsePtuiCB(text) {
  const m = String(text || '').match(/ptuiCB\((.*)\)/s);
  if (!m) return null;
  const args = [];
  const regex = /'([^']*)'/g;
  let match;
  while ((match = regex.exec(m[1])) !== null) {
    args.push(match[1]);
  }
  return args;
}

/**
 * 创建 QQ 扫码登录会话并返回二维码 Base64
 */
async function createQrLoginSession() {
  cleanupExpiredQrSessions();
  const cookieMap = new Map();

  // 1. 获取 pt_login_sig
  const xloginUrl = `https://xui.ptlogin2.qq.com/cgi-bin/xlogin?pt_disable_pwd=1&appid=${QUN_APPID}&daid=${QUN_DAID}&hide_close_icon=1&s_url=${encodeURIComponent(QUN_S_URL)}`;
  const xResp = await fetch(xloginUrl, {
    headers: { 'User-Agent': DEFAULT_UA, 'Referer': QUN_S_URL },
  });
  collectSetCookies(xResp, cookieMap);
  const loginSig = cookieMap.get('pt_login_sig') || '';

  // 2. 拉取二维码图片与 qrsig
  const qrUrl = `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QUN_APPID}&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=${QUN_DAID}&pt_3rd_aid=0`;
  const qrResp = await fetch(qrUrl, {
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': 'https://xui.ptlogin2.qq.com/',
      'Cookie': serializeCookieMap(cookieMap),
    },
  });
  collectSetCookies(qrResp, cookieMap);
  const qrsig = cookieMap.get('qrsig');
  if (!qrsig) {
    throw new Error('未能从 QQ 登录服务获取 qrsig，请稍后重试');
  }

  const buf = Buffer.from(await qrResp.arrayBuffer());
  const sessionId = crypto.randomBytes(12).toString('hex');
  QR_SESSIONS.set(sessionId, {
    qrsig,
    loginSig,
    cookieMap,
    createdAt: Date.now(),
  });

  return {
    ok: true,
    sessionId,
    qrImage: `data:image/png;base64,${buf.toString('base64')}`,
  };
}

/**
 * 轮询扫码状态；成功后跟随 check_sig 跳转拿到 qun.qq.com 的完整 Cookie
 */
async function checkQrLoginStatus(sessionId) {
  cleanupExpiredQrSessions();
  const sess = QR_SESSIONS.get(sessionId);
  if (!sess) {
    return { ok: true, status: 'expired', message: '二维码会话已过期，请刷新二维码' };
  }

  const ptqrtoken = computePtqrToken(sess.qrsig);
  const pollUrl =
    `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${encodeURIComponent(QUN_S_URL)}` +
    `&ptqrtoken=${ptqrtoken}&ptredirect=1&h=1&t=1&g=1&from_ui=1&ptlang=2052` +
    `&action=0-0-${Date.now()}&js_ver=24082715&js_type=1` +
    `&login_sig=${encodeURIComponent(sess.loginSig)}&pt_uistyle=40&aid=${QUN_APPID}&daid=${QUN_DAID}&`;

  const resp = await fetch(pollUrl, {
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': 'https://xui.ptlogin2.qq.com/',
      'Cookie': serializeCookieMap(sess.cookieMap),
    },
  });
  collectSetCookies(resp, sess.cookieMap);
  const text = await resp.text();
  const args = parsePtuiCB(text);
  if (!args || !args.length) {
    return { ok: false, error: '无法解析 QQ 登录状态返回' };
  }

  const code = args[0];
  const checkSigUrl = args[2] || '';
  const msg = args[4] || '';
  const nickname = args[5] || '';

  if (code === '66') {
    return { ok: true, status: 'waiting', message: msg || '请使用手机 QQ 扫描二维码' };
  }
  if (code === '67') {
    return { ok: true, status: 'scanned', message: msg || '已扫码，请在手机 QQ 上确认登录' };
  }
  if (code === '65') {
    QR_SESSIONS.delete(sessionId);
    return { ok: true, status: 'expired', message: msg || '二维码已失效，请点击刷新' };
  }
  if (code === '0') {
    // 跟随 check_sig 跳转收集 qun.qq.com 域下的 p_skey / skey / uin 等 Cookie
    const finalCookies = new Map(sess.cookieMap);
    let nextUrl = checkSigUrl;
    for (let hop = 0; hop < 6 && nextUrl; hop++) {
      const r = await fetch(nextUrl, {
        redirect: 'manual',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Cookie': serializeCookieMap(finalCookies),
          'Referer': 'https://xui.ptlogin2.qq.com/',
        },
      });
      collectSetCookies(r, finalCookies);
      const loc = r.headers.get('location');
      if (loc && (r.status === 301 || r.status === 302 || r.status === 303 || r.status === 307)) {
        nextUrl = new URL(loc, nextUrl).toString();
      } else {
        break;
      }
    }

    // 只保留 qun.qq.com 请求所需的有效字段，去掉临时 qrsig
    finalCookies.delete('qrsig');
    finalCookies.delete('pt_login_sig');
    const cookieStr = serializeCookieMap(finalCookies);
    QR_SESSIONS.delete(sessionId);

    if (computeBkn(cookieStr) === null) {
      return { ok: false, error: '扫码成功但未能获取到 skey/p_skey，请重试或手动粘贴 Cookie' };
    }

    return {
      ok: true,
      status: 'success',
      nickname,
      cookie: cookieStr,
      message: '登录成功',
    };
  }

  return { ok: true, status: 'error', code, message: msg || `未知状态 (${code})` };
}

/**
 * 读取 JSON 请求体
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * 统一调用 QQ 群接口（仅允许白名单内的接口）
 */
async function callQunApi(endpoint, cookie, paramsObj) {
  const ALLOWED_ENDPOINTS = new Set([
    'get_group_list',
    'search_group_members',
    'delete_group_member',
  ]);
  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    throw new Error('不允许调用未授权的接口');
  }

  const cleanCookie = String(cookie || '').replace(/[\r\n]+/g, '').trim();
  if (!cleanCookie) {
    return { ok: false, status: 400, error: '请先填写 qun.qq.com 的 Cookie' };
  }

  const bkn = computeBkn(cleanCookie);
  if (bkn === null) {
    return {
      ok: false,
      status: 400,
      error: 'Cookie 中未找到 skey 或 p_skey，请确认是在已登录的 https://qun.qq.com 页面复制的完整 Cookie',
    };
  }

  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(paramsObj || {})) {
    if (v !== undefined && v !== null) {
      form.set(k, String(v));
    }
  }
  form.set('bkn', String(bkn));

  const url = `https://qun.qq.com/cgi-bin/qun_mgr/${endpoint}`;
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'Cookie': cleanCookie,
        'Origin': 'https://qun.qq.com',
        'Referer': 'https://qun.qq.com/member.html',
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      body: form.toString(),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `请求 QQ 接口失败：${err.message}` };
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return {
      ok: false,
      status: 502,
      error: `QQ 接口返回非 JSON 内容（HTTP ${response.status}），可能是登录态已失效`,
    };
  }

  if (data.ec !== 0 && data.errcode !== 0) {
    const code = data.ec ?? data.errcode;
    let hint = data.em || '接口返回错误';
    if (code === 1 || code === 4 || code === 11 || code === -100000) {
      hint = `登录态已过期或无权限（错误码 ${code}），请重新在 qun.qq.com 复制 Cookie`;
    }
    return { ok: false, status: 200, code, error: hint, raw: data };
  }

  return { ok: true, bkn, data };
}

function normalizeGroupList(list, category) {
  if (!Array.isArray(list)) return [];
  return list.map((g) => ({
    gc: String(g.gc),
    gn: unescapeHtml(g.gn || ''),
    owner: String(g.owner || ''),
    category,
  }));
}

function normalizeMembers(mems, levelname) {
  if (!Array.isArray(mems)) return [];
  return mems.map((m) => {
    const lvObj = m.lv || {};
    const lvKey = lvObj.level != null ? String(lvObj.level) : '';
    return {
      uin: String(m.uin),
      nick: unescapeHtml(m.nick || ''),
      card: unescapeHtml(m.card || ''),
      role: Number(m.role ?? 2), // 0: 群主, 1: 管理员, 2: 普通成员
      g: Number(m.g ?? -1),     // 0: 男, 1: 女, -1: 未知
      qage: Number(m.qage ?? 0),
      join_time: Number(m.join_time ?? 0),
      last_speak_time: Number(m.last_speak_time ?? 0),
      level: lvKey,
      level_name: (levelname && lvKey && levelname[lvKey]) ? levelname[lvKey] : (lvKey || '-'),
      point: Number(lvObj.point ?? 0),
    };
  });
}

function serveStatic(req, res) {
  let reqPath = (req.url || '/').split('?')[0];
  if (reqPath === '/') reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && urlObj.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, mode: 'read-only', port: PORT });
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/shutdown') {
    sendJson(res, 200, { ok: true, message: '本地服务正在关闭' });
    console.log('收到网页关闭指令，正在退出本地服务...');
    setTimeout(() => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 300);
    }, 100);
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/qr/create') {
    try {
      const data = await createQrLoginSession();
      return sendJson(res, 200, data);
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: err.message });
    }
  }

  if (req.method === 'GET' && urlObj.pathname === '/api/qr/status') {
    try {
      const sessionId = urlObj.searchParams.get('sessionId') || '';
      if (!sessionId) {
        return sendJson(res, 400, { ok: false, error: '缺少 sessionId' });
      }
      const data = await checkQrLoginStatus(sessionId);
      return sendJson(res, 200, data);
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/groups') {
    try {
      const body = await readJsonBody(req);
      const result = await callQunApi('get_group_list', body.cookie, {});
      if (!result.ok) {
        return sendJson(res, result.status || 400, result);
      }
      const d = result.data;
      const create = normalizeGroupList(d.create, 'create');
      const manage = normalizeGroupList(d.manage, 'manage');
      const join = normalizeGroupList(d.join, 'join');
      return sendJson(res, 200, {
        ok: true,
        bkn: result.bkn,
        groups: { create, manage, join },
        total: create.length + manage.length + join.length,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/members') {
    try {
      const body = await readJsonBody(req);
      const gc = String(body.gc || '').trim();
      if (!/^\d+$/.test(gc)) {
        return sendJson(res, 400, { ok: false, error: '无效的群号 (gc)' });
      }
      const st = Math.max(0, Number(body.st) || 0);
      const end = Math.max(st, Number(body.end) || (st + 39));
      const sort = Number(body.sort) || 0;

      const result = await callQunApi('search_group_members', body.cookie, {
        gc,
        st,
        end,
        sort,
      });
      if (!result.ok) {
        return sendJson(res, result.status || 400, result);
      }
      const d = result.data;
      const levelname = d.levelname || {};
      return sendJson(res, 200, {
        ok: true,
        gc,
        count: Number(d.count ?? 0),
        search_count: Number(d.search_count ?? d.count ?? 0),
        max_count: Number(d.max_count ?? 0),
        adm_num: Number(d.adm_num ?? 0),
        mems: normalizeMembers(d.mems, levelname),
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/kick') {
    try {
      const body = await readJsonBody(req);
      const gc = String(body.gc || '').trim();
      if (!/^\d+$/.test(gc)) {
        return sendJson(res, 400, { ok: false, error: '无效的群号 (gc)' });
      }
      const rawUins = Array.isArray(body.uins) ? body.uins : [];
      const uins = [...new Set(rawUins.map((u) => String(u || '').trim()).filter((u) => /^\d+$/.test(u)))];
      if (!uins.length) {
        return sendJson(res, 400, { ok: false, error: '请选择至少一个有效 QQ 号' });
      }
      if (uins.length > 20) {
        return sendJson(res, 400, { ok: false, error: '单次批量踢出最多 20 人，请分批提交' });
      }
      const flag = Number(body.flag) === 1 ? 1 : 0; // 0: 允许再次申请, 1: 不再接收加群申请

      const result = await callQunApi('delete_group_member', body.cookie, {
        gc,
        ul: uins.join('|'),
        flag,
      });
      if (!result.ok) {
        return sendJson(res, result.status || 400, result);
      }
      return sendJson(res, 200, {
        ok: true,
        gc,
        kicked: uins,
        flag,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'GET') {
    return serveStatic(req, res);
  }

  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method Not Allowed');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n================================================`);
  console.log(`  QQ 群成员多群查重工具（纯只读模式）已启动`);
  console.log(`  访问地址: http://127.0.0.1:${PORT}`);
  console.log(`  按 Ctrl+C 停止服务`);
  console.log(`================================================\n`);
});
