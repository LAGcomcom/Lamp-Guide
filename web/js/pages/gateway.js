/* ==========================================================================
   pages/gateway.js —— 网关页：八个面覆盖内嵌网关的全部管理路由。

   数据只有一个来源：/admin/api/state。写操作走同一套 admin 路由，所以这里
   的每个开关都和 API 使用者看到的配置是同一份，没有任何一份"界面自己的"
   状态被当成事实。

   八个面（服务 / 模型 / 聚合 / 供应商 / 联网 / Agent / 日志 / 设置）是同一份数据
   的八个视角，各自是左侧菜单里的一个独立入口：改一个代理模式，模型面和联网面
   都要跟着动，因为它们读的是同一份 state。聚合面是唯一的例外——它读
   aggregate/state，因为那条表随临期变化，节奏和主状态不一样。
   ========================================================================== */

import {
  Card, Group, Toggle, Combo, NumberBox, InfoBar, Button, PageHead,
  Dialog, h, icon, clamp, debounce
} from '../components/index.js';
import { providerBrand, BrandMark, brandOf, BRANDS } from '../brands.js';
import createOpenCode from './opencode.js';
import checkinPanel from './checkin.js';

/* mark 只喂给页面自己的时间线：冷启动慢在哪一段，得由页面量出来。 */
function mark(name) {
  try { performance.mark(name); } catch (err) { /* 老内核忽略 */ }
}

const M = {
  gateway: 'Gateway',
  pickSave: 'PickSavePath',
  pickOpen: 'PickOpenPath',
  openPath: 'OpenPath',
  openUrl: 'OpenUrl'
};

/* 面的顺序就是"先看什么"的顺序：服务 → 能力 → 来源 → 出口 → 接入 → 日志 → 配置。
   每一面在左侧菜单里是一个独立入口（shell.js 的 PAGES），页内不再有分面标签。 */
export const FACES = [
  { key: 'service', label: 'Service' },
  { key: 'models', label: 'Models' },
  /* 聚合排在模型之后、供应商之前：它讲的是"同一个模型从哪一家的额度里发出去"，
     读的人刚看完模型清单，接着就想知道"这些模型在几处有、先烧谁"。 */
  { key: 'aggregate', label: 'Aggregate' },
  /* 渠道排在聚合之后：刚看完「同一个模型有几条退路」，下一个问题就是
     「那些退路的钥匙配齐了吗、缺的是哪一家」。 */
  { key: 'channels', label: 'Channels' },
  { key: 'opencode', label: 'OpenCode' },
  { key: 'providers', label: 'Providers' },
  { key: 'network', label: 'Network' },
  { key: 'agents', label: 'Agent' },
  { key: 'logs', label: 'Logs' },
  { key: 'settings', label: 'Settings' }
];

/* 车道状态：中文与药丸色。颜色只表达状态，不抢行标题。 */
const STATE_LABEL = {
  available: 'Available',
  unknown: 'Not probed',
  throttled: 'Rate limited',
  'region-blocked': 'Region blocked',
  unavailable: 'Unavailable',
  custom: 'Custom'
};

const STATE_TONE = {
  available: 'ok',
  throttled: 'warn',
  'region-blocked': 'warn',
  unavailable: 'bad',
  unknown: 'mute',
  custom: 'mute'
};

const TASK_LABEL = { running: 'Running', done: 'Completed', failed: 'Failed' };

/* 公告的 level 是"这条有多要紧"，不是数据状态；三个词各对应一条色带。 */
const LEVEL_LABEL = { info: 'Notes', warn: 'Note', critical: 'Important' };

/* 七个日志类别，与 logx 的 Cat* 常量一一对应 */
/* 七类日志各自说一件不同的事（谁在访问、上游、正文、路由、管理、探测、
   生命周期），列表里给它们各自的图标，比七张一样的"文件"易扫。 */
const CAT_ICON = {
  access: 'globe',
  upstream: 'cloud',
  content: 'file',
  routing: 'route',
  admin: 'shield',
  probe: 'radar',
  lifecycle: 'play'
};

const LOG_CATS = [
  { id: 'access', label: 'Access' },
  { id: 'upstream', label: 'Upstream' },
  { id: 'content', label: 'Content' },
  { id: 'routing', label: 'Routing' },
  { id: 'admin', label: 'Manage' },
  { id: 'probe', label: 'Probe' },
  { id: 'lifecycle', label: 'Lifecycle' }
];

const PROXY_MODES = [
  { label: 'Follow environment variables', value: 'env' },
  { label: 'Direct', value: 'direct' },
  { label: 'System proxy', value: 'system' },
  { label: 'Custom proxy', value: 'custom' },
  { label: 'Subscription rotation', value: 'rotate' }
];

const EFFORT_OPTIONS = [
  { label: 'Light', value: 'light' },
  { label: 'Balanced', value: 'balanced' },
  { label: 'Deep', value: 'deep' }
];

const ROUTING_OPTIONS = [
  { label: 'Catalog order', value: 'catalog' },
  { label: 'Fastest first token first', value: 'latency' }
];

const LOG_LEVEL_OPTIONS = [
  { label: 'debug (everything)', value: 'debug' },
  { label: 'info', value: 'info' },
  { label: 'warn', value: 'warn' },
  { label: 'error', value: 'error' }
];

const PROTOCOL_OPTIONS = [
  { label: 'OpenAI compatible', value: 'openai' },
  { label: 'Anthropic compatible', value: 'anthropic' }
];

/* ---------------------------------------------------------------- 小工具 */

function pick(o, k, d) {
  if (!o || typeof o !== 'object') return d;
  const v = o[k];
  return v === undefined || v === null ? d : v;
}

function asNumber(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function hrow() {
  const kids = [];
  for (let i = 0; i < arguments.length; i += 1) if (arguments[i]) kids.push(arguments[i]);
  return h('div', { class: 'row-list', style: 'flex-direction:row;align-items:center;gap:8px;flex-wrap:wrap' }, kids);
}

function pct(n) {
  const v = asNumber(n, 0);
  if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000) return Math.round(v / 1000) + 'K';
  return String(v);
}

function fmtWindow(n) {
  const v = asNumber(n, 0);
  if (!v) return '—';
  const dec = v % 1000 === 0;
  const k = dec ? v / 1000 : v / 1024;
  if (k < 1000) return Math.round(k) + 'K';
  return Math.round((dec ? v / 1e6 : v / 1048576) * 100) / 100 + 'M';
}

/* clock 把网关日志里的 ISO 时间缩成"月-日 时:分:秒"——日志表只有一格宽度,
   完整时间戳会把消息挤成两行。 */
function clock(iso) {
  const s = String(iso == null ? '' : iso);
  if (!s) return '—';
  const m = s.match(/(-|^)(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
  if (m) return m[3] + '-' + m[4] + ' ' + m[5] + ':' + m[6] + ':' + m[7];
  const d = new Date(s);
  if (!isFinite(d.getTime())) return s.slice(0, 19);
  const p = (x) => (x < 10 ? '0' + x : String(x));
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' +
    p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function stamp(ms) {
  const v = asNumber(ms, 0);
  if (!v) return '';
  const d = new Date(v);
  const p = (x) => (x < 10 ? '0' + x : String(x));
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function tail(s, n) {
  const v = String(s == null ? '' : s);
  return v.length > n ? v.slice(0, n) + '…' : v;
}

/* cleanDetail turns the gateway's raw refusal text into one readable line.
   上游把 {"type":"error","error":{"type":"RegionError","message":"…"}} 整段塞进
   detail，直接铺在卡片副标题上会把整行撑爆；这里取 type 与 message，
   其余原文仍留在展开区。 */
function cleanDetail(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  const brace = s.indexOf('{');
  if (brace < 0) return s;
  try {
    const obj = JSON.parse(s.slice(brace));
    const inner = (obj && obj.error) || obj;
    const kind = String((inner && inner.type) || '');
    const msg = String((inner && inner.message) || '');
    if (kind || msg) {
      return [kind, msg].filter(Boolean).join('：');
    }
  } catch (err) {
    /* 不是 JSON：当成一句话，截短即可。 */
  }
  return s;
}

function stateTag(state) {
  const key = String(state || 'unknown');
  return h('span', { class: 'pill tone-' + (STATE_TONE[key] || 'mute'),
    text: STATE_LABEL[key] || key });
}

function toneTag(text, tone) {
  return h('span', { class: 'pill ' + (tone || 'tone-mute'), text: String(text == null ? '' : text) });
}

/* fieldCard：一整行铺开的"标题 + 说明 + 输入框"。
   卡片网格默认是 [图标 | 标题 | 控件] 三格，控件占右边一列 —— 那条规则适合
   开关和选值，不适合"要读/要贴一条 URL"的字段：右边留给输入框，左边就只剩
   两百来像素，一串地址会按 anywhere 折成竖条。这里换成块布局，输入框独占一行。
   见 controls.css 的 .gw-field-card。 */
function fieldCard(opts) {
  const o = opts || {};
  const card = h('div', { class: 'card gw-field-card' });
  const head = h('div', { class: 'gw-field-head' });
  if (o.icon) head.append(h('span', { class: 'card-icon' }, icon(o.icon)));
  const main = h('div', { class: 'card-main has-desc' });
  main.append(h('div', { class: 'card-title', text: o.title }));
  if (o.desc) main.append(h('div', { class: 'card-desc', text: o.desc }));
  head.append(main);
  card.append(head);
  const line = h('div', { class: 'gw-field-line' });
  line.append(textField({
    value: o.value, placeholder: o.placeholder, mono: true, onChange: o.onChange
  }));
  card.append(line);
  return card;
}

/* 单行文本输入。只在失焦或回车时提交，避免每敲一个字就打一次网关。 */
function textField(opts) {
  const o = opts || {};
  const initial = o.value == null ? '' : String(o.value);
  const input = h('input', {
    class: 'text-box',
    type: o.password ? 'password' : 'text',
    placeholder: o.placeholder || '',
    value: initial
  });
  if (o.width) input.style.minWidth = o.width + 'px';
  if (o.mono) input.style.fontFamily = 'var(--font-mono, monospace)';
  let last = initial;
  const commit = () => {
    if (input.value === last) return;
    last = input.value;
    if (o.onChange) o.onChange(input.value);
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { commit(); input.blur(); }
  });
  return input;
}

/* ==========================================================================
   页面
   ========================================================================== */

export default function createPage(ctx, options) {
  const face = (options && options.face) || 'service';
  if (face === 'opencode') return createOpenCode(ctx);
  const faceMeta = FACES.find((f) => f.key === face) || FACES[0];

  const root = h('div', { class: 'page' });
  const head = PageHead({ title: faceMeta.label, actions: [] });
  const body = h('div', { class: 'page-body' });
  root.append(head, body);

  let state = null;
  let downReason = '';
  let alertBar = null;
  let showAllModels = false;
  let modelFilter = '';
  /* 已取消勾选的那一段默认折起：它下面可能压着二十多张卡。 */
  let modelsFold = false;
  let autoRefresh = null;

  /* 各面的临时编辑态：不动 state，写失败后界面就不会比后端更乐观。 */
  const draft = {
    provider: null,
    catalog: null,
    proxyTest: null,
    qoder: null,
    wb: null,
    wbTimer: null,
    logs: null,
    logQuery: { cats: ['access', 'lifecycle'], level: '', q: '', day: '' },
    /* 聚合面自己的一份表：它随临期变化，和主状态不是同一个刷新节奏。 */
    aggregate: null,
    aggregateError: '',
    aggOpen: {},
    aggQuery: '',
    aggPage: 0,
    aggRefreshing: false,
    /* 渠道面同样有自己的一份表：它含登录态与逐家额度，节奏比主状态快。 */
    channels: null,
    channelsError: '',
    checkins: null,
    checkinError: ''
  };

  function hideBar() {
    if (alertBar && alertBar.parentNode) alertBar.parentNode.removeChild(alertBar);
    alertBar = null;
  }

  /* 一条报错必须**看得见**：它挂在 .page-body 的最前面，而 .page-body 在
     .content 里是可滚动的那一筒——用户滚到第 20 张渠道卡再点「登录」时，
     信息条被 prepend 到 3000px 之上的文档开头（实测 scrollTop 2316，
     可见区间 40..780），于是「点了没反应」：条在 DOM 里、在屏幕外。
     钉住（.is-pinned）而不是把页面滚回去：报错不该顺手把用户正在看的
     那一屏挪走，而他可能正要再点一次同一张卡。 */
  function showBar(severity, title, message, action) {
    hideBar();
    alertBar = InfoBar({
      severity, title, message: message || '',
      action: action || null,
      onClose: () => { alertBar = null; }
    });
    alertBar.classList.add('is-pinned');
    body.prepend(alertBar);
    return alertBar;
  }

  const ok = (title, message) => showBar('success', title, message);
  const bad = (title, message) => showBar('error', title, message);

  /* ------------------------------------------------------------ 与宿主通信 */

  async function host(method, payload) {
    try {
      const res = await ctx.call(method, payload);
      if (!res || typeof res !== 'object') {
        return { ok: false, thrown: true, error: 'The backend returned nothing' };
      }
      return res;
    } catch (err) {
      return { ok: false, thrown: true, error: String((err && err.message) || err) };
    }
  }

  /* 网关的唯一门。path 是 admin 路由名；body 为 undefined 时是 GET。
     extra.saveTo / extra.loadFrom 让导出类路由直接落盘、导入从磁盘读回来。 */
  async function gw(path, payload, extra) {
    const args = { path, body: payload === undefined ? null : payload };
    if (extra) {
      if (extra.saveTo) args.saveTo = extra.saveTo;
      if (extra.loadFrom) args.loadFrom = extra.loadFrom;
    }
    const res = await host(M.gateway, args);
    if (window.__gwTrace) {
      window.__gwTrace.push({
        path, ok: res && res.ok, code: res && res.code, error: res && res.error,
        keys: res && res.data && typeof res.data === 'object' && !Array.isArray(res.data)
          ? Object.keys(res.data).length : null
      });
    }
    if (!res || res.ok !== true) {
      return { ok: false, error: (res && res.error) || 'The gateway isn\'t responding', code: res && res.code };
    }
    return { ok: true, data: res.data };
  }

  /* 一次写操作：成功后重载 state，失败就把后端那句话原样报出来。 */
  async function write(path, payload, title) {
    const res = await gw(path, payload === undefined ? {} : payload);
    if (!res.ok) {
      bad(title || 'Save failed', res.error);
      return false;
    }
    await load();
    render();
    return true;
  }

  /* settings 的二十多个开关只有一个写入口：POST settings，只带改动的那一项。 */
  async function setSetting(key, value, title) {
    const patch = {};
    patch[key] = value;
    return write('settings', patch, title || 'Setting not saved');
  }

  async function load() {
    const res = await gw('state');
    if (!res.ok) {
      downReason = res.error;
      state = null;
      return false;
    }
    state = res.data || {};
    downReason = '';
    return true;
  }

  /* ------------------------------------------------------------ 复用小件 */

  function copyText(text, okTitle) {
    try {
      const ta = document.createElement('textarea');
      ta.value = String(text == null ? '' : text);
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      ok(okTitle, '');
    } catch (err) {
      bad('Copy failed', String(err));
    }
  }

  async function openPathAt(path) {
    const p = String(path || '');
    if (!p) return;
    const res = await host(M.openPath, { path: p });
    if (!res.ok) bad('Couldn\'t open', res.error || '');
  }

  async function openUrlAt(url) {
    const s = String(url || '');
    if (!s) return;
    const res = await host(M.openUrl, { url: s });
    if (!res.ok) bad('Couldn\'t open the link', res.error || '');
  }

  async function exportRoute(route, suggested, title) {
    const picked = await host(M.pickSave, { prompt: title, name: suggested });
    if (!picked.ok) { bad('Couldn\'t pick a save location', picked.error || ''); return; }
    const d = picked.data || {};
    if (d.canceled) return;
    const res = await gw(route, undefined, { saveTo: String(d.path || '') });
    if (!res.ok) { bad(title + 'Failed', res.error); return; }
    const out = res.data || {};
    ok(title + 'Done', tail(out.path, 80) + '  ·  ' + asNumber(out.bytes, 0) + ' bytes');
  }

  async function importRoute(title) {
    const picked = await host(M.pickOpen, { prompt: title });
    if (!picked.ok) { bad('Couldn\'t pick a file', picked.error || ''); return; }
    const d = picked.data || {};
    if (d.canceled) return;
    const p = String(d.path || '');
    const name = p.split(/[\\/]/).pop();
    const yes = await confirmDialog(title, 'will use "' + name + '" replaces the gateway\'s current config. This machine\'s port and primary key are kept.');
    if (!yes) return;
    const res = await gw('import', undefined, { loadFrom: p });
    if (!res.ok) { bad(title + 'Failed', res.error); return; }
    ok(title + 'Done', name);
    await load();
    render();
  }

  function confirmDialog(title, message, primaryLabel = 'Continue') {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
      const dlg = Dialog({
        title,
        content: h('div', { class: 'gw-hint', text: message }),
        primaryLabel,
        onPrimary: () => { finish(true); },
        secondaryLabel: 'Cancel',
        onSecondary: () => { finish(false); }
      });
      dlg.node.addEventListener('pointerdown', (e) => { if (e.target === dlg.node) finish(false); });
      dlg.open();
      if (primaryLabel !== 'Continue') dlg.card.querySelector('button')?.focus({ preventScroll: true });
    });
  }


  /* ------------------------------------------------------- 面：渠道账号 */

  /* 这一面回答的是「29 家里哪几家真的能发请求」，以及「其余几家缺什么」。
     它与聚合面分工明确：聚合面讲「同一个模型有几条退路」（读 aggregate/state），
     这一面讲「每条退路的钥匙在哪」（读 channel/state）。两个数据源分开取，
     因为它们的节奏不同：额度一分钟内可复用，登录态要实时。 */

  async function loadChannels() {
    await loadCheckins();
    const res = await gw('channel/state');
    if (!res.ok) { draft.channelsError = res.error; draft.channels = null; return false; }
    draft.channelsError = '';
    draft.channels = res.data || {};
    return true;
  }

  async function loadCheckins() {
    const res = await gw('checkin/state');
    draft.checkinError = res.ok ? '' : res.error;
    if (res.ok) draft.checkins = res.data;
  }

  async function saveCheckins(patch) {
    if (!draft.checkins) return;
    const res = await gw('checkin/settings', { ...draft.checkins.settings, ...patch });
    if (!res.ok) bad('Check-in settings not saved', res.error);
    await loadCheckins(); render();
  }

  async function runCheckins() {
    const res = await gw('checkin/run', {});
    if (!res.ok) bad('Check-in not started', res.error);
    await loadCheckins(); render();
  }

  /* 登录形态的一句话说明。四种形态要用户做的事完全不同，
     写成同一句「请登录」会让「贴 Key」那 12 家的入口看起来像坏了。 */
  const LOGIN_KIND_LABEL = {
    paste: 'Paste key',
    'qoder-device': 'Browser authorization',
    device: 'Device code',
    pkce: 'Browser authorization',
    poll: 'Browser authorization',
    /* cliflow 是官方 CLI 的两段式授权：动作与浏览器授权完全相同（开一个页面、
       回来等这里变绿），差别只在「令牌由本机铸、授权页由上游给」。 */
    cliflow: 'Browser authorization',
    /* ticket 与 claw 都是华为系的两段式：动作同样是「开一个页面、回来等」，
       差别在票据由浏览器回本机 / 状态由云端登记。 */
    ticket: 'Browser authorization',
    claw: 'Browser authorization',
    qr: 'Scan QR'
  };

  const TIER_LABEL = {
    expiry: 'Sort by real expiry time',
    never: 'Included on permanent quota',
    none: 'Joins on permanent quota (upstream has no quota endpoint)'
  };

  /* 授权口仍走不通的几家：端点都在，卡在**本项目拿不到的那把密钥**上。
     这份名单是**事实记录**，不是配置：每家后面都附着实测那句回话，等它不再成立时
     把它从这里删掉即可，不需要改别处。

     ⚠️ 这里曾经还列着 codearts / cline / raccoon 三家，那三条都已在实现侧修好
     （ticket 形态 / 正确的 WorkOS 客户端 / 本机铸码），故移出名单 —— 留着会让
     用户以为它们坏了，而实际上现在点「登录」就能进。 */
  const UPSTREAM_BLOCK_NOTE = {
    /* loomy 的扫码已经**整条走通**（出码 → 扫码 → 用微信 code 换讯飞会话，
       签名用的是随客户端分发的公开账号密钥）。唯一还剩一步的是「这个微信
       还没绑过讯飞手机号」——那时后端会把「差一次短信绑定」如实报出来，
       不会静默转圈。这里只留那一句出路。 */
    loomy: 'WeChat QR already returns a full session; only when "this WeChat has no iFlytek phone bound"'
      + 'you first need to bind a phone number in the Loomy client (then come back and scan).',
  };
  /* zcode 的授权口现在**通了**（init 要的是本机铸的 64 位 pollToken + provider:zai，
     两段式合同见 chprov 的 cliflow 实现）。但它仍是「抄一份也行」的渠道：
     授权页被墙、账号是别人的、设备标识没法自证时，从 ZCode 客户端里抄一份 jwt
     与 device_mid 比重新登录快。这一格是备用入口，不是坏掉的记录。 */
  const PASTE_FALLBACK_NOTE = {
    zcode: 'Fallback: copy zcodejwttoken from the ZCode client (%USERPROFILE%\\.zcode\\v2\\credentials.json),'
      + 'Add this machine\'s deviceMid (deviceMid in telemetry-state.json). The quota endpoint returns 400 code 3001 without x-device-mid.'
  };
  const hasUpstreamBlock = (id) => Object.prototype.hasOwnProperty.call(UPSTREAM_BLOCK_NOTE, id);
  const hasPasteFallback = (id) => Object.prototype.hasOwnProperty.call(PASTE_FALLBACK_NOTE, id);
  /* 这五家没有登记 PasteLabel（它们本来不该走贴 Key），这里给一句能抄的东西名。 */
  const channelTokenLabel = (id) => ({
    zcode: 'ZCode token', codearts: 'Huawei Cloud AK/SK', cline: 'Cline token',
    loomy: 'Loomy session (you can also copy it from the client)', raccoon: 'Raccoon token'
  }[id] || 'token');

  /* 附加字段的人话名字与填写指引。用原始的 access_key_id / device_mid 当标签，
     用户得先去猜「这个要去哪抄」；而这一列的每一格都是必须去某个控制台找的东西，
     猜错一次就是一次 401，而 401 在面板上长得像「没额度」。 */
  const FIELD_LABEL = {
	 refresh_token: 'Refresh token (optional)',
	 sso_session_id: 'Sign-in session ssoSessionId',
	 token: 'Account session token (optional)',
	 organization_code: 'Organization code (required on the international site)',
    access_key_id: 'Access Key ID（AK）',
    secret_access_key: 'Secret Access Key（SK）',
    security_token: 'STS temporary token (optional)',
    cookie: 'Cookie',
    session: 'Session value',
    access_key: 'Access Key',
    secret_key: 'Secret Key',
    device_mid: 'device_mid (device identifier)',
    device_id: 'device_id (device identifier)',
    zai_access_token: 'zai access token',
    project: 'Project ID',
    org: 'Organization ID',
    uid: 'User ID',
    machine_id: 'Machine ID',
    account_id: 'Account ID',
    product: 'Product line'
  };
  const FIELD_HINT = {
	 refresh_token: 'Filled in, it renews when the access token expires; stored on this machine only.',
	 sso_session_id: 'AStudio\'s sign-in session is separate from the model bearer token; you can also import from a local plugin.',
	 token: 'AStudio\'s account session token; ssoSessionId is used when absent.',
	 organization_code: 'Read from the organization signed in on the current page; on the international site pick the org first, then import.',
    access_key_id: 'The AK from Huawei Cloud "My Credentials → Access Keys".',
    secret_access_key: 'The SK that pairs with the AK; paste it here only once.',
    security_token: 'Only needed for temporary credentials; leave blank for long-lived AK/SK.',
    cookie: 'The channel\'s full cookie from the browser, session fields included.',
    session: 'The session value from the client\'s request headers.',
    access_key: 'The access key used for signing.',
    secret_key: 'Pairs with access_key.',
    device_mid: 'Minted on the client\'s first sign-in; change it when you change accounts.',
    device_id: 'Device identifier; keep the same value for one account.',
    project: 'Cloud project ID; the quota endpoint looks it up.',
    org: 'Organization identifier (company, school, etc.).'
  };
  const fieldLabel = (k) => FIELD_LABEL[k] || k;
  const fieldHint = (k) => FIELD_HINT[k] || '';

  /* 凭据来源的一句话：排查「这个账号为什么不会自动续期」第一眼看的就是它。 */
  const SOURCE_LABEL = {
    paste: 'Paste manually',
    import: 'Import from this machine',
    device: 'Device-code authorization',
    pkce: 'Browser authorization',
    poll: 'Browser authorization',
    cliflow: 'Browser authorization',
    ticket: 'Browser authorization',
    claw: 'Browser authorization',
    qr: 'QR authorization',
    sms: 'SMS authorization',
    lane: 'Gateway-managed'
  };

  /* 这一家的结论：它现在发不发得出请求，以及为什么。
     五种原因要用户做的事完全不同（接入 / 再探测一次 / 换一条 Key / 重新登录 /
     什么都别做），压成一句「未登录」会让人跑去查登录状态，而问题在额度。 */
  function isNativeChannel(id) {
    return ['astudio', 'autoclaw', 'autoclawintl', 'magicrew', 'magicrewintl'].includes(id);
  }

  function chanStatus(c) {
    const q = pick(c, 'quota', {}) || {};
    /* 账号数取两者之中大的那个：workbuddy 的登录态不在凭据表里（在 lane），
       只读 accountCount 会把「已托管登录」说成未接入。qoder 现在是凭据表里的
       真实账号，两个数本来就相等 —— 取大值对它没有副作用。 */
    const n = Math.max(asNumber(pick(c, 'accountCount', 0), 0), asNumber(pick(c, 'accounts', 0), 0));
    if (!n) return { text: 'Not connected', tone: 'tone-mute' };
    /* 有凭据 ≠ 发得出请求：27 家只登记了额度端点与登录形态，本项目没有它们的
       推理实现。先说这一档，否则下面那句「还剩 N 天」会让用户以为这一家已经在
       为他干活了。 */
    if (!pick(c, 'routable', true)) return { text: 'Credentials work · no inference wiring', tone: 'tone-warn' };
    if (pick(q, 'failed', false)) return { text: 'Couldn\'t read the quota this time', tone: 'tone-warn' };
    if (pick(q, 'known', false)) {
      const ms = asNumber(pick(q, 'expiryMs', 0), 0);
      const left = ms - Date.now();
      if (left <= 0) return { text: 'Quota expired', tone: 'tone-bad' };
      return { text: remainText(ms, false), tone: remainTone(ms, false) };
    }
    if (pick(q, 'never', false)) {
      return { text: remainText(0, true, pick(c, 'id', '')), tone: 'tone-mute' };
    }
    return { text: 'The upstream says this quota is unusable', tone: 'tone-warn' };
  }

  /* 一条账号的额度胶囊：口径与上面完全一致，只是喂进去的是一个只有一条账号的
     对象。两处各写一套判据，面板会在「这一家还剩 3 天」与「这个号还剩 20 天」
     之间自相矛盾，而两者都没有说谎。 */
  function chanQuotaTag(q, id) {
    /* 空对象 = 这一条**没读**（后端只在读到读数时才挂 quota）。它不能落到
       「上游说不可用」那一档：那是「上游明确拒绝」，与「还没探测」是两件事。 */
    const o = q || {};
    if (!Object.keys(o).length) return toneTag('Quota not read', 'tone-mute');
    const st = chanStatus({ id, accountCount: 1, quota: o });
    return toneTag(st.text, st.tone);
  }

  /* 一家渠道一卡：卡头是这一家的结论（名字 / 档位 / 状态 / 入口），卡体是它的
     **账号清单**。多账号是这一面的核心事实 —— 额度按账号算，一行只说「3 个账号」
     等于把「哪个号先烧完、哪个号该退」这两件事藏起来，而它们正是用户来这一页
     要做的事。 */
  function channelRow(c) {
    const id = String(pick(c, 'id', ''));
    if (id === 'opencode') return Card({ brand: 'opencode', title: 'OpenCode',
      desc: 'Accounts, anonymous channels, own proxies and model rate limits live on their own pages.', width: 'full',
      right: Button({ label: 'Manage OpenCode', onClick: () => ctx.navigate('gw:opencode') }) });
    const spec = pick(c, 'spec', {}) || {};
    const login = pick(c, 'login', {}) || {};
    const quota = pick(c, 'quota', {}) || {};
    const hint = pick(c, 'tokenHint', {}) || {};
    const have = !!pick(hint, 'present', false);
    const tier = String(pick(c, 'tier', ''));
    const kind = String(pick(login, 'kind', ''));
    const unit = String(pick(c, 'creditUnit', ''));
    const single = !!pick(c, 'single', false);
    const accts = Array.isArray(pick(c, 'accountList', [])) ? pick(c, 'accountList', []) : [];

    /* 「缺什么」只报**用户能填的**那几个。描述表的 ExtraKeys 里还混着 product /
       account_id 这类内部字段（由后端派生，用户无从填），把它们列进「缺」会让
       每一行都挂着一条无法消除的警告 —— 那种警告会训练人忽略整栏。
       qoder 的四格同理：cosy_key / encrypt_user_info 是登录成功后由网关现场铸的，
       machine_id / uid 是读回来的这台设备与账号标识。它们一个都不该由用户填。 */
    const INTERNAL = ['product', 'account_id', 'cosy_key', 'encrypt_user_info', 'machine_id', 'uid']
      .filter((k) => !(id === 'astudio' && k === 'account_id'));
    const extra = (Array.isArray(pick(spec, 'extraKeys', [])) ? pick(spec, 'extraKeys', [])
      : []).map(String).filter((k) => INTERNAL.indexOf(k) < 0);
    const got = Array.isArray(pick(hint, 'extraKeys', [])) ? pick(hint, 'extraKeys', []).map(String) : [];
    const required = new Set(pick(spec, 'requiredExtraKeys', extra));
    const missing = extra.filter((k) => required.has(k) && !got.some((g) => g === k));

    /* 「登没登录」读**同一个来源**：分组与这里都用 loggedIn（含 lane 账号与
       sidecar）。若这里改用「有没有手填凭据」，sidecar 已登录、凭据没导入的那家
       会出现在「已登录」组里却写着「未登录」——同一屏两处互相打脸。 */
    const loggedIn = !!pick(c, 'loggedIn', false) || have;
    const st = chanStatus(c);

    /* 入口文案分三种：贴 Key 形态、只能一个账号的单份形态、可多账号的授权形态。
       多账号那一条写成「加一个账号」而不是「登录」：同一家第二个号也是走这里，
       写「登录」会让人以为点一下就把前一个号换掉了。 */
    /* 用 chan-actions 而不是 agg-turn-move：后者那套 CSS 把按钮压到 26px 宽，
       那是给上下箭头用的，写在带文字的按钮上会把「重新登录」挤成一团。 */
    const actions = h('div', { class: 'chan-actions' });
    if (kind === 'paste') {
      actions.append(Button({
        label: accts.length ? 'Add a key' : 'Paste key', variant: 'subtle',
        onClick: () => promptToken(id, String(pick(login, 'pasteLabel', id)),
          String(pick(login, 'pasteHint', '')), extra, String(pick(c, 'name', id)), accts.length)
      }));
    } else if (single) {
      actions.append(Button({
        label: loggedIn ? 'Sign in again' : 'Sign in', variant: 'subtle',
        onClick: () => startChannelLogin(id, String(pick(c, 'name', id)), true)
      }));
    } else {
      actions.append(Button({
        label: accts.length ? 'Add an account' : 'Sign in', variant: 'subtle',
        onClick: () => startChannelLogin(id, String(pick(c, 'name', id)), false)
      }));
      /* 授权口被上游挡住的几家再挂一个「贴 Key」：它们的登录形态本身没有坏，
         坏的是上游那个端点（客户端 id 被撤销 / 路由没了 / 缺必填参数），而
         凭据本身仍然能从官方客户端里抄到。只留一个必然失败的入口，等于把
         这一格做成死路。 */
      if (hasUpstreamBlock(id) || hasPasteFallback(id)) {
        const note = 'NOTICE:' + (hasUpstreamBlock(id) ? UPSTREAM_BLOCK_NOTE[id] : PASTE_FALLBACK_NOTE[id]);
        actions.append(Button({
          label: 'Paste key', variant: 'subtle',
          onClick: () => promptToken(id, channelTokenLabel(id),
            note, extra, String(pick(c, 'name', id)), accts.length)
        }));
      }
    }

    /* 卡头副标题只放「排查要看的那几样」：厂商 / 形态 / 缺的字段 / 额度端点原文。
       「已登录」不再写进副标题 —— 它已经由右上角的状态胶囊说了，同一句话说两遍
       会让副标题那一行读起来像没信息。 */
    const remainRaw = String(pick(quota, 'remaining', ''));
    const subParts = [
      String(pick(c, 'vendor', '')),
      LOGIN_KIND_LABEL[kind] || kind,
      single ? 'Single account' : '',
      remainRaw ? 'left ' + remainRaw : '',
      missing.length ? 'missing ' + missing.map(fieldLabel).join(' / ') : '',
      typeof c.catalogCount === 'number' && loggedIn ? c.catalogCount + ' models fetched' : '',
      c.catalogError ? 'Model catalog: ' + c.catalogError : ''
    ].filter(Boolean);

    const endpoint = [String(pick(spec, 'method', '')), String(pick(spec, 'baseUrl', '')),
      String(pick(spec, 'path', ''))].filter(Boolean).join(' ');

    const card = h('div', { class: 'chan-card' + (loggedIn ? '' : ' is-off') });

    const head = h('div', { class: 'chan-head' },
      chanMark(id, String(pick(c, 'name', id))),
      h('div', { class: 'chan-head-main' },
        h('div', { class: 'agg-turn-name' },
          h('span', { text: String(pick(c, 'name', id)) }),
          toneTag(isNativeChannel(id) && tier === 'never' ? 'Joins on balance · no exact expiry given' : (TIER_LABEL[tier] || tier), tier === 'expiry' ? 'tone-ok' : 'tone-mute'),
          unit && unit !== 'None' ? toneTag(unit, 'tone-mute') : null,
          accts.length ? toneTag(accts.length + ' accounts', 'tone-mute') : null),
        h('div', { class: 'agg-turn-sub', text: subParts.join('  ·  ') }),
        endpoint ? h('div', { class: 'agg-turn-sub mono chan-endpoint', text: endpoint }) : null),
      h('div', { class: 'chan-head-right' },
        toneTag(st.text, st.tone),
        /* 整家退出只在真的有好几个号时出现：一个号的家，「退出这个号」与
           「退出整家」是同一件事，摆两个按钮只会让人多点一次确认。 */
        accts.length > 1 || (!accts.length && loggedIn)
          ? Button({
            label: accts.length > 1 ? 'Sign out all' : 'Sign out', variant: 'subtle',
            onClick: () => logoutChannel(id, String(pick(c, 'name', id)))
          })
          : null,
        actions));

    card.append(head);

    /* 账号清单：一个号一行，四件事各占一格（谁 / 怎么来的 / 这一份的额度 / 退出）。
       workbuddy 的账号不在凭据表里（由 lane 托管），那时清单为空，必须写一句话顶上
       —— 空白清单会被读成「这一家没有账号」，而它其实有，只是不由这一面管。
       qoder 已经不在这一档：它在渠道面自己登录，凭据就落在这张表里，清单里是真实的行。 */
    const list = h('div', { class: 'chan-accs' });
    /* 「待接入」那几十家里，一个号的都没有 —— 给每一家挂一行「还没有账号」会把
       这一面撑成一长串同义句，而那件事分组标题已经说过了。空清单只留给**
       托管登录**的那一家（workbuddy）：它看起来「没有账号」而其实是有的。 */
    if (!accts.length && loggedIn) {
      list.append(h('div', { class: 'chan-acc is-empty' },
        /* 这一行现在只在 workbuddy 上出现。qoder 的凭据已经进了凭据表（内置
           登录），所以它的清单里是真实的一行，不再走这条「托管」文案 —— 那条
           文案读起来像「这个号不归这里管」，而它其实归这里管。 */
        h('span', { class: 'chan-acc-name', text: 'Connected to the local relay' }),
        h('span', { class: 'chan-acc-meta', text: loggedIn
          ? 'The session comes from the local service; signing out stops its use in the gateway.'
          : 'One channel can hold several accounts; quota counts per account.' })));
    }
    for (const [index, a] of accts.entries()) {
      const key = String(pick(a, 'key', ''));
      const accountID = String(pick(a, 'id', '')).trim();
      const nickname = String(pick(a, 'nickname', '')).trim();
      const label = String(pick(a, 'label', '')).trim();
      const accountName = nickname || (label && label !== accountID && !key.endsWith(':' + label)
        ? label : 'Account ' + (index + 1));
      const identity = accountID || key.replace(/^[^:]+:/, '');
      const shortIdentity = identity.length > 24 ? identity.slice(0, 10) + '…' + identity.slice(-8) : identity;
      const aq = pick(a, 'quota', {}) || {};
      const extraKeys = Array.isArray(pick(a, 'extraKeys', [])) ? pick(a, 'extraKeys', []).map(String) : [];
      /* 附加字段在凭据里只报了「哪些在」，没报值 —— 面板上回显 cookie / AK
         等于一次截图带走全部凭据。这里只说缺了哪几个。 */
      const amiss = extra.filter((k) => required.has(k) && !extraKeys.some((g) => g === k));
      const created = asNumber(pick(a, 'createdAtMs', 0), 0);
      /* 「缺」只在**这一条和别人不一样**时写在这里：整家都缺同一个字段时，
         卡底那句警告已经说过一次，逐行重复会把清单读成一排同样的错。 */
      const onlyThis = accts.length > 1 && amiss.length
        && accts.some((b) => b !== a
          && extra.some((k) => (Array.isArray(pick(b, 'extraKeys', [])) ? pick(b, 'extraKeys', []) : [])
            .map(String).indexOf(k) >= 0 && amiss.indexOf(k) >= 0));
      const meta = [
        SOURCE_LABEL[String(pick(a, 'source', ''))] || String(pick(a, 'source', '')),
        created ? 'connected at ' + stamp(created) : '',
        onlyThis ? 'missing ' + amiss.map(fieldLabel).join(' / ') : ''
      ].filter(Boolean).join('  ·  ');

      /* 圆点跟着这一份的额度走，不是一个恒绿的点：一个号已到期、另一个号还能
         撑二十天，正是这一列要一眼分开的事；全涂成绿色就把它们又合回去了。 */
      const ast = chanStatus({ id, accountCount: 1, quota: aq });
      const dotTone = ast.tone === 'tone-ok' ? 'is-ok'
        : ast.tone === 'tone-bad' ? 'is-bad'
          : ast.tone === 'tone-warn' ? 'is-warn' : 'is-mute';
      /* 额度胶囊与「退出」包成一组：它们是这一行的右侧，
         窄窗里要一起折到名字下面，而不是各自落到不同的格子里。
         分开摆时，退出按钮会掉到第一列那 8px 的圆点格里。 */
      const logout = Button({
        label: 'Sign out', variant: 'subtle',
        onClick: () => logoutChannel(id, String(pick(c, 'name', id)), key, accountName)
      });
      logout.classList.add('chan-logout');
      logout.setAttribute('aria-label', 'Sign out: ' + accountName);
      const row = h('div', { class: 'chan-acc' },
        h('span', { class: 'chan-acc-dot ' + dotTone, 'aria-hidden': 'true' }),
        h('div', { class: 'chan-acc-main' },
          h('div', { class: 'chan-acc-name', text: accountName }),
          identity ? h('div', { class: 'chan-acc-id', text: (accountID ? 'Account ID: ' : 'Credential label: ') + shortIdentity,
            title: identity }) : null,
          h('div', { class: 'chan-acc-meta', text: meta })),
        h('div', { class: 'chan-acc-side' },
          chanQuotaTag(aq, id),
          logout));
      list.append(row);
    }
    /* 清单挂上的条件与上面填内容的条件一致：有账号，或这家由网关托管登录。
       两者都不是时卡片只剩卡头 —— 那正是「待接入」该有的样子。 */
    if (accts.length || loggedIn) card.append(list);

    /* 附加字段缺失要写出来：zcode 缺 device_mid、codearts 缺 AK/SK 时，额度端点
       必然 401，而 401 在读数上表现为「不可用」—— 光看胶囊会以为是「没额度」，
       实际是「凭据不全」。这一句只在有账号却缺字段时出现，不挂在每一行。 */
    if (missing.length && accts.length) {
      card.append(h('div', { class: 'chan-warn', text:
        (kind === 'paste' ? 'When pasting the key, also include ' : 'This channel\'s credentials also need ')
        + missing.map(fieldLabel).join(' / ')
        + ', otherwise the quota endpoint returns 401 (which reads like "no quota").' }));
    }
    return card;
  }

  /* 贴 Key 的对话框：token 一个框，附加字段按描述表的 ExtraKeys 逐个给一格。
     附加字段不做「可以留空」的写法：codearts 缺 AK/SK 时请求必然 401，
     而那个 401 与「额度用光」在面板上长得一样。 */
  function promptToken(id, label, hint, extraKeys, chanName, existing) {
    const box = h('div', { class: 'chan-form' });
    /* 这一家已经接了账号时，先把那句「再加一个」写在最上面：它是这个框存在的
       理由（额度按账号算），而用户看到「换 Key」会以为要点掉旧的。
       同一家的第二个 Key = 第二个账号，两个号一起参与轮换。 */
    /* 那句话只在**已经有号**时才写：零账号的家说「不会覆盖已有账号」，
       等于告诉用户这里本来有一条他不认识的凭据。 */
    if (chanName && existing > 0) {
      box.append(h('div', { class: 'chan-form-lead', text:
        '「' + chanName + '" already has  ' + existing + ' accounts: what you paste here is an additional one,'
        + 'Existing accounts stay; quota is shown per account.' }));
    } else if (hint && hint.indexOf('NOTICE:') >= 0) {
      /* 这一家的授权口被上游挡着（客户端 id 被撤销 / 端点没了 / 缺必填参数），
         面板仍要给出**能走通的那条路**：从官方客户端里抄一份现成的凭据。
         只报「发起登录失败」会让这一格变成死路，而它本来是可用的。 */
      box.append(h('div', { class: 'chan-form-lead', text: hint.replace('NOTICE:', '').trim() }));
    } else {
      /* 家名已经在标题上，这里不再重复：同一句名字写三遍，对话框第一屏就只剩
         一个名字，读不出「这一步要做什么」。 */
      box.append(h('div', { class: 'chan-form-lead', text:
        'This channel has no accounts yet. What you paste is the first; paste again for a second,'
        + 'Each account\'s quota and status can be viewed after saving.' }));
    }
    const tokenInput = h('input', {
      class: 'text-box', type: 'password', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'Paste ' + (label || 'token')
    });
    box.append(h('div', { class: 'chan-field' },
      h('span', { class: 'chan-field-label', text: label || 'token' }), tokenInput));
    const extras = {};
    for (const k of extraKeys) {
      /* 占位文字不要与下面那条提示重复：fieldHint 已经作为 .chan-field-hint 写在
         输入框下面（它是必须读懂的指令），再原样放进 placeholder 会让同一句话
         在框内外各出现一次，看起来像两件事。占位只放字段名本身。 */
      const inp = h('input', {
        class: 'text-box', type: ['sso_session_id', 'token', 'refresh_token'].includes(k) ? 'password' : 'text', autocomplete: 'off', spellcheck: 'false',
        placeholder: fieldLabel(k) || k
      });
      extras[k] = inp;
      /* 每一格都写出「这是什么、去哪抄」：这一列的每一样都是要跑到某个控制台
         去翻出来的东西，标签只有 access_key_id 时用户得先猜它是什么。 */
      box.append(h('div', { class: 'chan-field' },
        h('span', { class: 'chan-field-label', text: fieldLabel(k) }),
        inp,
        fieldHint(k) ? h('span', { class: 'chan-field-hint', text: fieldHint(k) }) : null));
    }
    /* 昵称：同一家的两个号如果都叫「账号 1 / 账号 2」，两台机器上是同一串，
       用户分不出该退哪一个。留一格让他自己命名，比事后猜要省事。 */
    const nickInput = h('input', {
      class: 'text-box', type: 'text', autocomplete: 'off',
      placeholder: 'Name this account (optional)'
    });
    box.append(h('div', { class: 'chan-field' },
      h('span', { class: 'chan-field-label', text: 'Account name' }), nickInput,
      h('span', { class: 'chan-field-hint', text: 'Tells one account from another in the list; shown locally only.' })));
    /* 那句 NOTICE 已经在顶部当正文读过一遍了，这里不再重复第二遍：
       同一句话在对话框里出现两次，读起来像两件不同的事。 */
    if (hint && hint.indexOf('NOTICE:') < 0) box.append(h('div', { class: 'chan-form-hint', text: hint }));
    let alive = true;
    const dlg = Dialog({
      /* 标题写「哪一家」，字段标签写「抄什么」：两者写同一句时，那个框里会出现
         两行一样的「Qoder token」，用户会以为有两处要填。 */
      title: chanName ? ('Paste key · ' + chanName) : (label || 'Paste credentials'),
      content: box,
      secondaryLabel: 'Cancel',
      primaryLabel: 'Save and read quota',
      onPrimary: async () => {
        /* 空值不许提交：贴 Key 这一形态里，token 空着却带着附加字段（例如只填了
           cookie）也会被后端收下，存进去的是一份永远 401 的凭据 —— 面板上它算
           「已登录」，而它一次都发不出去。 */
        const token = tokenInput.value.trim();
        const falt = extraKeys.filter((k) => !extras[k].value.trim());
        if (!token && falt.length === extraKeys.length) {
          bad('No credentials yet', 'At least fill in "' + (label || 'token') + '」。');
          return false;
        }
        const body = { id, token };
        const nick = nickInput.value.trim();
        if (nick) body.nickname = nick;
        const ex = {};
        for (const k of Object.keys(extras)) {
          const v = extras[k].value.trim();
          if (v) ex[k] = v;
        }
        if (Object.keys(ex).length) body.extra = ex;
        const res = await gw('channel/token', body);
        if (!res.ok) { bad('Credentials not saved', res.error); return false; }
        await loadChannels();
        render();
        const q = pick(res.data || {}, 'quota', {}) || {};
        const added = !!pick(res.data || {}, 'added', false);
        const n = asNumber(pick(res.data || {}, 'accountCount', 0), 0);
        if (pick(q, 'failed', false)) {
          bad('Credentials saved, but the quota couldn\'t be read this time', cleanDetail(String(pick(q, 'detail', ''))));
        } else {
          /* 「新增」与「更新」要分开说：用户若以为点了「加一个 Key」而实际覆盖
             了原来那条，他会以为旧账号还在轮换。 */
          ok(added ? 'Added a new account' : 'Updated this account\'s credentials',
            (n ? 'This channel now has ' + n + ' accounts  ·  ' : '')
            + (pick(q, 'known', false)
              ? 'This one ' + remainText(asNumber(pick(q, 'expiryMs', 0), 0), false)
              : (pick(q, 'never', false) ? (isNativeChannel(id) ? 'The balance works; the upstream gave no exact expiry.' : 'This one joins rotation on permanent quota.') : 'No quota reading was provided.')));
        }
        alive = false;
        return true;
      }
    });
    dlg.open();
    tokenInput.focus();
  }

  /* 开一次授权，然后按会话给的节奏轮询。轮询上限就是会话的过期时刻，
     不是「试到成功」—— 挂着一个永远不结束的定时器会让面板一直转圈。 */
  async function startChannelLogin(id, chanName, single) {
    const res = await gw('channel/login', { id });
    /* 失败那一句必须说清「是谁失败了、上游说了什么」：这一面有 29 家，
       「无法开始登录」放在整页顶上时，用户看不出是哪一家，也看不出是
       「这一家还没接」还是「上游这次拒了」——两者要做的事完全不同。 */
    if (!res.ok) {
      bad('「' + (chanName || id) + '" couldn\'t start signing in',
        cleanDetail(res.error) || 'The upstream didn\'t answer.');
      return;
    }
    const sess = pick(res.data || {}, 'session', {}) || {};
    const kind = String(pick(res.data || {}, 'kind', ''));
    const openUrl = String(pick(sess, 'openUrl', ''));
    const userCode = String(pick(sess, 'userCode', ''));
    const qr = String(pick(sess, 'qrImage', ''));
    const detail = String(pick(sess, 'detail', ''));
    if (!openUrl && !qr && !userCode) {
      bad('The upstream gave no authorization entry point', detail || 'The description only offers the paste-key path');
      return;
    }
    const box = h('div', { class: 'chan-form' });
    /* 第一步永远是「这一家要你做什么」。四种形态各自的动作完全不同：
       设备码要抄一段码、浏览器授权要开一个页、扫码要拿手机、短信要收验证码。
       只写「请登录」会让其中三种看起来像卡住了。 */
    const KIND_STEP = {
      device: '1. Click "Open authorization page"; 2. Enter the code below; 3. Come back and wait for this to turn green.',
      pkce: '1. Click "Open authorization page"; 2. Sign in and approve in the browser; 3. Come back and wait for this to turn green.',
      poll: '1. Click "Open authorization page"; 2. Sign in and approve in the browser; 3. Come back and wait for this to turn green.',
      cliflow: '1. Click "Open authorization page"; 2. Sign in and approve in the browser; 3. Come back and wait for this to turn green.',
      ticket: '1. Click "Open authorization page"; 2. Sign in in the browser; 3. Come back, the credentials are exchanged here; wait for green.',
      claw: '1. Click "Open authorization page"; 2. Sign in and approve in the browser; 3. Come back and wait for this to turn green.',
      /* Qoder 的设备授权：授权页是它自己的登录页，没有码要抄，也不用手机扫码。
         它与 poll 的区别只在等待那一档（上游回 404 = 还在等），但用户看到的动作
         完全相同，所以这一句照写「打开→登录→回来等」。 */
      'qoder-device': '1. Click "Open authorization page"; 2. Sign in to Qoder in the browser and confirm; 3. Come back and wait for green.',
      qr: '1. Scan the code below with the channel\'s phone app; 2. Confirm on the phone; 3. Come back and wait for this to turn green.'
    };
    box.append(h('div', { class: 'chan-form-lead', text:
      KIND_STEP[kind] || 'Authorize in the browser as described below; on success the channel\'s account appears in the list.' }));
    if (single) {
      /* 「只有一份」的理由要说准：qoder 那一份是**转发层**只认一份凭据，不是
         「由别的程序托管」。写错了会让用户以为凭据不在网关里，从而去别处找。 */
      box.append(h('div', { class: 'chan-form-hint', text:
        'This channel\'s requests all use one local relay path, so only one session is kept: signing in again replaces it.' }));
    }
    if (qr) box.append(h('img', { class: 'chan-qr', src: qr, alt: 'Scan to sign in' }));
    if (userCode) {
      box.append(h('div', { class: 'chan-field-label', text: 'Enter this code on the authorization page' }));
      box.append(h('div', { class: 'chan-code mono', text: userCode }));
    }
    if (openUrl) {
      box.append(h('div', { class: 'chan-field-label', text: 'Authorization page' }));
      box.append(h('div', { class: 'chan-url mono', text: openUrl }));
    }
    if (detail) box.append(h('div', { class: 'chan-form-hint', text: detail }));
    const statusLine = h('div', { class: 'chan-status-line', text:
      'Waiting for the upstream to confirm… this line turns into "Signed in" when it works.' });
    box.append(statusLine);
    let polling = true;
    const dlg = Dialog({
      title: 'Signed in · ' + (chanName || id),
      content: box,
      secondaryLabel: 'Cancel',
      primaryLabel: openUrl ? 'Open authorization page' : 'I\'ve confirmed',
      onPrimary: () => {
        if (openUrl) {
          /* ⚠️ 这里过去调 window.__zenOpenUrl，而这个全局**从未被注入**过
             （实测 typeof 为 "undefined"），于是每次都落到 window.open；
             WebView2 没挂 NewWindowRequested 处理器时那个调用不弹窗也不报错，
             用户看到的就是「点了，什么都没发生」。
             宿主有 OpenUrl 这一个真实通道（ShellExecute 交给默认浏览器），
             走它才真正打得开；打不开也由它如实报一句原因。 */
          openUrlAt(openUrl);
          return false; // 不关窗：用户还要回来等轮询
        }
        return false;
      },
      onSecondary: () => { polling = false; }
    });
    dlg.open();
    const deadline = asNumber(pick(sess, 'expiresAtMs', 0), 0) || (Date.now() + 600000);
    const interval = Math.max(1000, asNumber(pick(sess, 'intervalMs', 2000), 2000));
    const tick = async () => {
      if (!polling) return;
      if (Date.now() > deadline) {
        polling = false;
        statusLine.textContent = 'Sign-in timed out. Close the window and start again.';
        return;
      }
      const res2 = await gw('channel/poll?id=' + encodeURIComponent(id));
      if (!polling) return;
      if (!res2.ok) {
        polling = false;
        statusLine.textContent = 'Sign-in failed: ' + res2.error;
        return;
      }
      const st = String(pick(res2.data || {}, 'state', ''));
      if (st === 'wait' || st === 'pending' || st === '') {
        setTimeout(tick, interval);
        return;
      }
      if (st !== 'ok') {
        polling = false;
        statusLine.textContent = 'The upstream says it can\'t continue (' + st + '). Close the window and open it again.';
        return;
      }
      polling = false;
      dlg.close();
      await loadChannels();
      render();
      ok('Signed in', (chanName || id) + ' \'s account is saved; check its status in the account list.');
    };
    setTimeout(tick, interval);
  }

  /* 退一个账号，或退整家（key 为空）。
     不带 key 的退出会把这一家的全部账号一起清掉，而用户点的可能只是清单里
     某一行 —— 那两者的后果差好几个号，所以两个入口的文案必须不同。 */
  async function logoutChannel(id, name, key, accLabel) {
    const all = !key;
    const msg = all
      ? 'Will clear "' + name + '". The gateway will stop using these accounts.'
      : 'Will sign out "' + name + '" account "' + accLabel + '"; the other accounts aren\'t affected.';
    const yes = await confirmDialog(all ? 'Sign out all accounts' : 'Sign out this account', msg, all ? 'Sign out all' : 'Sign out account');
    if (!yes) return;
    const res = await gw('channel/logout', all ? { id } : { id, key });
    if (!res.ok) { bad('Sign-out failed', res.error); return; }
    await loadChannels();
    render();
    const left = asNumber(pick(res.data || {}, 'remaining', 0), 0);
    ok(all ? 'Signed out of the channel' : 'Signed out of this account',
      all ? name : (left ? 'This channel still has ' + left + ' accounts.' : 'This channel has no accounts left.'));
  }

  /* 渠道账号面：29 家的入口。
     它和聚合面是**两个数据源**：聚合面读 aggregate/state（讲「这个模型有几条退路」），
     这一面读 channel/state（讲「每条退路的钥匙在哪」）。分开取是因为节奏不同：
     额度一分钟内可复用，登录态必须实时。 */
  /* 从本机插件的凭据库导入。结果要逐栏念出来：只报「导入 N 家」会把一次
     部分成功说成成功，而用户会以为「其余那几家也已经好了」。 */
  async function importChannels() {
    const res = await gw('channel/import', {});
    if (!res.ok) { bad('Import failed', res.error); return; }
    const out = res.data || {};
    const rr = pick(out, 'result', {}) || {};
    const got = asNumber(pick(out, 'imported', 0), 0);
    const accounts = asNumber(pick(out, 'accounts', 0), 0);
    const read = asNumber(pick(rr, 'read', 0), 0);
    const skipped = pick(rr, 'skipped', {}) || {};
    const names = Object.keys(skipped).filter((k) => {
      /* 「同一渠道的其他账号」那一类不是失败：那一条本来就该被合并。
         把它们混进跳过列表会让一次完整的导入看起来像丢了东西。 */
      return String(skipped[k]).indexOf('Merge') < 0 && String(skipped[k]).indexOf('Replace') < 0;
    });
    await loadChannels();
    render();
    if (!got) {
      bad('No credentials to import', names.length
        ? names.slice(0, 4).map((k) => k + '（' + String(skipped[k]) + '）').join('；')
        : (String(pick(rr, 'note', '')) || 'This machine has no credential store from the reference plugin.'));
      return;
    }
    /* 家数与账号数分开念：同一家的第二个号也进来了，只说「导入 3 家」会让
       用户以为那 5 个号里只进来了 3 个。 */
    ok('Import ' + got + ' channels · ' + accounts + ' accounts', names.length
      ? 'didn\'t come over ' + names.length + ' items: ' + names.slice(0, 4).map(
        (k) => k + '（' + String(skipped[k]) + '）').join('；')
        + (names.length > 4 ? '; the rest ' + (names.length - 4) + ' items likewise' : '')
      : (read ? 'read ' + read + ' items, ' : '')
        + 'Multiple accounts on one channel import separately.');
  }

  function buildChannelFace() {
    const data = draft.channels;
    if (!data) {
      return h('div', { class: 'page-body', style: 'gap:32px' },
        Group({
          title: 'Channel accounts',
          desc: 'Sign-in and quota readings for 29 channels. Once a channel is signed in here, the Aggregate page puts it into rotation.'
        }).node,
        Card({
          icon: 'key',
          width: 'full',
          title: draft.channelsError ? 'Couldn\'t read channel status' : 'Reading channel status',
          desc: draft.channelsError
            ? draft.channelsError + '  ·  This page waits for the gateway to mount the channel/state route.'
            : 'Read each channel\'s quota once and it will show up.',
          right: Button({ label: 'Retry', variant: 'standard', onClick: async () => { await loadChannels(); render(); } })
        }));
    }
    const list = (Array.isArray(pick(data, 'channels', [])) ? pick(data, 'channels', []) : [])
      .slice().sort((a, b) => {
        /* 已登录的排前面，组内按「谁更临期」排：这一面第一眼要回答的是
           「哪一个号马上要烧完」，而字母序把它埋在三十行之后。 */
        const av = pick(pick(a, 'quota', {}) || {}, 'expiryMs', 0);
        const bv = pick(pick(b, 'quota', {}) || {}, 'expiryMs', 0);
        const aon = pick(a, 'loggedIn', false) ? 0 : 1;
        const bon = pick(b, 'loggedIn', false) ? 0 : 1;
        if (aon !== bon) return aon - bon;
        if (av && bv && av !== bv) return av - bv;
        if (av && !bv) return -1;
        if (!av && bv) return 1;
        return String(pick(a, 'id', '')).localeCompare(String(pick(b, 'id', '')));
      });
    const totals = pick(data, 'totals', {}) || {};
    const pages = [];

    const top = Group({
      title: 'Channel accounts',
      desc: 'Credentials come only from your own actions: pasting a key or the channel\'s authorization flow. This project reads no client caches.'
    });
    const counts = [
      asNumber(pick(totals, 'channels', 0), 0) + ' channels',
      /* 「凭据账号」而不是「账号」：workbuddy 的号由 lane 托管，不在凭据表里。
         写成「账号」时，页头会说「0 个账号」而同屏又写「1 家已登录」，
         读的人会先怀疑数据，而它只是两个不同的计数口径。 */
      asNumber(pick(totals, 'accounts', 0), 0) + ' stored credentials',
      asNumber(pick(totals, 'loggedIn', 0), 0) + ' channels signed in',
      asNumber(pick(totals, 'withQuota', 0), 0) + ' channels reported quota',
      asNumber(pick(totals, 'expiringSoon', 0), 0) + ' channels expire within three days'
    ];
    /* 供应商数与渠道数分开报：两个数是两件事，合成一句会让"我接了 4 家、
       这里只写 3"读起来像丢了一家。 */
    const provRows = Array.isArray(pick(data, 'providers', [])) ? pick(data, 'providers', []) : [];
    if (provRows.length) {
      counts.push(provRows.length + ' providers (' + asNumber(pick(totals, 'shared', 0), 0) + ' channels share this name)');
    }
    const sumRow = h('div', { class: 'agg-sum' });
    counts.forEach((t) => sumRow.append(h('span', { class: 'agg-sum-item', text: t })));
    top.body.append(sumRow);
    /* 本机已经装过参考插件、在那边登录过好几家时，逐个重扫一次码是白费：
       凭据就在盘上，而用户已经授权过了。这个按钮就是「把那些搬过来」。
       它只补齐空缺（已有凭据不覆盖），并如实报哪几家没搬、为什么。 */
    top.body.append(Card({
      icon: 'key',
      width: 'full',
      title: 'Import signed-in channels from a local plugin',
      desc: 'Credentials are read once and never written back to those files; channels that already have credentials keep them.',
      right: Button({ label: 'Import', variant: 'subtle', onClick: importChannels })
    }));

    /* 供应商 vs 渠道：这一面是「谁有登录入口」，供应商面是「谁有自己的端点」。
       两套数据只在 id 同名时才重叠，所以「我接了 4 家供应商、这里只看到 3 家」
       是**正常的**，而它看起来像漏显示。不写这一格，用户只会去反复点刷新。 */
    if (provRows.length) {
      const solo = provRows.filter((x) => !pick(x, 'channel', false));
      /* 用这一面自己的 chan-card 结构，不用 Card()：Card 是四列 grid
         （图标 / 标题 / 内容 / 尾部），把清单直接 append 进去只会占掉第一列，
         整块被挤成一根竖条。chan-card 本来就是「卡头 + 卡体」两段纵向的。 */
      const card = h('div', { class: 'chan-card' });
      card.append(h('div', { class: 'chan-head' },
        h('span', { class: 'card-brand', 'aria-hidden': 'true' }, icon('profile')),
        h('div', { class: 'chan-head-main' },
          h('div', { class: 'agg-turn-name' },
            h('span', { text: 'How connected providers relate to this page' }),
            toneTag(provRows.length + ' providers', 'tone-mute'),
            toneTag(solo.length ? solo.length + ' providers are direct-only' : 'all share a name', solo.length ? 'tone-warn' : 'tone-ok')),
          h('div', { class: 'agg-turn-sub', text
            : 'Providers are endpoints you enter yourself (direct, key only); channels are the 30-odd list that need sign-in, carry quota and join rotation.'
              + 'The two overlap only when ids match, so "4 connected, 3 shown here" isn\'t a display bug.' })),
        h('div', { class: 'chan-head-right' },
          Button({
            label: 'Go to Providers', variant: 'subtle',
            onClick: () => { if (ctx.navigate) ctx.navigate('gw:providers'); }
          }))));
      const rows = h('div', { class: 'chan-accs' });
      for (const x of provRows) {
        const isCh = !!pick(x, 'channel', false);
        rows.append(h('div', { class: 'chan-acc' },
          h('span', { class: 'chan-acc-dot ' + (isCh ? 'is-ok' : 'is-mute'), 'aria-hidden': 'true' }),
          h('div', { class: 'chan-acc-main' },
            h('div', { class: 'chan-acc-name', text: String(pick(x, 'name', '')) || String(pick(x, 'id', '')) }),
            h('div', { class: 'chan-acc-meta', text: String(pick(x, 'id', ''))
              + '  ·  ' + asNumber(pick(x, 'models', 0), 0) + ' models'
              + '  ·  ' + (pick(x, 'hasKey', false) ? 'Key set' : 'No key') })),
          h('div', { class: 'chan-acc-side' },
            toneTag(isCh ? 'Same-named channels: ' + String(pick(x, 'channelName', '')) : 'Direct only, not in the channel list',
              isCh ? 'tone-ok' : 'tone-mute'))));
      }
      card.append(rows);
      top.body.append(card);
    }
    pages.push(top.node);

    pages.push(checkinPanel(draft.checkins, draft.checkinError, saveCheckins, runCheckins,
      async () => { await loadCheckins(); render(); }));

    /* 只分两组：**按「这一家现在发不发得出请求」切**，不按档位再切一组。
       档位是排序解释（每行右侧的胶囊已经写了），照它切组会让同一家在两组里
       各出现一次 —— 用户数不出「到底有几家没配」。 */
    const groups = [
      {
        key: 'ready', title: 'Connected',
        desc: 'The account is saved; check sign-in and quota here. For usable models and fallback order, see the Aggregate page.'
      },
      {
        key: 'todo', title: 'Pending',
        desc: 'No credentials yet. Use the button at the card\'s top right to connect the way this channel works (paste key / device code / browser authorization / QR).'
      }
    ];
    const isReady = (c) => {
      const have = !!pick(pick(c, 'tokenHint', {}) || {}, 'present', false);
      return !!pick(c, 'loggedIn', false) || have;
    };
    for (const g of groups) {
      const rows = list.filter((c) => (g.key === 'ready' ? isReady(c) : !isReady(c)));
      if (!rows.length) continue;
      /* 账号数只数**凭据表里的条数**，与顶部汇总条用的是同一个数。workbuddy 的
         账号不在表里，若在这里补上一份，页头说 6 个、分组说 7 个，读的人会先
         怀疑整页的数据。它在卡片的清单里自己有一句「账号由 lane 托管」。 */
      const accounts = rows.reduce((n, c) => n + asNumber(pick(c, 'accountCount', 0), 0), 0);
      const box = Group({
        title: g.title + '（' + rows.length + ' channels'
          + (g.key === 'ready' && accounts ? ' · ' + accounts + ' accounts' : '') + '）',
        desc: g.desc
      });
      for (const c of rows) box.body.append(channelRow(c));
      pages.push(box.node);
    }

    return h('div', { class: 'page-body', style: 'gap:32px' }, pages);
  }
  /* ------------------------------------------------------------ 面：服务 */

  function buildServiceFace() {
    const base = String(pick(state, 'baseURL', ''));
    const lan = String(pick(state, 'lanBaseURL', ''));
    const port = asNumber(pick(state, 'port', 0), 0);
    const key = String(pick(state, 'mainKey', ''));
    const settings = pick(state, 'settings', {}) || {};
    const ver = String(pick(state, 'version', ''));
    const uptime = String(pick(state, 'uptime', ''));
    const startedAt = String(pick(state, 'startedAt', ''));
    const dataDir = String(pick(state, 'dataDir', ''));
    const egress = pick(state, 'egress', {}) || {};

    const group = Group({ title: 'Runtime config', desc: 'Anything changed here goes straight into the gateway\'s own config.json.' });

    group.body.append(Card({
      icon: 'server',
      title: 'Base URL',
      desc: base || 'The gateway isn\'t running',
      right: base ? Button({ label: 'Copy', variant: 'subtle', onClick: () => copyText(base, 'Base URL copied') }) : null
    }));

    if (lan) {
      group.body.append(Card({
        icon: 'globe',
        title: 'LAN base URL',
        desc: lan + '  ·  Any device holding the key can reach it',
        right: Button({ label: 'Copy', variant: 'subtle', onClick: () => copyText(lan, 'LAN address copied') })
      }));
    }

    group.body.append(Card({
      icon: 'key',
      title: 'Primary key',
      desc: key ? (key.length > 14 ? key.slice(0, 10) + '…' + key.slice(-4) : key) : '(not generated yet)',
      right: hrow(
        key ? Button({ label: 'Copy', variant: 'subtle', onClick: () => copyText(key, 'Key copied') }) : null,
        Button({ label: 'rotation', variant: 'standard', onClick: rotateKey })
      )
    }));

    group.body.append(Card({
      icon: 'channel',
      title: 'Listen port',
      desc: 'A new port rebuilds the listener at once; connected clients must reconnect.',
      right: NumberBox({
        value: port, min: 1, max: 65535, step: 1,
        onChange: (v) => setSetting('port', Math.round(v), 'Port not saved')
      })
    }));

    group.body.append(Card({
      icon: 'cloud',
      title: 'Allow LAN access',
      desc: pick(settings, 'allowLan', false)
        ? 'Listening on all interfaces. The API still needs a key and the admin page stays local-only.'
        : 'Listens on 127.0.0.1 only. With this on, other devices on the LAN can use the API.',
      right: Toggle({
        checked: !!pick(settings, 'allowLan', false),
        onChange: (v) => setSetting('allowLan', v, 'LAN listening setting not saved')
      })
    }));

    group.body.append(Card({
      icon: 'play',
      title: 'Status',
      desc: 'Version ' + (ver || '—') + '  ·  Uptime ' + (uptime || '—')
        + (startedAt ? '  ·  Started ' + startedAt : '')
        + (egress.ip ? '  ·  Egress ' + egress.ip + (egress.country ? '（' + egress.country + '）' : '') : ''),
      right: dataDir ? Button({ label: 'Data directory', variant: 'subtle', onClick: () => openPathAt(dataDir) }) : null
    }));

    group.body.append(Card({
      icon: 'restart',
      title: 'Launch at startup',
      desc: 'Writes the registry Run entry; same place as the gateway\'s own switch.',
      right: Toggle({
        checked: !!pick(settings, 'autostart', false),
        onChange: (v) => autostart(v)
      })
    }));

    const has = !!pick(settings, 'updateAvailable', false);
    const uver = String(pick(settings, 'updateVersion', ''));
    const selfUpdate = !!pick(settings, 'updateSelfUpdate', false);
    group.body.append(Card({
      icon: 'download',
      title: has ? 'Update available ' + uver : 'Check for updates',
      desc: has
        ? (selfUpdate ? 'You can download it, replace the binary and restart.' : 'This is the bundled build; download manually from the releases page.')
        : 'Current version ' + (ver || '—') + '. Use the button on the right to check once.',
      right: hrow(
        Button({ label: 'Check', variant: 'subtle', onClick: checkUpdate }),
        has && selfUpdate ? Button({ label: 'Update now', variant: 'accent', onClick: applyUpdate }) : null,
        has && !selfUpdate && pick(settings, 'updateURL', '')
          ? Button({ label: 'Releases page', variant: 'subtle', onClick: () => openUrlAt(pick(settings, 'updateURL', '')) })
          : null
      )
    }));

    return group.node;
  }

  function buildEndpointsGroup() {
    const base = String(pick(state, 'baseURL', '')) || 'http://127.0.0.1:PORT/v1';
    const group = Group({ title: 'Compatible endpoint', desc: 'Any client that speaks the OpenAI or Anthropic compatible API can connect.' });
    const rows = [
      ['OpenAI Chat', base + '/chat/completions'],
      ['OpenAI Responses', base + '/responses'],
      ['Anthropic Messages', base + '/messages'],
      ['Model list', base + '/models']
    ];
    /* 端点是一张"地址表"，不是四张卡片：地址必须一行读完（半宽卡片里
       /chat/completions 会在 complet|ions 之间断行，读的人得自己拼回去），
       而四个条目除了地址之外没有别的话要说，各占一张卡只留下大块空白。
       所以整组是一块面板，一行一条：名字 | 等宽地址 | 复制。 */
    const list = h('div', { class: 'ep-list' });
    for (const row of rows) {
      list.append(h('div', { class: 'ep-row' },
        h('span', { class: 'ep-name', text: row[0] }),
        h('code', { class: 'ep-url mono', text: row[1] }),
        Button({ label: 'Copy', variant: 'subtle', onClick: () => copyText(row[1], row[0] + ' Copied') })
      ));
    }
    group.body.append(list);
    return group.node;
  }

  /* 一条公告。见 controls.css 的 .ann-item：色带 = 要紧程度，标题一行，
     正文一列（长文收三行，可展开），日期与动作落到最后一行。 */
  function announcementItem(a) {
    const id = String(pick(a, 'id', ''));
    const linked = String(pick(a, 'url', ''));
    const isUnread = !!pick(a, 'unread', false);
    const level = String(pick(a, 'level', 'info'));
    const bodyText = String(pick(a, 'body', ''));
    const start = String(pick(a, 'start', ''));
    const end = String(pick(a, 'end', ''));

    const titleRow = h('div', { class: 'ann-head' });
    if (isUnread) titleRow.append(h('span', { class: 'ann-dot', 'aria-hidden': 'true' }));
    titleRow.append(h('span', { class: 'ann-title', text: String(pick(a, 'title', id)) }), toneTag(
      LEVEL_LABEL[level] || LEVEL_LABEL.info,
      level === 'critical' ? 'tone-bad' : (level === 'warn' ? 'tone-warn' : 'tone-mute')
    ));

    const item = h('div', {
      class: 'ann-item lv-' + (LEVEL_LABEL[level] ? level : 'info')
        + (isUnread ? ' is-unread' : ' is-read')
    }, titleRow);

    let bodyEl = null;
    if (bodyText) {
      /* 长正文收三行再展开：列表里这一段的作用是「要不要点详情」，不是「现在读完」。
         三百字的版本说明全铺开会把后两条公告推到两屏之外。 */
      const long = bodyText.length > 150;
      bodyEl = h('div', { class: 'ann-body' + (long ? ' is-clamped' : ''), text: bodyText });
      item.append(bodyEl);
    }

    const foot = h('div', { class: 'ann-foot' });
    const span = start && end ? start + ' → ' + end : (start || end ? (start || '—') + ' → ' + (end || 'Long-lived') : '');
    if (span) foot.append(h('span', { class: 'ann-date', text: span }));
    foot.append(h('span', { class: 'ann-gap' }));

    let moreBtn = null;
    if (bodyEl && bodyEl.classList.contains('is-clamped')) {
      moreBtn = Button({
        label: 'Show full text', variant: 'subtle',
        onClick: () => {
          const open = bodyEl.classList.toggle('is-clamped') === false;
          moreBtn.querySelector('span').textContent = open ? 'Collapse' : 'Show full text';
        }
      });
      foot.append(moreBtn);
    }
    if (linked) {
      foot.append(Button({ label: 'Details', variant: 'subtle', onClick: () => openUrlAt(linked) }));
    }
    if (isUnread) {
      foot.append(Button({ label: 'Mark as read', variant: 'subtle', onClick: () => markRead(id) }));
    }
    item.append(foot);
    return item;
  }

  function buildAnnounceGroup() {
    const active = Array.isArray(pick(state, 'announcements', [])) ? pick(state, 'announcements', []) : [];
    const archive = Array.isArray(pick(state, 'announcementArchive', []))
      ? pick(state, 'announcementArchive', []) : [];
    const unread = active.filter((a) => pick(a, 'unread', false)).length;

    /* 这一组没有 Group 头：公告自己的那条横杆就是头。标题和两个数（未读 /
       有效期内）在左边，立刻重拉在右边，下面直接接清单 —— 原来是一行
       「公告」小标题 + 一行说明 + 一张「拉取公告」卡片，三层才走到第一条公告，
       而公告本身那点信息在一屏里被压在下面。 */
    const group = h('section', { class: 'group' });
    const bar = h('div', { class: 'ann-bar' },
      h('span', { class: 'ann-bar-title', text: 'Announcements' }),
      active.length
        ? (unread ? toneTag(unread + ' unread', 'tone-warn') : toneTag('Mark all read', 'tone-mute'))
        : toneTag('No current announcements', 'tone-mute'),
      active.length ? toneTag(active.length + ' items still valid', 'tone-mute') : null,
      h('span', { class: 'ann-gap' }),
      Button({ label: 'Fetch announcements', variant: 'subtle', onClick: refreshAnnouncements })
    );
    group.append(bar);
    const groupBody = h('div', { class: 'group-body' });
    group.append(groupBody);

    /* 一条公告是一段要读完的话，不是一行开关。它单独铺成一列（见 controls.css 的
       .ann-list / .ann-item）：色带说明要紧程度，标题一行，正文按字宽收成一列，
       日期和动作落到最下面一行。原来它是一张卡片、正文塞在 desc 里，半格里
       200px 宽的说明列会把一版更新日志折成二十行竖排字。 */
    const list = h('div', { class: 'ann-list' });
    for (const a of active) list.append(announcementItem(a));
    if (active.length) {
      groupBody.append(list);
    } else {
      groupBody.append(Card({
        icon: 'info',
        width: 'full',
        title: 'Nothing to read right now',
        desc: 'Maintenance notices and release notes show up here after a release.'
      }));
    }

    if (archive.length) {
      groupBody.append(Card({
        icon: 'more',
        width: 'full',
        title: 'Past announcements ' + archive.length + ' items',
        expandable: true,
        content: (() => {
          const box = h('div', { class: 'row-list' });
          for (const a of archive) {
            box.append(h('div', { class: 'gw-form-row' },
              h('div', { class: 'gw-label', text: String(pick(a, 'title', '')) }),
              h('div', { class: 'gw-hint', text: String(pick(a, 'body', '')) + '  ·  ' + String(pick(a, 'end', '')) })
            ));
          }
          return box;
        })()
      }));
    }

    return group;
  }

  function buildMigrationGroup() {
    const group = Group({ title: 'Config migration', desc: 'The export is the gateway\'s own config.json; importing replaces it wholesale.' });
    group.body.append(Card({
      icon: 'download',
      title: 'Export config (keys redacted)',
      desc: 'Use this one for bug reports: primary, agent and provider keys all become placeholders.',
      right: Button({ label: 'Export', variant: 'standard', onClick: () => exportRoute('export', 'lamp-guide-config.json', 'Export config') })
    }));
    group.body.append(Card({
      icon: 'download',
      title: 'Export config (real keys included)',
      desc: 'Use this one to move machines: the file holds working keys.',
      right: Button({ label: 'Export', variant: 'standard', onClick: () => exportRoute('export?secrets=1', 'lamp-guide-config-secrets.json', 'Export full config') })
    }));
    group.body.append(Card({
      icon: 'folder',
      title: 'Import config',
      desc: 'Redacted files import too: local keys and port are kept and placeholders aren\'t taken as credentials.',
      right: Button({ label: 'Choose file', variant: 'standard', onClick: () => importRoute('Import config') })
    }));
    group.body.append(Card({
      icon: 'scale',
      title: 'Export usage CSV',
      desc: 'Daily totals: requests / failed / input / output, plus one column per model.',
      right: Button({ label: 'Export', variant: 'subtle', onClick: () => exportRoute('usage.csv', 'lamp-guide-usage.csv', 'Export usage') })
    }));
    return group.node;
  }

  async function rotateKey() {
    const res = await gw('key/rotate', {});
    if (!res.ok) { bad('Rotation failed', res.error); return; }
    await load();
    render();
    const key = String(pick(res.data || {}, 'key', ''));
    ok('Key rotated', 'Every client must switch to the new key' + (key ? '：' + tail(key, 14) : '') + '  ·  Enabled agent configs get re-injected');
  }

  async function autostart(on) {
    const res = await gw('autostart', { enabled: !!on });
    if (!res.ok) { bad('Launch-at-startup setting not saved', res.error); await load(); render(); return; }
    await load();
    render();
    ok(on ? 'Added to startup' : 'Removed from startup', '');
  }

  async function checkUpdate() {
    const res = await gw('update/check', {});
    if (!res.ok) { bad('Update check failed', res.error); return; }
    const d = res.data || {};
    await load();
    render();
    if (pick(d, 'has', false)) ok('New version found ' + String(pick(d, 'version', '')), '');
    else ok('Already up to date', '');
  }

  async function applyUpdate() {
    const yes = await confirmDialog('Update now', 'The gateway downloads the new version, replaces its binary and restarts. The dashboard drops for a few seconds.');
    if (!yes) return;
    const res = await gw('update/apply', {});
    if (!res.ok) { bad('Update failed', res.error); return; }
    ok('Restarting into the new version', 'Come back to this page in a few seconds to see the new version.');
  }

  async function markRead(id) {
    const res = await gw('announcements/read', { id });
    if (!res.ok) { bad('Marking as read failed', res.error); return; }
    await load();
    render();
  }

  async function refreshAnnouncements() {
    const res = await gw('announcements/refresh', {});
    if (!res.ok) { bad('Fetching announcements failed', res.error); return; }
    ok('Announcements fetched', 'Refreshing automatically in a second.');
    setTimeout(() => { load().then(render); }, 1200);
  }

  /* ------------------------------------------------------------ 面：模型 */

  /* 模型清单分成两段：勾上的在上，取消勾选的在下。
     界线是"广不广播"：hidden 的那些仍接受显式点名调用，只是不写进
     /v1/models 的清单——它不是"停用"。所以两者不该混在一条流里：用户每找
     一个自己要的模型，都得往下跳过一堆自己关掉的。 */
  function modelHaystack(m) {
    return [
      String(pick(m, 'name', '')),
      String(pick(m, 'id', '')),
      String(pick(m, 'providerId', ''))
    ].join(' ').toLowerCase();
  }

  /* 一段模型区块的标题行。两段之间不是"间隔"，是"分界"：勾上的和取消勾选
     的是两种状态，靠一条分隔线加一句"这批会不会广播出去"的说明划开，比多留
     32px 空白更清楚。可折叠的那一段带一枚朝向箭头。 */
  function modelSection(title, count, note, opts) {
    const o = opts || {};
    const row = h('div', { class: 'model-section' + (o.fold ? ' is-foldable' : '') },
      o.fold ? h('span', { class: 'model-section-chev' }, icon(o.open ? 'chevronUp' : 'chevronDown')) : null,
      h('span', { class: 'model-section-title', text: title }),
      h('span', { class: 'pill tone-mute', text: String(count) }),
      h('span', { class: 'model-section-note', text: note })
    );
    if (o.fold && o.onToggle) {
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.classList.toggle('is-open', !!o.open);
      row.addEventListener('click', o.onToggle);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.onToggle(); }
      });
    }
    return row;
  }

  function modelCard(m) {
    const id = String(pick(m, 'id', ''));
    const name = String(pick(m, 'name', id));
    const st = String(pick(m, 'state', 'unknown'));
    const ttft = asNumber(pick(m, 'ttftMs', 0), 0);
    const med = asNumber(pick(m, 'ttftMedMs', 0), 0);
    const cnt = asNumber(pick(m, 'ttftCount', 0), 0);
    const ctx = fmtWindow(pick(m, 'contextWindow', 0));
    const maxOut = fmtWindow(pick(m, 'maxOutput', 0));
    const hidden = !!pick(m, 'hidden', false);
    const custom = !!pick(m, 'custom', false);
    const quotaUsed = asNumber(pick(m, 'quotaUsed', 0), 0);
    const quotaEst = asNumber(pick(m, 'quotaEstimate', 0), 0);
    const throttledAt = asNumber(pick(m, 'throttledAt', 0), 0);
    const eta = asNumber(pick(m, 'recoverEta', 0), 0);
    const tagSource = String(pick(m, 'tagSource', ''));
    const detail = String(pick(m, 'detail', ''));
    const task = pick(m, 'task', null);
    const efforts = Array.isArray(pick(m, 'efforts', [])) ? pick(m, 'efforts', []) : [];
    const running = !!task && String(pick(task, 'status', '')) === 'running';

    const bits = [];
    if (ctx !== '—') bits.push(ctx + ' Context');
    if (maxOut !== '—') bits.push('Max output ' + maxOut);
    if (ttft) bits.push('first token ' + ttft + 'ms');
    if (cnt && med) bits.push('median ' + med + 'ms（' + cnt + ' samples)');
    if (pick(m, 'vision', false)) bits.push('Vision');
    if (pick(m, 'audioInput', false)) bits.push('Audio');
    if (pick(m, 'fileInput', false)) bits.push('Files');
    if (pick(m, 'reasoning', false)) bits.push('Reasoning');
    if (custom) bits.push('Providers ' + String(pick(m, 'providerId', '')));

    const quotaBits = [];
    if (quotaUsed) quotaBits.push('Today ' + pct(quotaUsed) + ' tokens');
    if (quotaEst) quotaBits.push('Quota estimate ' + pct(quotaEst));
    if (throttledAt) {
      quotaBits.push('rate-limited at ' + stamp(throttledAt) + (eta ? ', about  ' + stamp(eta) + ' Recovered' : ''));
    }

    /* 上游拒绝时常把整段 JSON 塞进 detail（RegionError / FreeUsageLimitError…）。
       那些字节属于"排查时要看"的东西，不是卡片副标题：这里只留一句人话，
       原文放进展开区，按等宽字体原样显示。 */
    const detailText = cleanDetail(detail);

    const desc = bits.concat(quotaBits).join('  ·  ')
      + (detailText ? '  ·  ' + tail(detailText, 96) : '');

    /* 尾部只留"这一条现在什么状态"：可用性 + 标签来源 + 正在测。
       「已隐藏」不再画成胶囊——它已经由它所在的段说了（下段整段的标题就是
       「已取消勾选」），同一句话说两遍会让每张卡右边多一格噪音。 */
    const tailChips = [stateTag(st)];
    if (tagSource) {
      const label = tagSource === 'probe' ? 'Measured' : tagSource === 'meta' ? 'Declared'
        : tagSource === 'ai' ? 'AI tagging' : tagSource === 'heuris' ? 'Inferred' : tagSource;
      tailChips.push(toneTag(label, 'tone-mute'));
    }
    if (running) tailChips.push(toneTag('Testing', 'tone-warn'));

    /* 模型卡是一行长清单加三枚胶囊，挤进半格会把说明压成一条竖柱，
       所以它固定整行；这一页读的是"一条一条比较"，不是"扫一眼开关"。 */
    return Card({
      /* 车道卡左边那枚标说"这条模型从哪来"：免费车道是公共车道，自定义供应商
         是自家端点，所以两者用不同的记号，不是同一个通用图标。 */
      icon: custom ? 'server' : 'layers',
      title: name,
      desc,
      width: 'full',
      expandable: true,
      right: h('div', { class: 'row-list', style: 'flex-direction:row;align-items:center;gap:6px;flex-wrap:wrap' },
        tailChips),
      content: (() => {
        const box = h('div', { class: 'row-list', style: 'gap:10px' });

        if (efforts.length) {
          const row = h('div', { class: 'gw-form-row' },
            h('div', { class: 'gw-label', text: 'Three reasoning budgets' }));
          const chips = h('div', { class: 'gw-chips' });
          for (const e of efforts) {
            chips.append(h('span', {
              class: 'pill' + (pick(e, 'isDefault', false) ? ' tone-ok' : ' tone-mute'),
              text: String(pick(e, 'zh', pick(e, 'name', ''))) + ' ' + pct(pick(e, 'tokens', 0))
            }));
          }
          row.append(chips);
          box.append(row);
        }

        box.append(h('div', { class: 'gw-label', text: 'id：' + id }));
        if (detail) {
          box.append(h('div', { class: 'gw-form-row' },
            h('div', { class: 'gw-label', text: 'Upstream\'s own words' }),
            h('div', { class: 'gw-hint mono', style: 'white-space:pre-wrap;overflow-wrap:anywhere',
              text: detailText })
          ));
        }
        box.append(h('div', { class: 'gw-inline' },
          Button({
            label: running ? 'Testing…' : 'Test',
            variant: 'standard',
            icon: 'sync',
            onClick: () => probeOne(id, running)
          }),
          custom ? Button({ label: 'Capability test', variant: 'standard', icon: 'eye', onClick: () => capsProbe(id) }) : null,
          Button({ label: 'Task log', variant: 'subtle', onClick: () => openTasks(id, name) }),
          /* 动作写清楚"点下去会发生什么"，而不是"这是哪个字段"：「可见性」
             读不出方向——它是已被勾上还是即将被取消？两种状态各给一个动词，
             并且不把它做成开关外观：这一行是清单，勾选是这一页的主结果。 */
          Button({
            label: hidden ? 'Select again' : 'Clear selection',
            variant: 'subtle',
            icon: hidden ? 'check' : 'close',
            onClick: () => setVisible(id, hidden)
          })
        ));

        if (task) {
          const steps = Array.isArray(pick(task, 'steps', [])) ? pick(task, 'steps', []) : [];
          const wrap = h('div', { class: 'gw-form-row' },
            h('div', { class: 'gw-label', text:
              'Latest' + (String(pick(task, 'kind', '')) === 'caps' ? 'Capability test' : 'Availability test')
              + '：' + (TASK_LABEL[String(pick(task, 'status', ''))] || '') }));
          for (const s of steps.slice(-4)) {
            wrap.append(h('div', { class: 'gw-step' },
              h('span', { class: 'step-name', text: String(pick(s, 'name', '')) }),
              h('span', { class: 'step-detail', text: String(pick(s, 'detail', '')) || String(pick(s, 'status', '')) }),
              h('span', { class: 'step-ms', text: asNumber(pick(s, 'ms', 0), 0) ? asNumber(pick(s, 'ms', 0), 0) + 'ms' : '' })
            ));
          }
          box.append(wrap);
        }

        return box;
      })()
    });
  }

  function buildModelsFace() {
    const models = Array.isArray(pick(state, 'models', [])) ? pick(state, 'models', []) : [];
    const available = models.filter((m) => String(pick(m, 'state', '')) === 'available').length;
    const probing = String(pick(state, 'probingModel', ''));
    const settings = pick(state, 'settings', {}) || {};

    const group = Group({
      title: 'Free lane',
      desc: models.length
        ? available + ' / ' + models.length + ' available  ·  availability measured from this machine\'s egress'
          + (probing ? '  ·  Probing ' + probing : '')
        : 'No probe results yet'
    });

    /* 整行：这一面现在整页是"一条一条排下来"的清单，插一张半格卡会把
       唯一的左锚线从中间断开。 */
    group.body.append(Card({
      icon: 'sync',
      width: 'full',
      title: 'Re-probe everything',
      desc: 'Re-test the whole free lane from the current egress; every '
        + asNumber(pick(settings, 'probeIntervalMinutes', 0), 0) + ' min per automatic round.',
      right: hrow(
        Button({ label: 'Probe again', variant: 'standard', onClick: reprobeAll }),
        Button({ label: 'Re-tag with AI', variant: 'subtle', onClick: retag })
      )
    }));

    if (!models.length) {
      group.body.append(Card({ icon: 'info', width: 'full', title: 'No models yet', desc: 'The gateway probes the free lane automatically once it starts.' }));
      return group.node;
    }

    /* 搜索是"边打边筛"，不是"打完再筛"。它不重画整页，只重填下面那块结果区：
       render() 会 replaceChildren，把光标和还没提交的字符一起丢掉——原来那个
       筛选框之所以只能在失焦时提交，就是因为这个。这里输入框留在原地。 */
    const searchInput = h('input', {
      class: 'text-box model-search-input',
      type: 'text',
      placeholder: 'Search: name, id or provider',
      value: modelFilter
    });
    const searchCount = h('span', { class: 'model-search-count' });
    const clearBtn = Button({
      label: 'Clear', variant: 'subtle',
      onClick: () => { modelFilter = ''; searchInput.value = ''; searchInput.focus(); paint(); }
    });
    const results = h('div', { class: 'model-results' });

    const onType = debounce(() => { modelFilter = searchInput.value; paint(); }, 90);
    searchInput.addEventListener('input', onType);
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); modelFilter = ''; searchInput.value = ''; paint(); }
    });

    group.body.append(h('div', { class: 'model-search' },
      h('span', { class: 'model-search-field' },
        h('span', { class: 'model-search-icon' }, icon('search')),
        searchInput),
      searchCount,
      clearBtn
    ), results);

    function paint() {
      const q = modelFilter.trim().toLowerCase();
      const hit = q ? models.filter((m) => modelHaystack(m).indexOf(q) >= 0) : models.slice();

      searchCount.textContent = q
        ? hit.length + ' / ' + models.length + ' matches'
        : 'Total ' + models.length + ' ';
      searchCount.classList.toggle('is-zero', q !== '' && hit.length === 0);
      clearBtn.style.display = q ? '' : 'none';

      results.replaceChildren();

      if (q && !hit.length) {
        results.append(Card({
          icon: 'search', width: 'full', title: 'No matching models',
          desc: 'Try another keyword: id, display name or provider (e.g. qoder, intern, nvidia-nim).'
        }));
        return;
      }

      const open = hit.filter((m) => !pick(m, 'hidden', false));
      const shut = hit.filter((m) => pick(m, 'hidden', false));

      /* 上半段：勾上的。这是 /v1/models 真正广播出去的那一批，也是这一页的
         主体，所以它永远展开、永远排在前面。 */
      if (open.length) {
        results.append(modelSection('Selected', open.length, 'Written to /v1/models, visible to clients'));
        const shown = showAllModels || q ? open : open.slice(0, 12);
        for (const m of shown) results.append(modelCard(m));
        if (open.length > shown.length) {
          results.append(Card({
            icon: 'more', width: 'full',
            title: 'Still have ' + (open.length - shown.length) + ' selected models',
            desc: 'Open to see all',
            onClick: () => { showAllModels = true; paint(); }
          }));
        }
      }

      /* 下半段：取消勾选的。它们仍在目录里、仍能按 id 点名调用，只是不写进广播
         清单——所以是"降下去"，不是"删掉"。默认折起来：26 张卡铺在页尾，会把
         上面真正在用的那几张挤到要滚动才看得见。搜索时自动展开，用户搜的词才
         不会落在折起来的那一半里。 */
      if (shut.length) {
        results.append(modelSection('Selection cleared', shut.length,
          'Not written to /v1/models, but still callable by id', {
            fold: true,
            open: modelsFold || q !== '',
            onToggle: () => { modelsFold = !modelsFold; paint(); }
          }));
        if (modelsFold || q) {
          for (const m of shut) results.append(modelCard(m));
        }
      }
    }

    paint();
    return group.node;
  }

  async function reprobeAll() {
    const res = await gw('reprobe', {});
    if (!res.ok) { bad('Probing again failed', res.error); return; }
    ok('Full probe started', 'Results appear as the probe runs; the page refreshes after 30 seconds.');
    setTimeout(() => { load().then(render); }, 2000);
  }

  async function retag() {
    const res = await gw('tags/retag', {});
    if (!res.ok) { bad('Re-tagging failed', res.error); return; }
    const queued = asNumber(pick(res.data || {}, 'queued', 0), 0);
    ok('Queued ' + queued + ' models', 'AI tagging runs in the background and writes back to the model tags.');
  }

  async function setVisible(id, visible) {
    const res = await gw('models/visibility', { id, hidden: !visible });
    if (!res.ok) { bad('Visibility not saved', res.error); return; }
    await load();
    render();
  }

  async function probeOne(id, running) {
    if (running) { ok('This model is being tested', 'Wait for this run to finish; don\'t spend quota twice.'); return; }
    const res = await gw('probe/' + encodeURIComponent(id), {});
    if (!res.ok) { bad('Test failed', res.error); await load(); render(); return; }
    const r = pick(res.data || {}, 'result', null);
    if (r) {
      const st = String(pick(r, 'state', ''));
      const ms = asNumber(pick(r, 'ttftMs', 0), 0);
      ok('Test finished: ' + (STATE_LABEL[st] || st),
        (ms ? 'first token ' + ms + 'ms  ·  ' : '') + String(pick(r, 'detail', '')));
    } else if (pick(res.data || {}, 'running', false)) {
      ok('This model is being tested', 'The result goes back to the card.');
    }
    await load();
    render();
  }

  async function capsProbe(id) {
    const res = await gw('tags/probe', { id });
    if (!res.ok) { bad('Capability test failed', res.error); return; }
    ok('Capability test started', 'Vision, audio and file tests report in stages; open the task log for progress.');
    setTimeout(() => { load().then(render); }, 2000);
  }

  async function openTasks(model, name) {
    const res = await gw('tasks?model=' + encodeURIComponent(model), undefined);
    if (!res.ok) { bad('Reading the task log failed', res.error); return; }
    const runs = Array.isArray(pick(res.data || {}, 'runs', [])) ? pick(res.data || {}, 'runs', []) : [];
    const content = [];
    if (!runs.length) {
      content.push(h('div', { class: 'gw-hint', text: 'This model hasn\'t been tested yet.' }));
    }
    for (const t of runs) {
      const steps = Array.isArray(pick(t, 'steps', [])) ? pick(t, 'steps', []) : [];
      const block = h('div', { class: 'gw-form-row' },
        h('div', { class: 'gw-label', text:
          (String(pick(t, 'kind', '')) === 'caps' ? 'Capability test' : 'Availability test')
          + '  ·  ' + (TASK_LABEL[String(pick(t, 'status', ''))] || String(pick(t, 'status', '')))
          + '  ·  ' + stamp(pick(t, 'started', 0)) }),
        h('div', { class: 'gw-hint', text: 'No. ' + String(pick(t, 'id', '')) })
      );
      for (const s of steps) {
        block.append(h('div', { class: 'gw-step' },
          h('span', { class: 'step-name', text: String(pick(s, 'name', '')) }),
          h('span', { class: 'step-detail', text: String(pick(s, 'detail', '')) || '—' }),
          h('span', { class: 'step-ms', text: asNumber(pick(s, 'ms', 0), 0) ? asNumber(pick(s, 'ms', 0), 0) + 'ms' : '' })
        ));
      }
      const verdicts = pick(t, 'verdicts', null);
      if (verdicts && typeof verdicts === 'object') {
        const parts = [];
        for (const k of Object.keys(verdicts)) parts.push(k + '=' + String(verdicts[k]));
        block.append(h('div', { class: 'gw-hint', text: 'Result: ' + parts.join('  ·  ') }));
      }
      content.push(block);
    }
    const dlg = Dialog({
      title: 'Task log · ' + name,
      content: h('div', { class: 'gw-form',
        style: 'max-height:420px;overflow-y:auto;min-width:min(520px, 80vw)' }, content),
      primaryLabel: 'Close',
      onPrimary: null
    });
    dlg.open();
  }

  /* ------------------------------------------------------------ 面：供应商 */

  function emptyProvider() {
    return {
      id: '', name: '', baseUrl: '', apiKey: '', protocol: 'openai',
      enabled: true, models: [], catalog: [], note: ''
    };
  }

  function applyPreset(p) {
    draft.provider = {
      id: '', name: String(pick(p, 'name', '')),
      baseUrl: String(pick(p, 'baseUrl', '')),
      apiKey: '', protocol: String(pick(p, 'protocol', 'openai')),
      enabled: true, models: [], catalog: [], note: String(pick(p, 'note', ''))
    };
    draft.catalog = null;
    render();
  }

  function editProvider(pv) {
    const models = Array.isArray(pick(pv, 'models', [])) ? pick(pv, 'models', []) : [];
    draft.provider = {
      id: String(pick(pv, 'id', '')),
      name: String(pick(pv, 'name', '')),
      baseUrl: String(pick(pv, 'baseUrl', '')),
      apiKey: '',
      protocol: String(pick(pv, 'protocol', 'openai')),
      enabled: !!pick(pv, 'enabled', true),
      models: models.slice(),
      catalog: [],
      note: String(pick(pv, 'note', ''))
    };
    draft.catalog = null;
    render();
  }

  function providerForm() {
    const p = draft.provider;
    if (!p) return null;

    const wrap = h('div', { class: 'gw-form' });

    wrap.append(h('div', { class: 'gw-label', text: p.id ? 'Edit provider · ' + p.id : 'Add provider' }));

    wrap.append(h('div', { class: 'gw-form-row' }, h('div', { class: 'gw-label', text: 'Name' }),
      textField({ value: p.name, placeholder: 'e.g. NVIDIA NIM', width: 240,
        onChange: (v) => { p.name = v; } })));

    wrap.append(h('div', { class: 'gw-form-row' }, h('div', { class: 'gw-label', text: 'Base URL' }),
      textField({ value: p.baseUrl, placeholder: 'https://…/v1', width: 320, mono: true,
        onChange: (v) => { p.baseUrl = v; } })));

    wrap.append(h('div', { class: 'gw-form-row' }, h('div', { class: 'gw-label', text: 'Protocol' }),
      Combo({ options: PROTOCOL_OPTIONS, value: p.protocol,
        onChange: (v) => { p.protocol = v; } })));

    wrap.append(h('div', { class: 'gw-form-row' },
      h('div', { class: 'gw-label', text: 'API Key' + (p.id ? '(leave blank to keep it)' : '') }),
      textField({ value: p.apiKey, password: true, placeholder: 'Paste the upstream key', width: 320,
        onChange: (v) => { p.apiKey = v; } })));

    if (p.note) wrap.append(h('div', { class: 'gw-hint', text: p.note }));

    wrap.append(h('div', { class: 'gw-inline' },
      Button({ label: 'Fetch model list', variant: 'standard', icon: 'sync', onClick: pullProviderModels }),
      Button({ label: 'Save', variant: 'accent', onClick: saveProvider }),
      Button({ label: 'Cancel', variant: 'subtle', onClick: () => { draft.provider = null; draft.catalog = null; render(); } })
    ));

    if (draft.catalog) {
      const rows = Array.isArray(draft.catalog) ? draft.catalog : [];
      wrap.append(h('div', { class: 'gw-label', text: 'Upstream returned ' + rows.length + ' models; only the selected ones enter the gateway catalog' }));
      const list = h('div', { class: 'row-list', style: 'max-height:280px;overflow-y:auto' });
      for (const row of rows) {
        const id = String(pick(row, 'id', ''));
        const checked = p.models.indexOf(id) >= 0;
        list.append(h('div', { class: 'gw-inline', style: 'justify-content:space-between' },
          h('span', { class: 'gw-hint', style: 'flex:1;color:var(--text-primary)', text: id }),
          Toggle({
            checked,
            onChange: (v) => {
              if (v) { if (p.models.indexOf(id) < 0) p.models.push(id); }
              else { p.models = p.models.filter((x) => x !== id); }
            }
          })
        ));
      }
      wrap.append(list);
    } else if (p.models.length) {
      wrap.append(h('div', { class: 'gw-hint', text: 'Currently selected ' + p.models.length + ' models: ' + p.models.join('、') }));
    }

    return wrap;
  }

  /* 一家供应商 = 一张卡，卡里的字段排成同一组"标签 / 值"格：端点、协议、
     Key、模型各占一格，标题下面第一行就能横向比价。字段写成独立的行而不是
    一句用 · 连起来的长副标题——一串点号分不出哪一段是 Key、哪一段是模型数，
     13 家摆在一起时每家的行还都不一样长。 */
  /* 卡里的每个事实都占一格"标签 / 值"，标签在上用 12px 三级色，值在下用
     13px 主色。写成格子而不是一句用 · 连起来的长副标题，是因为一串点号分不出
     哪一段是 Key、哪一段是模型数，而且十几家摆在一起时每家的行长短不一，
     横向没法比。 */
  /* wide: true 占两格，'all' 占整行。端点这类等宽串给整行——它一断行就分成
     两截，还容易正好卡在容器边缘上，读起来像被裁掉了。 */
  function provField(label, value, opts) {
    const o = opts || {};
    const cls = 'prov-field' + (o.wide === 'all' ? ' is-span' : o.wide ? ' is-wide' : '');
    const v = h('span', {
      class: 'prov-v' + (o.mono ? ' is-mono' : '') + (o.mute ? ' is-mute' : ''),
      text: value == null || value === '' ? '—' : String(value)
    });
    return h('div', { class: cls }, h('span', { class: 'prov-k', text: label }), v);
  }

  /* 排名只在"预设"里出现：它是网关建议的接入顺序；已接入的供应商按用户自己
     接的顺序排，不该被一个名次重新编号。两位数补成 01 这种，竖着对齐好看。 */
  function provRank(rank) {
    const n = asNumber(rank, 0);
    if (!n) return null;
    return h('span', { class: 'prov-rank', 'aria-label': 'Recommended order ' + n,
      text: n < 10 ? '0' + n : String(n) });
  }

  /* 模型清单只铺前三个：一家长清单（ModelScope 七个）会把卡片撑成一大坨，
     而这里要回答的是"这家接进来能跑什么"，完整清单在编辑表单里。 */
  function modelList(models) {
    const head = models.slice(0, 3).join('、');
    return models.length > 3 ? head + ' etc. ' + models.length + ' ' : head;
  }

  function provHead(rankNode, brandKey, name, badge, right) {
    return h('div', { class: 'prov-head' },
      rankNode,
      BrandMark({ id: brandKey || '' }),
      h('div', { class: 'prov-ident' },
        h('span', { class: 'prov-name', text: name }),
        badge || null
      ),
      h('div', { class: 'card-right is-control' }, right || null)
    );
  }

  function presetCard(p) {
    const url = String(pick(p, 'keyUrl', ''));
    const id = String(pick(p, 'id', ''));
    const baseUrl = String(pick(p, 'baseUrl', ''));
    const protocol = String(pick(p, 'protocol', '')) === 'anthropic' ? 'Anthropic' : 'OpenAI';
    const note = String(pick(p, 'note', ''));
    /* 预设是一张"排名清单"，所以每张占整行：01 在 02 上面，扫描顺序就是推荐
       顺序。占半格的话第二名列会插进序列里，名次读起来是锯齿。 */
    /* 预设卡占整行：它是一张"按名次读"的清单，半格里六个字段只能竖着叠，
       一页要滚五轮；整行时它们排成两排格，四家并排也能横向比同一格。 */
    return h('article', { class: 'card prov-card prov-preset has-rank is-full' },
      provHead(
        provRank(pick(p, 'rank', 0)),
        providerBrand(id, baseUrl),
        String(pick(p, 'name', '')),
        null,
        [
          /* 标准形态而不是强调色：十四张卡上各一枚蓝色按钮会把页面压满；
             但也不能退成纯文字——纯文字的"填入表单"看起来像一句标签，点不动。 */
          Button({ label: 'Fill the form', variant: 'standard', onClick: () => applyPreset(p) }),
          url ? Button({ icon: 'link', variant: 'subtle', label: '', onClick: () => openUrlAt(url) }) : null
        ]
      ),
      h('div', { class: 'prov-rows' },
        provField('Free tier', pick(p, 'free', '')),
        provField('Quota', pick(p, 'quota', '')),
        provField('Network', pick(p, 'region', '')),
        provField('Protocol', protocol),
        provField('Endpoint', baseUrl.replace(/^https?:\/\//, ''), { wide: 'all', mono: true }),
        provField('Free models', pick(p, 'models', ''), { wide: 'all' })
      ),
      note ? h('div', { class: 'prov-note', text: note }) : null
    );
  }

  function connectedCard(pv) {
    const id = String(pick(pv, 'id', ''));
    const models = Array.isArray(pick(pv, 'models', [])) ? pick(pv, 'models', []) : [];
    const enabled = !!pick(pv, 'enabled', false);
    const hasKey = !!pick(pv, 'hasKey', false);
    const baseUrl = String(pick(pv, 'baseUrl', ''));
    const protocol = String(pick(pv, 'protocol', '')) === 'anthropic' ? 'Anthropic' : 'OpenAI';
    return h('article', { class: 'card prov-card' + (enabled ? '' : ' is-off') },
      provHead(
        null,
        providerBrand(id, baseUrl),
        String(pick(pv, 'name', id)),
        toneTag(enabled ? 'Enabled' : 'Disabled', enabled ? 'tone-ok' : 'tone-mute'),
        Toggle({ checked: enabled, onChange: (v) => toggleProvider(id, pv, v) })
      ),
      h('div', { class: 'prov-rows' },
        provField('Endpoint', baseUrl.replace(/^https?:\/\//, ''), { wide: true, mono: true }),
        provField('Protocol', protocol),
        provField('Key', hasKey ? String(pick(pv, 'apiKeyMasked', '')) : 'Not set', { mono: true, mute: !hasKey }),
        provField('Models', models.length ? modelList(models) : 'No models selected yet', { wide: true, mute: !models.length })
      ),
      h('div', { class: 'gw-inline' },
        Button({ label: 'Edit', variant: 'standard', onClick: () => editProvider(pv) }),
        Button({ label: 'Refresh models', variant: 'subtle', onClick: () => refreshProviderModels(id) }),
        Button({ label: 'Delete', variant: 'critical', onClick: () => deleteProvider(id, String(pick(pv, 'name', id))) })
      )
    );
  }

  function tierLabel(tier) {
    if (tier <= 1) return { title: 'Preferred', desc: 'Clear quota, usable right after signup; start with these.' };
    if (tier === 2) return { title: 'Available', desc: 'Has a free tier, but it depends on network, protocol, or covers only some models.' };
    return { title: 'Backup', desc: 'Tightly rate-limited or paid; keep it for comparison and emergencies.' };
  }

  function buildProvidersFace() {
    const providers = Array.isArray(pick(state, 'providers', [])) ? pick(state, 'providers', []) : [];
    const presets = Array.isArray(pick(state, 'providerPresets', [])) ? pick(state, 'providerPresets', []) : [];

    const group = Group({
      title: 'Connected providers',
      desc: 'With your own keys added, requests that exhaust the free lane fall back to these upstreams (turn the fallback switch on in Settings).'
    });

    /* 新增这一格和一行供应商卡同高同宽：它不是"另一类东西"，是同一排里的
       一个位置。左边那枚加号也是 32px 方块位，排在品牌标该在的地方。 */
    /* 新增这一格占整行，但内部几何和下面每一张供应商卡一样：加号坐在品牌方块的
       位置（32px），名字从同一个 X 起。这样"新增"看起来是这支列表的第一行，
       而不是另一种卡。 */
    const addCard = h('article', { class: 'card prov-card prov-add is-full' },
      h('div', { class: 'prov-head' },
        h('span', { class: 'card-brand prov-addbox', 'aria-hidden': 'true' }, icon('add')),
        h('div', { class: 'prov-ident' },
          h('span', { class: 'prov-name', text: 'Add provider' }),
          h('span', { class: 'prov-sub', text: presets.length ? 'Fill the endpoint from a preset below, or enter a compatible one by hand' : 'Enter a compatible endpoint manually' })
        ),
        h('div', { class: 'card-right is-control' },
          Button({ label: 'New', variant: 'accent', onClick: () => { draft.provider = emptyProvider(); draft.catalog = null; render(); } })
        )
      )
    );
    group.body.append(addCard);

    if (draft.provider) {
      group.body.append(h('div', { class: 'card gw-block' }, providerForm()));
    }

    if (!providers.length && !draft.provider) {
      group.body.append(h('div', { class: 'card gw-block' },
        h('div', { class: 'gw-hint', text: 'No provider connected yet. Pick one from the presets below to fill the form.' })));
    }

    for (const pv of providers) group.body.append(connectedCard(pv));

    if (!presets.length) return group.node;

    /* 预设按 tier 分组，组内按 rank 排：首选在最上面，"额度写明白"的那几家
       先被看到；备选沉底，但仍然在页面上，不是藏起来。 */
    const tiers = [1, 2, 3];
    const pages = [group.node];
    for (const t of tiers) {
      const rows = presets.filter((p) => asNumber(pick(p, 'tier', 1), 1) === t);
      if (!rows.length) continue;
      const meta = tierLabel(t);
      const g = Group({ title: meta.title + '（' + rows.length + ' channels)', desc: meta.desc });
      for (const p of rows) g.body.append(presetCard(p));
      pages.push(g.node);
    }
    return h('div', { class: 'page-body', style: 'gap:32px' }, pages);
  }

  /* ------------------------------------------------------------ 面：聚合 */

  /* 聚合面读的是 GET aggregate/state（不是 /admin/api/state）：这份表随临期
     变化，重算时机和主状态不一致，混进主状态会让 30 秒轮询替它做决定。 */

  /* 「还有多久作废」是这一页的全部价值，所以它写成人话而不是百分比：
     剩余比例要除以一个"总额度寿命"，那个分母上游不给，编一个就是在画假数据。 */
  function remainText(ms, never, channel) {
    if (never) return isNativeChannel(channel) ? 'Balance works · no exact expiry given' : 'No expiry (permanent quota)';
    const left = asNumber(ms, 0) - Date.now();
    if (!ms) return 'Expiry time unknown';
    if (left <= 0) return 'Expired';
    const days = Math.floor(left / 86400000);
    const hours = Math.floor((left % 86400000) / 3600000);
    const mins = Math.floor((left % 3600000) / 60000);
    if (days >= 1) return days + ' d' + (hours ? ' ' + hours + ' h' : '') + 'until expiry';
    if (hours >= 1) return hours + ' h' + (mins ? ' ' + mins + ' min' : '') + 'until expiry';
    return Math.max(1, mins) + ' min left before it expires';
  }

  /* 紧迫度只给药丸，不给进度条：条的填充比例必须有真实分母，而"额度总寿命"
     上游没有这个数。三档写死的是判定阈值，读的人能自己核对。 */
  function remainTone(ms, never) {
    if (never || !ms) return 'tone-mute';
    const left = asNumber(ms, 0) - Date.now();
    if (left <= 0) return 'tone-bad';
    /* 两档而不是一档：半天内作废和三天内作废不是同一件事，全涂成一种黄，
       读的人就得逐个去念那几个字，药丸也就白放了。 */
    if (left < 12 * 3600000) return 'tone-bad';
    if (left < 3 * 86400000) return 'tone-warn';
    return 'tone-mute';
  }

  /* 没有登记品牌的渠道不留虚线空框：那一竖行 7 个空框看起来像"这一面没做完"。
     改用它自己的名字首字（中文取首字、英文取首字母），是"这家是谁"的缩写，
     而不是一个编造的品牌标。 */
  function chanMark(id, name) {
    const key = chanBrand(id);
    const known = !!(BRANDS[key] || brandOf(key));
    if (known) return BrandMark({ id: key });
    const ch = String(name || id || '?').trim().slice(0, 1).toUpperCase();
    return h('span', { class: 'card-brand is-mono', 'aria-hidden': 'true' },
      h('span', { class: 'brand-mono', text: ch }));
  }

  /* 渠道 id → 品牌标。渠道表里的 id 是账号渠道自己的叫法（buddy / zcode），
     品牌登记表按产品名登记（codebuddy），两套命名必须显式对上，否则十几行
     全是虚线空框——那会让人以为"这家没有标"，而不是"标还没配上"。 */
  const CHANNEL_BRAND = {
    buddy: 'codebuddy',
    workbuddy: 'workbuddy',
    zcode: 'zcode',
    qoder: 'qoder',
    qodercn: 'qoder',
    gemini: 'googlegemini',
    modelscope: 'modelscope',
    zhipu: 'zhipu',
    nvidia: 'nvidia',
    opencode: 'opencode',
    openrouter: 'openrouter',
    huggingface: 'huggingface',
    siliconflow: 'siliconflow',
    anthropic: 'anthropic',
    minimax: 'anthropic',
    minimaxintl: 'anthropic'
  };

  const chanBrand = (id) => CHANNEL_BRAND[String(id)] || String(id);

  /* 一个渠道的"临期"是同它所有在轮换里的候选里最早的那个时刻。
     不算它自己的某一份额度——渠道级没有单一的到期时刻，把某个模型的到期
     当成"这家的到期"会让整行在一个具体模型前说谎。 */
  function chanExpiry(agg, id) {
    const rows = [];
    const list = Array.isArray(pick(agg, 'virtual', [])) ? pick(agg, 'virtual', []) : [];
    for (const vm of list) {
      for (const c of (Array.isArray(pick(vm, 'candidates', [])) ? pick(vm, 'candidates', []) : [])) {
        if (String(pick(c, 'channel', '')) !== String(id)) continue;
        if (!pick(c, 'eligible', false)) continue;
        rows.push(c);
      }
    }
    if (!rows.length) return { ms: 0, never: false, any: false };
    let best = 0;
    let never = false;
    for (const c of rows) {
      if (pick(c, 'never', false)) { never = true; continue; }
      const ms = asNumber(pick(c, 'expiryMs', 0), 0);
      if (ms && (!best || ms < best)) best = ms;
    }
    return { ms: best, never: never && !best, any: true };
  }

  function chanOf(agg, id) {
    const list = Array.isArray(pick(agg, 'channels', [])) ? pick(agg, 'channels', []) : [];
    return list.find((c) => String(pick(c, 'id', '')) === String(id)) || {};
  }

  function chanTitle(agg, id, fallback) {
    const c = chanOf(agg, id);
    return String(pick(c, 'name', fallback || id));
  }

  function aggregateMembershipButton(c) {
    const cid = String(pick(c, 'id', ''));
    const on = !!pick(c, 'aggregateEnabled', true);
    const button = Button({
      label: on ? 'In rotation' : 'Not in rotation',
      variant: on ? 'standard' : 'subtle',
      onClick: async () => {
        if (button.disabled) return;
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        try {
          await saveAggSettings({ channelEnabled: { [cid]: !on } }, 'Channel rotation setting not saved');
        } finally {
          button.disabled = false;
          button.removeAttribute('aria-busy');
        }
      }
    });
    button.classList.add('agg-membership-button');
    button.classList.toggle('is-on', on);
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', String(pick(c, 'name', cid)) + '：' + (on ? 'In rotation. Click to leave.' : 'Not in rotation. Click to join.'));
    return button;
  }

  /* 一行渠道：名次是等宽数字，竖着扫是一条对得齐的轴（和供应商面同一套几何）。
     右侧那对箭头是真的会改轮换顺序：手工位次严格优先于临期，所以点一次就把
     这一家固定到前面/后面，而不是"建议"。 */
  function aggTurnRow(agg, ch, idx, total, order) {
    const cid = String(pick(ch, 'id', ''));
    const c = chanOf(agg, cid);
    const accounts = asNumber(pick(c, 'accounts', 0), 0);
    const unit = String(pick(c, 'creditUnit', ''));
    const note = String(pick(c, 'note', ''));
    /* 到期优先读**渠道级**那三个字段（后端直接给出的这次读结果），因为它们能区分
       「读失败」与「读到没有额度」；推不出来的老数据才回落到「从候选里取最早那条」。
       两种来源混用时以渠道级为准：候选的到期是同一份额度的另一种说法，二者若不一致，
       渠道级那句更接近本次探测的结论。 */
    const readFailed = !!pick(c, 'readFailed', false);
    const knownMs = asNumber(pick(c, 'expiryMs', 0), 0);
    const knownNever = !!pick(c, 'never', false);
    const exp = (knownMs || knownNever || readFailed)
      ? { any: knownMs > 0 || knownNever, ms: knownMs, never: knownNever, failed: readFailed }
      : chanExpiry(agg, cid);
    const participates = !!pick(c, 'aggregateEnabled', true);
    const usable = participates && accounts > 0 && exp.any;

    const move = (delta) => {
      const next = order.slice();
      const at = next.indexOf(String(pick(ch, 'id', '')));
      const to = clamp(at + delta, 0, next.length - 1);
      if (at < 0 || to === at || to < 0) return;
      next.splice(at, 1);
      next.splice(to, 0, String(pick(ch, 'id', '')));
      saveAggOrder(next);
    };

    return h('div', { class: 'agg-turn' + (usable ? '' : ' is-off') },
      h('span', { class: 'prov-rank', text: String(idx + 1).padStart(2, '0') }),
      chanMark(cid, chanTitle(agg, cid)),
      h('div', { class: 'agg-turn-main' },
        h('div', { class: 'agg-turn-name' },
          h('span', { text: chanTitle(agg, cid, cid) }),
          unit && unit !== 'None' ? toneTag(unit, 'tone-mute') : null,
          !pick(c, 'wired', true) ? toneTag('Not in rotation', 'tone-mute') : null),
        h('div', { class: 'agg-turn-sub', text:
          (accounts ? accounts + ' accounts' : 'No enabled accounts')
          + (note ? '  ·  ' + note : '') })),
      h('div', { class: 'agg-turn-right' },
        /* 三种状态各说一句，而不是合成一句「无在轮换的额度」：读失败是这次探测的问题
           （可能一点「重算临期」就好了），没额度是这一家当前真的没东西可烧。 */
        !participates ? toneTag('Not aggregated', 'tone-mute') : exp.failed
          ? toneTag('Couldn\'t read the quota this time', 'tone-warn')
          : exp.any
            ? toneTag(remainText(exp.ms, exp.never, cid), remainTone(exp.ms, exp.never))
            : toneTag('No quota in rotation', 'tone-mute'),
        h('div', { class: 'agg-turn-move' },
          Button({ icon: 'up', variant: 'subtle', square: true, disabled: idx === 0, onClick: () => move(-1) }),
          Button({ icon: 'down', variant: 'subtle', square: true, disabled: idx === total - 1, onClick: () => move(1) }))));
  }

  /* 一条候选 = 备用链上的一站。这一面要说清的不是"有几家"，而是**第几站**：
     请求先发给第 1 站，它不行（限流 / 额度空 / 连不上）才发给第 2 站。
     所以每一行带位次和一根连线，位次断了就说明这条链在这里结束。 */
  function aggCandidateRow(agg, vm, cand, index, total) {
    const chID = String(pick(cand, 'channel', ''));
    const realID = String(pick(cand, 'realId', ''));
    const realName = String(pick(cand, 'realName', realID));
    const via = { id: 'Match by model ID', name: 'Match by display name', patch: 'Match by confirmed alias' }[pick(cand, 'via', 'id')] || 'Match by model ID';
    const price = pick(cand, 'price', null);
    const baseRate = pick(cand, 'creditsRate', null);
    const knownPrice = price !== null && Number.isFinite(Number(price));
    const priceText = !knownPrice ? 'Multiplier not published'
      : (baseRate !== null && Number.isFinite(Number(baseRate)) && Number(baseRate) !== Number(price)
        ? 'Credits multiplier ×' + baseRate + ' → ×' + price + (Number(price) === 0 ? '(free)' : '')
        : (Number(price) === 0 ? 'Free · ×0' : 'Credits multiplier ×' + price));
    const never = !!pick(cand, 'never', false);
    const expiryMs = asNumber(pick(cand, 'expiryMs', 0), 0);
    const eligible = !!pick(cand, 'eligible', false);
    const wired = !!pick(cand, 'wired', true);
    const excluded = !!pick(cand, 'excluded', false);
    const channelEnabled = !!pick(cand, 'channelEnabled', true);
    const requiresKey = !!pick(cand, 'requiresKey', false);
    /* 读失败与「没有额度」是两件事：前者点一次「重算临期」可能就好了，后者不会。
       合成一句话会让用户对一次网络抖动做出「这家不能用了」的判断。 */
    const readFailed = !!pick(cand, 'readFailed', false);
    const last = index === total - 1;

    /* 关掉一条候选只改这一条：写回去的是整张排除名单（去掉当前这行），
       而不是"这次改了什么"——后端只认全量，避免两处各持半张表。 */
    const setOn = (on) => {
      saveAggSettings((current) => {
        const off = aggregateExcluded(current).filter((k) => k !== (chID + '|' + realID));
        if (!on) off.push(chID + '|' + realID);
        return { excluded: off };
      }, on ? 'Back in the fallback chain' : 'Removed from the fallback chain');
    };

    /* 停用的那一站仍然占着位次（而不是被删掉）：链断在哪要看得出来，
       删一行之后"这家本来能接"就无从判断了。 */
    const row = h('div', { class: 'agg-step-line' },
      h('span', { class: 'agg-step-no', text: String(index + 1).padStart(2, '0') }),
      h('span', { class: 'agg-step-rail', 'aria-hidden': 'true' }),
      h('div', { class: 'agg-step-body' },
        h('div', { class: 'agg-step-main' },
          chanMark(chID, chanTitle(agg, chID, chID)),
          h('div', { class: 'agg-step-id' },
            h('div', { class: 'agg-step-name' },
              h('span', { text: chanTitle(agg, chID, chID) }),
              /* 这一行的胶囊要说清**为什么**这一站现在不能用：三种原因要用户做的事
                 完全不同（打开开关 / 等额度探测 / 登录）。一律写"不在链上"，读的人
                 会去翻开关，而问题在账号。 */
              excluded ? toneTag('Disabled', 'tone-mute')
                : !channelEnabled ? toneTag('Channel not in aggregation', 'tone-mute')
                  : !wired ? toneTag('Not in rotation', 'tone-mute')
                  : requiresKey ? toneTag('Needs a channel API key', 'tone-warn')
                  : readFailed ? toneTag('Couldn\'t read quota', 'tone-warn')
                    : !eligible ? toneTag('No usable account', 'tone-warn')
                      : null),
            h('div', { class: 'agg-step-real mono', text: realID, title: realName + ' · ' + via }),
            h('div', { class: 'agg-step-real', text: via + (realName !== realID ? ' · ' + realName : '') }))),
        h('div', { class: 'agg-step-side' },
          h('span', { class: 'agg-step-price mono', text: priceText, title: knownPrice ? 'The channel\'s published multiplier; promos count for their window. Each channel defines its own credit unit.' : 'The channel publishes no credits multiplier; token pricing isn\'t converted into one.' }),
          readFailed
            ? toneTag('Couldn\'t read the quota this time', 'tone-warn')
            : toneTag(remainText(expiryMs, never, chID), remainTone(expiryMs, never)),
          Toggle({ checked: !excluded, onChange: (v) => setOn(v), labelOn: 'Use', labelOff: 'Off', showLabel: false }))));

    const box = h('div', { class: 'agg-step' + (excluded || !eligible ? ' is-off' : '') + (last ? ' is-last' : '') }, row);
    /* 站与站之间那根连线只在中间出现一次，并写明它代表什么：这条链的全部
       含义就是"上一站不行才走下一站"，不写出来读的人只会当成装饰。 */
    /* 这句话只在第一处断点写一次：每一段都重复一遍，读起来像同样的脚注被
       贴了三张，反而看不清"哪一段是链"。后面几段只留连线，规则已经说过了。 */
    if (!last) {
      box.append(h('div', { class: 'agg-step-elbow' },
        h('span', { class: 'agg-step-elbow-line', 'aria-hidden': 'true' }),
        index === 0 ? h('span', { class: 'agg-step-elbow-text', text: 'If that fails, move to the next station until one takes it' }) : null));
    }
    return box;
  }

  /* 一个规范名一张卡：卡头是"这个名字在几处有、先烧谁"，展开才看逐条候选。
     默认收起是有意为之——十几个虚拟模型全展开会把这一面撑成几十屏，而它平时
     只需要回答"这批模型够不够冗余"。 */
  function aggregateModelCard(agg, vm, order) {
    const key = String(pick(vm, 'key', ''));
    const name = String(pick(vm, 'name', key));
    const cands = Array.isArray(pick(vm, 'candidates', [])) ? pick(vm, 'candidates', []) : [];
    const live = cands.filter((c) => !!pick(c, 'eligible', false));
    const first = live.length ? String(pick(live[0], 'channel', '')) : '';
    const opened = !!draft.aggOpen[key];
    const allOff = cands.length > 0 && cands.every((c) => !!pick(c, 'excluded', false));
    const bulk = Button({
      label: allOff ? 'Enable all' : 'Disable all',
      variant: 'subtle',
      disabled: !cands.length,
      onClick: async () => {
        if (bulk.disabled) return;
        bulk.disabled = true;
        bulk.setAttribute('aria-busy', 'true');
        try {
          await saveAggSettings((current) => {
            const latest = pick(current, 'virtual', []).find((m) => String(pick(m, 'key', '')) === key);
            const candidates = latest ? pick(latest, 'candidates', []) : cands;
            const keys = new Set(candidates.map((c) => String(pick(c, 'channel', '')) + '|' + String(pick(c, 'realId', ''))));
            const excluded = new Set(aggregateExcluded(current));
            keys.forEach((candidate) => { if (allOff) excluded.delete(candidate); else excluded.add(candidate); });
            return { excluded: Array.from(excluded) };
          }, allOff ? 'Couldn\'t enable every channel for the model' : 'Couldn\'t disable every channel for the model');
        } finally {
          bulk.disabled = !cands.length;
          bulk.removeAttribute('aria-busy');
        }
      }
    });
    bulk.classList.add('agg-model-bulk');
    bulk.title = (allOff ? 'Enable' : 'Disable') + 'Every channel candidate for this model; the channel master switch isn\'t changed';
    bulk.setAttribute('aria-label', name + '：' + (allOff ? 'Enable all' : 'Disable all'));

    /* 卡头直接把"这一个模型能走哪几家、按什么顺序"画成一条小链：
       名字 → 第 1 站 → → 第 2 站 …。收起状态也能读到"它有几条退路"，
       这正是聚合要做的事；展开只是看每一站的真实 id 和额度。 */
    const hops = h('div', { class: 'agg-hops' });
    live.forEach((c, i) => {
      if (i) hops.append(h('span', { class: 'agg-hop-arrow', 'aria-hidden': 'true' }, icon('chevronRight')));
      const cid = String(pick(c, 'channel', ''));
      hops.append(h('span', { class: 'agg-hop' + (i === 0 ? ' is-first' : '') },
        h('span', { class: 'agg-hop-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'agg-hop-text', text: chanTitle(agg, cid, cid) })));
    });
    if (!live.length) {
      /* 链路画不出来时要说清**卡在哪一步**，而不是笼统一句"没有一站能接"：
         没账号、这次读不到额度、被用户停用，是三种要用户做不同事情的处境。 */
      const why = !cands.length ? 'This channel hasn\'t reported models yet'
        : cands.some((c) => !!pick(c, 'readFailed', false)) ? 'Couldn\'t read the quota this time'
          : cands.every((c) => !!pick(c, 'excluded', false)) ? 'Candidates are disabled'
            : cands.every((c) => !pick(c, 'channelEnabled', true)) ? 'Channel not in aggregation'
              : cands.some((c) => !!pick(c, 'requiresKey', false)) ? 'A channel API key must be configured'
            : 'The account is signed out or has no quota';
      hops.append(h('span', { class: 'agg-hop is-none', text: why }));
    }

    /* 卡头是这一张卡的唯一入口，所以它必须是个真的按钮：role / tabindex /
       回车与空格 / aria-expanded 一样都不能少。只挂 click 的 div 在键盘上
       按不动——「能点的东西要让人看得出能点」，也包括用键盘的人。 */
    const head = h('div', {
      class: 'agg-vm-head',
      role: 'button',
      tabindex: '0',
      'aria-expanded': opened ? 'true' : 'false'
    },
      h('div', { class: 'agg-vm-id' },
        h('span', { class: 'agg-vm-name', text: name }),
        h('span', { class: 'agg-vm-key mono', text: key })),
      hops,
      h('div', { class: 'agg-vm-meta' },
        /* 两枚胶囊各说一件事：左边"能接几站"（冗余度，聚合的全部价值），
           右边只在有候选被撤下时才出现——否则两个数字几乎总是同一个，
           并列摆着反而让人以为哪里对不上。 */
        /* 0 站时左侧那枚胶囊不写原因：原因已经在卡头的小链位置上写了一次，
           这里再写一句只是同一句话排两遍，而两处颜色不同还会让人以为各指一件事。 */
        live.length > 1 ? toneTag(live.length + ' stations can connect', 'tone-ok')
          : live.length === 1 ? toneTag('Single point: if it dies, it\'s gone', 'tone-warn')
            : toneTag(cands.length ? '0 stations can connect' : 'No candidates',
              cands.length ? 'tone-mute' : 'tone-mute'),
        cands.length > live.length
          ? toneTag((cands.length - live.length) + ' temporarily unavailable', 'tone-mute') : null),
      h('span', { class: 'agg-caret' + (opened ? ' is-open' : '') }, icon('chevronDown')));

    const flip = () => {
      draft.aggOpen[key] = !opened;
      render();
    };
    head.addEventListener('click', flip);
    head.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      flip();
    });

    const card = h('article', { class: 'card agg-vm' + (opened ? ' is-open' : '') },
      h('div', { class: 'agg-vm-header' }, head, bulk));
    if (!opened) return card;

    /* 顺序就是这张卡的答案：候选表已经按轮换顺序排过（临期升序 / 手工位次），
       所以第一行就是"现在会发往哪一家"。表头换成一句人话，因为它讲的不是
       "有几列"，而是"这一串是什么"。 */
    const chain = h('div', { class: 'agg-chain' },
      h('div', { class: 'agg-chain-head' },
        h('span', { class: 'agg-chain-title', text: 'Fallback chain' }),
        h('span', { class: 'agg-chain-sub', text: live.length
          ? 'Tried top to bottom · first ' + live.length + ' stations can serve'
          : cands.some((c) => !!pick(c, 'readFailed', false))
            ? 'Click "Recompute expiry" to read once more; you can also use these direct-only model names for now'
            : 'Connect an account on the Providers page, or sign in to a channel on the Agent page' })));
    cands.forEach((c, i) => chain.append(aggCandidateRow(agg, vm, c, i, cands.length)));
    card.append(chain);
    return card;
  }

  async function loadAggregate() {
    const res = await gw('aggregate/state');
    if (!res.ok) { draft.aggregateError = res.error; draft.aggregate = null; return false; }
    draft.aggregateError = '';
    draft.aggregate = res.data || {};
    return true;
  }

  function aggregateExcluded(agg) {
    const saved = pick(agg, 'excluded', null);
    if (Array.isArray(saved)) return saved.slice();
    const out = [];
    const list = Array.isArray(pick(agg, 'virtual', [])) ? pick(agg, 'virtual', []) : [];
    for (const vm of list) {
      for (const c of (Array.isArray(pick(vm, 'candidates', [])) ? pick(vm, 'candidates', []) : [])) {
        if (pick(c, 'excluded', false)) out.push(String(pick(c, 'channel', '')) + '|' + String(pick(c, 'realId', '')));
      }
    }
    return out;
  }

  /* 渠道级顺序单独占 AggregateManualRank 的一格（后端 ChannelOrderKey）。
     原来这版是从各虚拟模型的候选表反推的：30 家渠道里只有 2 家有候选，于是
     拖动第 3 家往后的箭头时算出的名单只有那 2 家——位次等于没写，重新读回来
     又被临期排序拉回原位，看到的就是"点了没反应"。 */
  const CHANNEL_ORDER_KEY = '[channels]';

  async function saveAggOrder(ids) {
    const okd = await saveAggSettings({ manualRank: aggregateManualRank(ids) }, 'Order not saved');
    if (okd) ok('Rotation order saved', 'Manually ordered channels always come before unordered ones.');
  }

  /* 读改写：只替换渠道级那一格，各虚拟模型自己的位次原样带回去。
     manualRank 是全量覆盖（后端如此，这样「关掉一条、另一条自己回来」不会
     发生），所以前端必须交出整张表，而不是只交自己动过的那一格。 */
  function aggregateManualRank(ids) {
    const agg = draft.aggregate || {};
    const cur = pick(agg, 'manualRank', {}) || {};
    const rank = {};
    for (const k of Object.keys(cur)) {
      if (k === CHANNEL_ORDER_KEY) continue;
      const v = cur[k];
      if (Array.isArray(v) && v.length) rank[k] = v.slice();
    }
    rank[CHANNEL_ORDER_KEY] = ids.slice();
    return rank;
  }

  let aggregateSaveQueue = Promise.resolve();
  function saveAggSettings(patch, title) {
    const save = async () => {
      // 逐次基于最新状态修改，连续停用多行时不互相覆盖。
      const payload = typeof patch === 'function' ? patch(draft.aggregate || {}) : patch;
      const res = await gw('aggregate/settings', payload);
      if (!res.ok) { bad(title || 'Aggregate settings not saved', res.error); return false; }
      draft.aggregate = pick(res.data || {}, 'state', draft.aggregate);
      render();
      return true;
    };
    const pending = aggregateSaveQueue.then(save, save);
    aggregateSaveQueue = pending.catch(() => {});
    return pending;
  }

  async function recheckAggregate() {
    const res = await gw('aggregate/recheck', {});
    if (!res.ok) { bad('Recomputing expiry failed', res.error); return; }
    ok('Expiry recomputed', 'recalculated ' + asNumber(pick(res.data || {}, 'recomputed', 0), 0) + ' candidates.');
    await loadAggregate();
    render();
  }

  async function refreshAggregateModels() {
    if (draft.aggRefreshing) return;
    draft.aggRefreshing = true;
    render();
    const res = await gw('aggregate/models/refresh', {});
    draft.aggRefreshing = false;
    if (!res.ok) { bad('Refreshing models failed', res.error); render(); return; }
    draft.aggregate = pick(res.data || {}, 'state', draft.aggregate);
    const failed = pick(pick(res.data || {}, 'report', {}), 'failed', []);
    ok('Model catalog refreshed', failed.length
      ? failed.join('、') + ' Reading failed for now; the previous catalog was kept.'
      : 'Includes models that need credits; keeps the current catalog when the upstream is unreachable.');
    render();
  }

  function buildAggregateFace() {
    const agg = draft.aggregate;
    if (!agg) {
      return h('div', { class: 'page-body', style: 'gap:32px' },
        Group({
          title: 'Aggregate routing',
          desc: 'Groups one real model\'s per-channel entries under a canonical name and picks the channel by soonest-expiring quota first.'
        }).node,
        Card({
          icon: 'route',
          width: 'full',
          title: draft.aggregateError ? 'Couldn\'t read aggregate state' : 'Reading aggregate state',
          desc: draft.aggregateError
            ? draft.aggregateError + '  ·  This page waits for the gateway to mount the aggregate/state route.'
            : 'This table follows expiry changes and is fetched separately from main state.',
          right: Button({ label: 'Retry', variant: 'standard', onClick: async () => { await loadAggregate(); render(); } })
        }));
    }

    const enabled = !!pick(agg, 'enabled', false);
    const totals = pick(agg, 'totals', {}) || {};
    const channels = Array.isArray(pick(agg, 'channels', [])) ? pick(agg, 'channels', []) : [];
    const modelStatusRank = (vm) => {
      const cands = pick(vm, 'candidates', []);
      if (cands.some((c) => !!pick(c, 'eligible', false))) return 0;
      if (cands.some((c) => !pick(c, 'excluded', false) && pick(c, 'channelEnabled', true))) return 1;
      return 2;
    };
    const virtuals = (Array.isArray(pick(agg, 'virtual', [])) ? pick(agg, 'virtual', []) : []).slice()
      .sort((a, b) => modelStatusRank(a) - modelStatusRank(b));
    const order = (Array.isArray(pick(agg, 'order', [])) ? pick(agg, 'order', []) : []).filter(Boolean);

    const pages = [];

    /* 开关单独一组：它决定的是"要不要这一层"，不是这一层的某条参数。 */
    const top = Group({
      title: 'Aggregate routing',
      desc: enabled
        ? 'On: clients see the aggregate model names; disabled candidates drop out and fully disabled models leave the list.'
        : 'Off: the gateway serves each channel\'s own model names with no cross-channel selection.'
    });
    top.body.append(Card({
      icon: 'route',
      width: 'full',
      title: 'Pick channels automatically by expiry order',
      desc: 'With quota on several, burn the soonest-expiring first; switch only if nothing comes back.',
      right: hrow(
        Toggle({ checked: enabled, onChange: (v) => saveAggSettings({ enabled: v }, 'Aggregate toggle not saved') }),
        Button({ label: draft.aggRefreshing ? 'Refreshing…' : 'Refresh models', disabled: draft.aggRefreshing, variant: 'subtle', onClick: refreshAggregateModels }),
        Button({ label: 'Recompute expiry', variant: 'subtle', onClick: recheckAggregate })
      )
    }));

    /* 关着的时候这几个数字是"打开之后会得到什么"，不是"现在有什 么"。
       不写这一句前缀，页面上会同时出现「未开启」和「5 家参与轮换」，
       读的人只当这两句在打架。 */
    const lead = enabled ? '' : 'When on: ';
    const counts = [
      lead + asNumber(pick(totals, 'participatingChannels', pick(totals, 'wiredChannels', 0)), 0) + ' channels aggregated',
      asNumber(pick(totals, 'virtualModels', 0), 0) + ' canonical names',
      asNumber(pick(totals, 'candidates', 0), 0) + ' candidates',
      asNumber(pick(totals, 'expiringSoon', 0), 0) + ' items expire within three days'
    ];
    const sumRow = h('div', { class: 'agg-sum' });
    counts.forEach((t, i) => {
      const urgent = i === counts.length - 1 && asNumber(pick(totals, 'expiringSoon', 0), 0) > 0;
      sumRow.append(h('span', { class: 'agg-sum-item' + (urgent ? ' is-warn' : ''), text: t }));
    });
    top.body.append(sumRow);
    pages.push(top.node);

    /* 规范名（备用链）排在烧掉顺序之前：这一面的第一件事是"一个模型有哪几条退路"，
       渠道级的先后是支撑它的第二层信息。卡头那条小链就是为了让人不展开也能读到。 */
    if (enabled && virtuals.length) {
      const vmGroup = Group({
        title: 'Fallback chain per model (' + virtuals.length + ' )',
        desc: 'Usable models first, enabled-but-unavailable next, fully disabled last. Open one to see its channels and credit multipliers; disabling syncs to connected clients.'
      });
      const search = h('input', { class: 'text-box model-search-input', type: 'search',
        placeholder: 'Search model name, ID or channel, e.g. WorkBuddy', value: draft.aggQuery,
        'aria-label': 'Search aggregate models' });
      const count = h('span', { class: 'model-search-count' });
      const pager = h('div', { class: 'agg-catalog-pager' });
      const results = h('div', { class: 'agg-catalog-results' });
      const paint = () => {
        const q = draft.aggQuery.trim().toLowerCase();
        const filtered = q ? virtuals.filter((vm) => {
          const cands = pick(vm, 'candidates', []);
          const haystack = [pick(vm, 'name', ''), pick(vm, 'key', '')];
          cands.forEach((c) => haystack.push(pick(c, 'realId', ''), pick(c, 'realName', ''),
            chanTitle(agg, pick(c, 'channel', ''), ''), pick(c, 'channel', '')));
          return haystack.join(' ').toLowerCase().includes(q);
        }) : virtuals;
        const size = 30;
        const pages = Math.max(1, Math.ceil(filtered.length / size));
        draft.aggPage = Math.max(0, Math.min(draft.aggPage, pages - 1));
        count.textContent = filtered.length + ' / ' + virtuals.length + ' models';
        pager.replaceChildren(
          Button({ label: 'Previous', variant: 'subtle', disabled: draft.aggPage === 0,
            onClick: () => { draft.aggPage--; paint(); search.scrollIntoView({ block: 'center' }); } }),
          h('span', { text: ' ' + (draft.aggPage + 1) + ' / ' + pages + ' ' }),
          Button({ label: 'Next', variant: 'subtle', disabled: draft.aggPage + 1 >= pages,
            onClick: () => { draft.aggPage++; paint(); search.scrollIntoView({ block: 'center' }); } }));
        results.replaceChildren();
        for (const vm of filtered.slice(draft.aggPage * size, (draft.aggPage + 1) * size)) {
          results.append(aggregateModelCard(agg, vm, order));
        }
        if (!filtered.length) results.append(h('p', { class: 'muted', text: 'No matching models.' }));
      };
      search.addEventListener('input', debounce(() => { draft.aggQuery = search.value; draft.aggPage = 0; paint(); }, 90));
      vmGroup.body.append(h('div', { class: 'model-search' },
        h('span', { class: 'model-search-field' },
          h('span', { class: 'model-search-icon' }, icon('search')), search), count), results, pager);
      paint();
      pages.push(vmGroup.node);
    } else if (enabled) {
      pages.push(Group({
        title: 'Fallback chain per model',
        desc: 'No channel has reported a model list yet: connect on the Providers page, or wait for the account pool to finish its catalog.'
      }).node);
    }

    /* 烧掉顺序：渠道级的先后。它解释"上面那些链为什么是这个顺序"。 */
    if (order.length) {
      const turn = Group({
        title: 'channel burn order (' + order.length + ' channels)',
        desc: 'Expiry ascending: the soonest to expire comes first. Manually ordered channels always sit above unordered ones; one click on an arrow takes effect and isn\'t silently overwritten by expiry.'
      });
      order.forEach((id, i) => turn.body.append(aggTurnRow(agg, { id }, i, order.length, order)));
      pages.push(turn.node);
    }

    /* 渠道与额度：这一组回答"哪些家根本没资格进轮换"，以及为什么。
       它排在最后——读的人是先想知道"这个模型有几条退路"，再想知道"这家里谁能排上"。 */
    if (channels.length) {
      const idle = channels.filter((c) => !pick(c, 'wired', false));
      const list = Group({
        title: 'Channels and quota (' + channels.length + ' channels)',
        desc: idle.length
          ? 'Use the "In rotation / Not in rotation" button to join or leave aggregation; accounts and direct use are unaffected.' + idle.length + ' channels aren\'t in rotation yet; the state is informational.'
          : 'Use "In rotation / Not in rotation" to join or leave aggregation; accounts, direct use and per-model disable records are all kept.'
      });
      for (const c of channels) {
        const wired = !!pick(c, 'wired', false);
        /* 渠道行和烧掉顺序行共用同一套几何（标 / 名 / 说明 / 右侧状态），
           只是没有名次和箭头：画成两种形状，读的人得学两遍才能横向比。 */
        list.body.append(h('div', { class: 'agg-turn is-chan' + (wired ? '' : ' is-off') },
          chanMark(pick(c, 'id', ''), String(pick(c, 'name', ''))),
          h('div', { class: 'agg-turn-main' },
            h('div', { class: 'agg-turn-name' },
              h('span', { text: String(pick(c, 'name', pick(c, 'id', ''))) }),
              String(pick(c, 'creditUnit', '')) && String(pick(c, 'creditUnit', '')) !== 'None'
                ? toneTag(String(pick(c, 'creditUnit', '')), 'tone-mute') : null),
            h('div', { class: 'agg-turn-sub', text: [String(pick(c, 'vendor', '')),
              asNumber(pick(c, 'accounts', 0), 0) + ' accounts',
              String(pick(c, 'note', ''))].filter(Boolean).join('  ·  ') })),
          h('div', { class: 'agg-turn-right' },
            wired && pick(c, 'routable', true)
              ? aggregateMembershipButton(c)
              : toneTag(wired ? 'Quota only' : 'Direct only', 'tone-mute'))));
      }
      pages.push(list.node);
    }

    return h('div', { class: 'page-body', style: 'gap:32px' }, pages);
  }

  async function pullProviderModels() {
    const p = draft.provider;
    if (!p) return;
    if (!p.baseUrl) { bad('Fill in the base URL first', 'Fetching the model list needs an endpoint address.'); return; }
    const res = await gw('providers/models', {
      id: p.id, baseUrl: p.baseUrl,
      apiKey: p.apiKey || undefined,
      protocol: p.protocol, save: false
    });
    if (!res.ok) { bad('Fetching models failed', res.error); return; }
    const d = res.data || {};
    draft.catalog = Array.isArray(pick(d, 'catalog', [])) ? pick(d, 'catalog', []) : [];
    const recommended = Array.isArray(pick(d, 'recommended', [])) ? pick(d, 'recommended', []) : [];
    if (!p.models.length || p.id === '') p.models = recommended.slice();
    ok('fetched ' + draft.catalog.length + ' models', recommended.length
      ? 'Selected by recommendation ' + recommended.length + ' , and you can still adjust them.' : 'Select the models to expose.');
    render();
  }

  async function saveProvider() {
    const p = draft.provider;
    if (!p) return;
    if (!p.name || !p.baseUrl) { bad('Both the name and the base URL are required', ''); return; }
    const body = {
      id: p.id, name: p.name, baseUrl: p.baseUrl, protocol: p.protocol,
      enabled: p.enabled, models: p.models
    };
    if (p.apiKey) body.apiKey = p.apiKey;
    if (draft.catalog) body.catalog = draft.catalog;
    const res = await gw('providers', body);
    if (!res.ok) { bad('Provider not saved', res.error); return; }
    draft.provider = null;
    draft.catalog = null;
    await load();
    render();
    ok('Provider saved', String(pick(res.data || {}, 'id', '')) || 'Written to the gateway');
  }

  async function toggleProvider(id, pv, enabled) {
    const res = await gw('providers', {
      id, name: String(pick(pv, 'name', '')), baseUrl: String(pick(pv, 'baseUrl', '')),
      protocol: String(pick(pv, 'protocol', 'openai')), enabled: !!enabled
    });
    if (!res.ok) { bad('Status not saved', res.error); await load(); render(); return; }
    await load();
    render();
  }

  async function refreshProviderModels(id) {
    const res = await gw('providers/models', { id });
    if (!res.ok) { bad('Refreshing models failed', res.error); return; }
    const d = res.data || {};
    ok('Models refreshed', 'Keep ' + asNumber(pick(d, 'models', []).length, 0) + ' selections still online');
    await load();
    render();
  }

  async function deleteProvider(id, name) {
    const yes = await confirmDialog('Delete provider', 'Will delete "' + name + '" and its model selections; the gateway stops serving it at once.');
    if (!yes) return;
    const res = await gw('providers/delete', { id });
    if (!res.ok) { bad('Delete failed', res.error); return; }
    await load();
    render();
    ok('Deleted', name);
  }

  /* ------------------------------------------------------------ 面：联网 */

  function subscriptionDraft() {
    if (!draft.subs) {
      const subs = pick(state, 'subscriptions', {}) || {};
      const items = Array.isArray(pick(subs, 'items', [])) ? pick(subs, 'items', []) : [];
      draft.subs = {
        enabled: !!pick(subs, 'enabled', false),
        items: items.map((it) => ({
          id: String(pick(it, 'id', '')),
          name: String(pick(it, 'name', '')),
          url: String(pick(it, 'url', '')),
          enabled: !!pick(it, 'enabled', true)
        }))
      };
      if (!draft.subs.items.length) draft.subs.items.push({ id: '', name: '', url: '', enabled: true });
    }
    return draft.subs;
  }

  function buildNetworkFace() {
    const settings = pick(state, 'settings', {}) || {};
    const egress = pick(state, 'egress', {}) || {};
    /* 出口探测是异步的：首帧渲染时 state.egress 往往还是空的，卡片就会写死成
       "还没探测到出口 IP"。这里让本轮刚测到的结果顶上来，界面不再比后端更旧。 */
    const probedIp = (draft.proxyTest && draft.proxyTest.ok && draft.proxyTest.egressIP) || '';
    const subs = pick(state, 'subscriptions', {}) || {};
    const singbox = pick(subs, 'singbox', {}) || {};
    const nodes = Array.isArray(pick(singbox, 'nodes', [])) ? pick(singbox, 'nodes', []) : [];

    const proxy = Group({ title: 'Egress and proxy', desc: 'This decides which IP the gateway\'s requests leave from, and so who owns the free quota.' });

    proxy.body.append(Card({
      icon: 'radar',
      title: 'Current egress',
      desc: (egress.ip
        ? egress.ip + (egress.country ? '（' + egress.country + '）' : '') + '  ·  Mode ' + String(pick(settings, 'proxyMode', 'env'))
        : (probedIp ? 'measured this round ' + probedIp + '  ·  Not written to gateway state yet' : 'No egress IP probed yet')),
      right: Button({ label: 'Probe again', variant: 'subtle', onClick: () => testProxy() })
    }));

    proxy.body.append(Card({
      icon: 'route',
      title: 'Proxy mode',
      desc: 'custom needs an address; rotate takes its egress from subscription rotation, so set the subscription up first.',
      right: Combo({
        options: PROXY_MODES,
        value: String(pick(settings, 'proxyMode', 'env')),
        onChange: (v) => setSetting('proxyMode', v, 'Proxy mode not saved')
      })
    }));

    proxy.body.append(Card({
      icon: 'link',
      title: 'Custom proxy address',
      desc: 'Only applies in Custom proxy mode, e.g. http://127.0.0.1:7890 or socks5://…',
      width: 'full',
      right: hrow(
        textField({
          value: String(pick(settings, 'proxyUrl', '')),
          placeholder: 'http://127.0.0.1:7890',
          width: 260,
          mono: true,
          onChange: (v) => setSetting('proxyUrl', v, 'Proxy address not saved')
        }),
        Button({ label: 'Test', variant: 'standard', onClick: () => testProxy() })
      )
    }));

    if (draft.proxyTest) {
      const t = draft.proxyTest;
      proxy.body.append(Card({
        icon: t.ok ? 'check' : 'warning',
        title: t.ok ? 'Proxy works' : 'Proxy unreachable',
        desc: (t.latencyMs != null ? 'Latency ' + t.latencyMs + 'ms  ·  ' : '')
          + (t.status ? 'HTTP ' + t.status + '  ·  ' : '')
          + (t.egressIP ? 'Egress ' + t.egressIP + (t.egressCountry ? '（' + t.egressCountry + '）' : '') : '')
          + (t.error ? t.error : '')
      }));
    }

    proxy.body.append(Card({
      icon: 'globe',
      title: 'Reveal region to upstream',
      desc: 'Send this machine\'s region upstream; some models open by region.',
      right: Toggle({
        checked: !!pick(settings, 'exposeRegion', false),
        onChange: (v) => setSetting('exposeRegion', v, 'Region setting not saved')
      })
    }));

    const subGroup = Group({ title: 'Subscription rotation', desc: 'The sing-box sidecar turns subscription nodes into rotatable local egresses, one IP per request.' });

    subGroup.body.append(h('div', { class: 'card gw-block' },
      (() => {
        const s = subscriptionDraft();
        const wrap = h('div', { class: 'gw-form' });
        wrap.append(h('div', { class: 'gw-inline', style: 'justify-content:space-between' },
          h('div', { class: 'gw-form-row' },
            h('div', { class: 'gw-label', text: 'Enable subscription rotation' }),
            h('div', { class: 'gw-hint', text: 'Turning this on fetches once and starts the sidecar immediately.' })),
          Toggle({
            checked: s.enabled,
            onChange: (v) => { s.enabled = v; saveSubs(); }
          })
        ));

        s.items.forEach((it, i) => {
          wrap.append(h('div', { class: 'gw-inline' },
            textField({ value: it.name, placeholder: 'Name (optional)', width: 120,
              onChange: (v) => { it.name = v; } }),
            textField({ value: it.url, placeholder: 'Subscription address (http / https / direct node)', width: 320, mono: true,
              onChange: (v) => { it.url = v; } }),
            Toggle({ checked: it.enabled, onChange: (v) => { it.enabled = v; } }),
            Button({ label: 'Remove', variant: 'subtle', onClick: () => {
              s.items.splice(i, 1);
              if (!s.items.length) s.items.push({ id: '', name: '', url: '', enabled: true });
              render();
            } })
          ));
        });

        wrap.append(h('div', { class: 'gw-inline' },
          Button({ label: 'Add another', variant: 'subtle', icon: 'add', onClick: () => {
            s.items.push({ id: '', name: '', url: '', enabled: true });
            render();
          } }),
          Button({ label: 'Save subscription', variant: 'accent', onClick: saveSubs }),
          Button({ label: 'Fetch again', variant: 'standard', icon: 'sync', onClick: refreshSubs })
        ));
        return wrap;
      })()
    ));

    subGroup.body.append(Card({
      icon: 'shuffle',
      title: 'sing-box sidecar',
      desc: (pick(singbox, 'running', false) ? 'Running' : 'Not running')
        + '  ·  ' + nodes.length + ' nodes, ' + asNumber(pick(singbox, 'alive', 0), 0) + ' alive'
        + (pick(singbox, 'version', '') ? '  ·  Version ' + String(pick(singbox, 'version', '')) : '')
        + (pick(singbox, 'lastErr', '') ? '  ·  Last error: ' + String(pick(singbox, 'lastErr', '')) : ''),
      expandable: nodes.length > 0,
      right: hrow(
        Button({ label: 'Custom path', variant: 'subtle', onClick: pickSingBoxPath }),
        Button({ label: 'Download automatically', variant: 'subtle', onClick: downloadSingBox })
      ),
      content: (() => {
        const box = h('div', { class: 'row-list' });
        for (const n of nodes) {
          const alive = !!pick(n, 'alive', false);
          box.append(h('div', { class: 'gw-inline', style: 'justify-content:space-between' },
            h('div', { class: 'gw-form-row' },
              h('div', { class: 'gw-label', text: String(pick(n, 'name', pick(n, 'id', '')) ) }),
              h('div', { class: 'gw-hint', text: String(pick(n, 'proto', ''))
                + (pick(n, 'country', '') ? '  ·  ' + String(pick(n, 'country', '')) : '')
                + (pick(n, 'ip', '') ? '  ·  ' + String(pick(n, 'ip', '')) : '')
                + (asNumber(pick(n, 'latencyMs', 0), 0) ? '  ·  ' + asNumber(pick(n, 'latencyMs', 0), 0) + 'ms' : '')
                + (pick(n, 'port', 0) ? '  ·  Local port ' + asNumber(pick(n, 'port', 0), 0) : '') })
            ),
            toneTag(alive ? 'alive' : 'Unavailable', alive ? 'tone-ok' : 'tone-bad')
          ));
        }
        return box;
      })()
    }));

    subGroup.body.append(Card({
      icon: 'terminal',
      title: 'sing-box path',
      desc: String(pick(singbox, 'path', '')) || '(not specified; automatic downloads go to the gateway data directory)'
    }));

    return h('div', { class: 'page-body', style: 'gap:32px' }, proxy.node, subGroup.node);
  }

  async function testProxy() {
    const settings = pick(state, 'settings', {}) || {};
    const res = await gw('proxy-test', {
      mode: String(pick(settings, 'proxyMode', '')),
      url: String(pick(settings, 'proxyUrl', ''))
    });
    const d = res.data || {};
    /* 代理测试用 200 + ok:false 表达"这条路走不通"，所以这里要按 data.ok 判断，
       不能只看信封。 */
    draft.proxyTest = {
      ok: !!pick(d, 'ok', res.ok),
      latencyMs: asNumber(pick(d, 'latencyMs', 0), 0),
      status: asNumber(pick(d, 'status', 0), 0),
      egressIP: String(pick(d, 'egressIP', '')),
      egressCountry: String(pick(d, 'egressCountry', '')),
      error: String(pick(d, 'error', res.ok ? '' : (res.error || '')))
    };
    if (!res.ok && !d.error) draft.proxyTest.error = res.error || '';
    render();
  }

  async function saveSubs() {
    const s = subscriptionDraft();
    const items = s.items
      .filter((it) => String(it.url || '').trim() !== '')
      .map((it) => ({ id: it.id, name: it.name, url: it.url.trim(), enabled: !!it.enabled }));
    const res = await gw('subs/save', { enabled: !!s.enabled, items });
    if (!res.ok) { bad('Subscription not saved', res.error); return; }
    draft.subs = null;
    await load();
    render();
    ok('Subscription saved', s.enabled ? 'Fetching and starting the sidecar; refresh shortly to see nodes.' : 'Rotation is off.');
    if (s.enabled) setTimeout(() => { load().then(render); }, 3000);
  }

  async function refreshSubs() {
    const res = await gw('subs/refresh', {});
    if (!res.ok) { bad('Fetching again failed', res.error); return; }
    ok('Fetching again', 'Fetch → parse → restart sidecar → probe; about ten-odd seconds.');
    setTimeout(() => { load().then(render); }, 4000);
  }

  async function pickSingBoxPath() {
    const picked = await host(M.pickOpen, { prompt: 'Choose sing-box.exe' });
    if (!picked.ok) { bad('Couldn\'t pick a file', picked.error || ''); return; }
    const d = picked.data || {};
    if (d.canceled) return;
    const res = await gw('subs/singbox', { path: String(d.path || '') });
    if (!res.ok) { bad('Path not saved', res.error); return; }
    await load();
    render();
    ok('sing-box specified', tail(d.path, 60));
  }

  async function downloadSingBox() {
    const yes = await confirmDialog('Download sing-box', 'Downloads this platform\'s build from the official releases page into the gateway data directory.');
    if (!yes) return;
    const res = await gw('subs/singbox', { download: true });
    if (!res.ok) { bad('Download failed', res.error); return; }
    ok('Download started', 'Once done, fetch the subscription again to start the sidecar.');
  }

  /* ------------------------------------------------------------ 面：Agent */

  async function loadQoder() {
    const res = await gw('qoder/status');
    if (!res.ok) { draft.qoder = { error: res.error }; return; }
    draft.qoder = res.data || {};
  }

  async function loadWorkBuddy() {
    const res = await gw('workbuddy/status');
    if (!res.ok) { draft.wb = { error: res.error }; return; }
    draft.wb = res.data || {};
  }

  function buildAgentsFace() {
    const agents = Array.isArray(pick(state, 'agents', [])) ? pick(state, 'agents', []) : [];
    const agentKeys = pick(state, 'agentKeys', {}) || {};
    const settings = pick(state, 'settings', {}) || {};

    const aggregateOn = !!pick(settings, 'aggregateEnabled', false);
    const group = Group({
      title: 'Agent injection',
      desc: 'Turning this on adds the gateway\'s provider to that agent\'s config file; it backs up first and restores when turned off.'
    });

    /* 注入进 Agent 的那张清单随聚合开关变：开着时只剩聚合规范名，关掉才逐家
       列出。这是用户此刻最需要知道的一句——否则他打开 Agent 的选择器，看到的
       与自己刚在「模型」面勾选的东西不是同一批，而页面上没有任何一处解释。 */
    group.body.append(Card({
      icon: 'route',
      width: 'full',
      title: aggregateOn ? 'Agents get the aggregate canonical names' : 'Agents get the per-provider models',
      desc: aggregateOn
        ? 'Aggregation on: agent pickers show only aggregate/auto and the aggregate canonical names,'
          + 'Real provider ids are no longer listed separately. Turning aggregation off lists them again.'
        : 'Aggregation off: one entry per model per provider, and agent pickers list them provider by provider.'
          + 'With aggregation on, only aggregate canonical names remain.',
      right: hrow(Button({
        label: 'Go to Aggregate',
        variant: 'subtle',
        icon: 'route',
        onClick: () => { if (ctx.navigate) ctx.navigate('gw:aggregate'); }
      }))
    }));

    if (!agents.length) {
      group.body.append(Card({ icon: 'info', title: 'No agent to inject into was detected', desc: '' }));
    }

    for (const a of agents) {
      const id = String(pick(a, 'id', ''));
      const name = String(pick(a, 'name', id));
      const installed = !!pick(a, 'installed', false);
      const enabled = !!pick(a, 'enabled', false);
      const detail = String(pick(a, 'detail', ''));
      const version = String(pick(a, 'version', ''));
      const warn = String(pick(a, 'warn', ''));
      const key = String(pick(agentKeys, id, ''));

      group.body.append(Card({
        /* Agent 卡片左边是它自己的标：ZCode 的方块、Claude 的星芒、DSH 的
           波浪……认不出来才退回通用小人。 */
        brand: id,
        icon: 'profile',
        title: name + (version ? '  ' + version : ''),
        desc: (detail || (installed ? 'Config file detected' : 'Not installed'))
          + (warn ? '  ·  ' + warn : ''),
        right: Toggle({
          checked: enabled,
          disabled: !installed,
          onChange: (v) => setAgent(id, v)
        }),
        expandable: installed,
        content: key ? (() => {
          const box = h('div', { class: 'row-list', style: 'gap:8px' });
          box.append(h('div', { class: 'gw-label', text: 'The key this agent uses on its own' }));
          box.append(h('div', { class: 'gw-inline' },
            h('span', { class: 'gw-hint mono', style: 'flex:1', text: tail(key, 24) }),
            Button({ label: 'Copy', variant: 'subtle', onClick: () => copyText(key, name + ' \'s key copied') })
          ));
          box.append(h('div', { class: 'gw-hint',
            text: 'Usage through this key is booked under the agent\'s name, so you can tell who spends the quota.' }));
          return box;
        })() : null
      }));
    }

    /* WorkBuddy：账号渠道 —— 登录态、额度、到期时间都在网关里，不在这里估算 */
    const wb = draft.wb;
    const wbOn = !!pick(settings, 'workBuddyEnabled', false);
    const wbGroup = Group({
      title: 'WorkBuddy account channel',
      desc: 'Sign-in and model injection are separate: after signing in, turn the switch below on before models reach aggregation and clients.'
    });

    wbGroup.body.append(Card({
      brand: 'workbuddy',
      icon: 'profile',
      title: 'Enable the WorkBuddy channel',
      desc: 'Turning this off removes these models from every picker; the accounts themselves stay.',
      right: Toggle({
        checked: wbOn,
        onChange: (v) => setSetting('workBuddyEnabled', v, 'WorkBuddy toggle not saved')
      })
    }));

    if (!wb) {
      wbGroup.body.append(Card({
        icon: 'sync',
        title: 'Reading account status',
        desc: 'The session isn\'t in state; click once to fetch it from the gateway.',
        right: Button({ label: 'Read', variant: 'subtle', onClick: () => { loadWorkBuddy().then(render); } })
      }));
    } else if (wb.error) {
      wbGroup.body.append(Card({ icon: 'warning', title: 'Read failed', desc: String(wb.error) }));
    } else {
      const logged = !!pick(wb, 'loggedIn', false);
      wbGroup.body.append(Card({
        brand: 'workbuddy',
        icon: logged ? 'check' : 'profile',
        title: logged ? 'Signed in · ' + (wbOn ? 'Model injection is on' : 'Model injection is off') + (pick(wb, 'nickname', '') ? '：' + String(pick(wb, 'nickname', '')) : '') : 'Not signed in',
        desc: logged
          ? 'expiry ' + stamp(pick(wb, 'expiresAtMs', 0))
            + (pick(wb, 'lastActivityDate', '') ? '  ·  Last active ' + String(pick(wb, 'lastActivityDate', '')) : '')
            + (pick(wb, 'credits', '') ? '  ·  Quota ' + String(pick(wb, 'credits', '')) : '')
            + (pick(wb, 'detail', '') ? '  ·  ' + String(pick(wb, 'detail', '')) : '')
          : 'Not signed in yet. Use the button on the right to open the authorization page in your default browser.',
        right: hrow(
          logged
            ? Button({ label: 'Sign out', variant: 'critical', onClick: wbLogout })
            : Button({ label: 'Sign in', variant: 'accent', onClick: wbLogin }),
          logged ? null : Button({ label: 'Refresh status', variant: 'subtle', onClick: () => { loadWorkBuddy().then(render); } })
        )
      }));

      if (logged) {
        wbGroup.body.append(Card({
          icon: 'sync',
          title: 'Advance sign-in / refresh',
          desc: 'Each click advances the sign-in one step; when signed in it refreshes the quota reading.',
          right: Button({ label: 'Advance one step', variant: 'subtle', onClick: wbPoll })
        }));
      }
    }

    /* Qoder：内置转发层。登录在「渠道」面完成，凭据进凭据表；这一面只报它接没接上。
       ⚠️ 这里曾经写着「登录状态跟随本机的 Qoder IDE」—— 那是内置登录之前的事实，
         留着会让用户以为必须装 IDE 才能用，而他现在可以在渠道面自己登录。 */
    const q = draft.qoder;
    const qGroup = Group({
      title: 'Qoder relay layer',
      desc: 'Signing in on the Channels page is what pulls models into the catalog; the IDE\'s cache is only a fallback before that.'
    });
    if (!q) {
      qGroup.body.append(Card({
        icon: 'sync',
        title: 'Read Qoder status',
        desc: 'Whether the relay runs, whether credentials work and how many models are wired all come from the gateway.',
        right: Button({ label: 'Read', variant: 'subtle', onClick: () => { loadQoder().then(render); } })
      }));
    } else if (q.error) {
      qGroup.body.append(Card({ icon: 'warning', title: 'Read failed', desc: String(q.error) }));
    } else {
      const models = Array.isArray(pick(q, 'models', [])) ? pick(q, 'models', []) : [];
      qGroup.body.append(Card({
        brand: 'qoder',
        icon: 'profile',
        title: (pick(q, 'running', false) ? 'Relay layer running' : 'Relay layer not running')
          + (pick(q, 'loggedIn', false) ? ', credentials work' : ', no usable credentials'),
        desc: String(pick(q, 'detail', ''))
          + (pick(q, 'providerWired', false) ? '  ·  In the gateway catalog' : '  ·  Not connected')
          + (models.length ? '  ·  ' + models.length + ' models' : ''),
        right: hrow(
          Button({ label: 'Probe again', variant: 'subtle', onClick: () => { loadQoder().then(render); } }),
          /* 入口直接指向渠道面那一行的「登录」：这一面不重复实现登录，
             只负责把人送到真正能动手的那一处。 */
          Button({ label: 'Sign in', variant: 'subtle', onClick: () => {
            if (ctx.navigate) ctx.navigate('gw:channels');
          } })
        )
      }));
    }

    return h('div', { class: 'page-body', style: 'gap:32px' }, group.node, wbGroup.node, qGroup.node);
  }

  async function setAgent(id, enabled) {
    const res = await gw('agent/' + encodeURIComponent(id) + '/' + (enabled ? 'enable' : 'disable'), {});
    if (!res.ok) {
      bad((enabled ? 'On' : 'Close') + 'Failed', res.error);
      await load();
      render();
      return;
    }
    await load();
    render();
  }

  async function wbLogin() {
    const res = await gw('workbuddy/login/start', {});
    if (!res.ok) { bad('Sign-in didn\'t start', res.error); return; }
    ok('The authorization page is open in your default browser', 'After authorizing, click "Advance one step" to write the session back to the gateway.');
    await loadWorkBuddy();
    render();
  }

  async function wbPoll() {
    const res = await gw('workbuddy/login/poll');
    if (!res.ok) {
      bad('Advancing the sign-in failed', res.error);
      await loadWorkBuddy();
      render();
      return;
    }
    const st = String(pick(res.data || {}, 'state', ''));
    await loadWorkBuddy();
    render();
    if (st === 'ok') ok('Account signed in', 'These models are in the catalog; enabled agents get re-injected automatically.');
    else ok('Waiting for approval', 'Current state: ' + (st || 'pending') + '. After authorizing, leave the browser and click here once more.');
  }

  async function wbLogout() {
    const yes = await confirmDialog('Sign out of WorkBuddy', 'The accounts are removed from the gateway and these models leave the catalog at once.');
    if (!yes) return;
    const res = await gw('workbuddy/logout', {});
    if (!res.ok) { bad('Sign-out failed', res.error); return; }
    draft.wb = null;
    await load();
    await loadWorkBuddy();
    render();
    ok('Signed out of the account', '');
  }

  /* ------------------------------------------------------------ 面：日志 / 设置 */

  function buildLogFace() {
    return h('div', { class: 'page-body', style: 'gap:32px' }, buildLogViewer());
  }

  function buildSettingsFace() {
    const settings = pick(state, 'settings', {}) || {};
    const cats = pick(settings, 'logCategories', {}) || {};

    const settingsGroup = Group({ title: 'Models and requests', desc: 'These are the gateway\'s defaults for every request.' });
    settingsGroup.body.append(Card({
      icon: 'tokens',
      title: 'Default max_tokens',
      desc: 'Used when the caller sends no max_tokens.',
      right: NumberBox({
        value: asNumber(pick(settings, 'defaultMaxTokens', 32768), 32768),
        min: 256, max: 200000, step: 256,
        onChange: (v) => setSetting('defaultMaxTokens', Math.round(v), 'Default max_tokens not saved')
      })
    }));
    settingsGroup.body.append(Card({
      icon: 'levels',
      title: 'Default reasoning effort',
      desc: 'light / balanced / deep map to three token budgets.',
      right: Combo({
        options: EFFORT_OPTIONS,
        value: String(pick(settings, 'defaultEffort', 'balanced')),
        onChange: (v) => setSetting('defaultEffort', v, 'Default reasoning effort not saved')
      })
    }));
    settingsGroup.body.append(Card({
      icon: 'radar',
      title: 'Auto-probe interval',
      desc: 'Re-test the free lane every this many minutes; too small a value hammers the upstream.',
      right: NumberBox({
        value: asNumber(pick(settings, 'probeIntervalMinutes', 15), 15),
        min: 1, max: 1440, step: 1, unit: 'min',
        onChange: (v) => setSetting('probeIntervalMinutes', Math.round(v), 'Probe interval not saved')
      })
    }));

    const routeGroup = Group({ title: 'Failover and routing', desc: 'When a model refuses, the gateway picks the next one by these rules.' });
    routeGroup.body.append(Card({
      icon: 'shuffle',
      title: 'Failover',
      desc: 'When the upstream refuses, the next model is tried; the client only ever sees one success.',
      right: Toggle({
        checked: !!pick(settings, 'failoverEnabled', false),
        onChange: (v) => setSetting('failoverEnabled', v, 'Failover setting not saved')
      })
    }));
    routeGroup.body.append(Card({
      icon: 'repeat',
      title: 'Max failovers',
      desc: 'How many models to try per request, 1 to 5.',
      right: NumberBox({
        value: asNumber(pick(settings, 'failoverMax', 1), 1),
        min: 1, max: 5, step: 1,
        onChange: (v) => setSetting('failoverMax', Math.round(v), 'Failover count not saved')
      })
    }));
    routeGroup.body.append(Card({
      icon: 'route',
      title: 'Smart routing',
      desc: 'Filter candidates by capability and latency; turn it off to return to raw catalog order.',
      right: Toggle({
        checked: !!pick(settings, 'smartRouting', false),
        onChange: (v) => setSetting('smartRouting', v, 'Smart routing not saved')
      })
    }));
    routeGroup.body.append(Card({
      icon: 'list',
      title: 'Routing policy',
      desc: 'Catalog order keeps things stable; first-token priority picks the fastest usable candidate.',
      right: Combo({
        options: ROUTING_OPTIONS,
        value: String(pick(settings, 'routingStrategy', 'catalog')),
        onChange: (v) => setSetting('routingStrategy', v, 'Routing policy not saved')
      })
    }));
    routeGroup.body.append(Card({
      icon: 'key',
      title: 'Fall back to your own keys when the free lane runs out',
      desc: 'When off, an empty free lane is an error; your own keys are never spent.',
      right: Toggle({
        checked: !!pick(settings, 'laneFallbackToProviders', false),
        onChange: (v) => setSetting('laneFallbackToProviders', v, 'Fallback toggle not saved')
      })
    }));

    const sourceGroup = Group({ title: 'Catalog and sources', desc: 'An extra source for capability tags and capacity data.' });
    sourceGroup.body.append(Card({
      icon: 'sparkle',
      title: 'AI auto-tagging',
      desc: 'Let a model tag new arrivals\' capabilities so you don\'t tick them by hand.',
      right: Toggle({
        checked: !!pick(settings, 'autoTagEnabled', false),
        onChange: (v) => setSetting('autoTagEnabled', v, 'AI tagging toggle not saved')
      })
    }));
    sourceGroup.body.append(Card({
      icon: 'database',
      title: 'OpenRouter for extra capacity',
      desc: 'Fill in context window and similar numbers from the public catalog; turning it on fetches at once.',
      right: Toggle({
        checked: !!pick(settings, 'openRefEnabled', false),
        onChange: (v) => setSetting('openRefEnabled', v, 'OpenRef toggle not saved')
      })
    }));
    /* 这三条的值是 URL，不是开关。放进卡片的 right 槽（260px）时，左边说明列
       被挤到 200px，一条 300 字符的地址就折成每行十几个字母的竖条 —— 截图里
       那三坨竖排字就是它。所以它们走 .gw-field-card：标题和说明占一整行，
       输入框另起一行铺满整格，三条并排时左边缘对齐。 */
    sourceGroup.body.append(fieldCard({
      icon: 'download',
      title: 'Update source',
      desc: 'Address of the version manifest. Leave blank to use the built-in GitHub releases page.',
      value: String(pick(settings, 'updateFeed', '')),
      placeholder: 'Leave blank to use the built-in address',
      onChange: (v) => setSetting('updateFeed', v, 'Update source not saved')
    }));
    sourceGroup.body.append(fieldCard({
      icon: 'megaphone',
      title: 'Announcement source',
      desc: 'Address of the announcements JSON; the GitHub Contents API base64 envelope is supported.',
      value: String(pick(settings, 'announcementFeed', '')),
      placeholder: 'Leave blank to use the built-in address',
      onChange: (v) => setSetting('announcementFeed', v, 'Announcement source not saved')
    }));
    sourceGroup.body.append(fieldCard({
      icon: 'chart',
      title: 'Telemetry endpoint',
      desc: 'Where usage is sent. Leave blank to keep the books locally.',
      value: String(pick(settings, 'statsServerUrl', '')),
      placeholder: 'Leave blank to report nothing',
      onChange: (v) => setSetting('statsServerUrl', v, 'Telemetry endpoint not saved')
    }));

    /* 网关原版是托盘程序：关掉管理页它还在后台提供服务。这个窗口不是——它自己
       就是网关进程，关窗就是退出，所以「关闭到托盘」在这里是空开关，不给它位置。 */
    const shellGroup = Group({ title: 'Gateway behavior', desc: 'These are the gateway\'s own habits, nothing to do with models.' });
    shellGroup.body.append(Card({
      icon: 'bell',
      title: 'Desktop notifications',
      desc: 'Show a system notification when a model gets rate-limited or hits its quota.',
      right: Toggle({
        checked: !!pick(settings, 'notifications', false),
        onChange: (v) => setSetting('notifications', v, 'Notification toggle not saved')
      })
    }));

    const catGroup = Group({
      title: 'Log categories',
      desc: 'Disabled categories write nothing; upstream and content are off by default because they\'re heavy and may carry request bodies.'
    });
    for (const c of LOG_CATS) {
      catGroup.body.append(Card({
        icon: CAT_ICON[c.id] || 'file',
        title: c.label,
        desc: 'Category ' + c.id,
        right: Toggle({
          checked: !!pick(cats, c.id, false),
          onChange: (v) => {
            const next = {};
            for (const k of Object.keys(cats)) next[k] = !!cats[k];
            next[c.id] = v;
            setSetting('logCategories', next, 'Log categories not saved');
          }
        })
      }));
    }
    catGroup.body.append(Card({
      icon: 'levels',
      title: 'File log level',
      desc: 'Lines below this level stay in the in-memory ring buffer only.',
      right: Combo({
        options: LOG_LEVEL_OPTIONS,
        value: String(pick(settings, 'logLevel', 'debug')),
        onChange: (v) => setSetting('logLevel', v, 'Log level not saved')
      })
    }));
    catGroup.body.append(Card({
      icon: 'calendar',
      title: 'Log retention (days)',
      desc: 'Older daily files are deleted at startup, 1 to 365.',
      right: NumberBox({
        value: asNumber(pick(settings, 'logKeepDays', 7), 7),
        min: 1, max: 365, step: 1, unit: 'd',
        onChange: (v) => setSetting('logKeepDays', Math.round(v), 'Retention not saved')
      })
    }));

    return h('div', { class: 'page-body', style: 'gap:32px' },
      settingsGroup.node,
      routeGroup.node,
      sourceGroup.node,
      shellGroup.node,
      catGroup.node);
  }

  function buildLogViewer() {
    const q = draft.logQuery;
    const group = Group({
      title: 'Log viewer',
      desc: 'Reads the gateway\'s own logs: without day it returns the in-memory ring buffer, with day that day\'s file.'
    });

    const catRow = h('div', { class: 'gw-inline' });
    for (const c of LOG_CATS) {
      const on = q.cats.indexOf(c.id) >= 0;
      /* 标签上带一个类别图标：七类都是两个汉字的词，光看字形要一行行读；
         图标先给出"这是谁在说话"，再读词。 */
      const btn = h('button', {
        class: 'gw-tab' + (on ? ' is-selected' : ''), type: 'button'
      }, h('span', { class: 'gw-tab-icon' }, icon(CAT_ICON[c.id] || 'file')), c.label);
      btn.addEventListener('click', () => {
        if (q.cats.indexOf(c.id) >= 0) q.cats = q.cats.filter((x) => x !== c.id);
        else q.cats.push(c.id);
        render();
        loadLogs();
      });
      catRow.append(btn);
    }

    const filterRow = h('div', { class: 'gw-inline', style: 'padding:8px 0' },
      Combo({
        options: [{ label: 'All levels', value: '' }].concat(LOG_LEVEL_OPTIONS),
        value: q.level,
        onChange: (v) => { q.level = v; render(); loadLogs(); }
      }),
      textField({
        value: q.q, placeholder: 'Keyword (contains)', width: 200,
        onChange: (v) => { q.q = v; loadLogs(); }
      }),
      Button({ label: 'Refresh', variant: 'standard', icon: 'sync', onClick: loadLogs }),
      Button({ label: 'Export text', variant: 'subtle', onClick: exportLogs })
    );

    const dayRow = h('div', { class: 'gw-inline' });
    const days = Array.isArray(draft.logDays) ? draft.logDays : [];
    if (days.length) {
      dayRow.append(Combo({
        options: [{ label: 'Memory buffer (recent)', value: '' }].concat(days.map((d) => ({ label: d, value: d }))),
        value: q.day,
        onChange: (v) => { q.day = v; render(); loadLogs(); }
      }));
    }

    group.body.append(h('div', { class: 'card gw-block' },
      h('div', { class: 'gw-form' },
        h('div', { class: 'gw-label', text: 'Filter by category (multi-select)' }),
        catRow, filterRow, dayRow)));

    /* 日志正文 */
    const entries = draft.logs;
    if (!entries) {
      group.body.append(h('div', { class: 'gw-log' },
        h('div', { class: 'gw-log-empty', text: 'Not read yet. Click "Refresh" or change a filter to fetch.' })));
    } else {
      const list = h('div', { class: 'gw-log' });
      if (!entries.length) {
        list.append(h('div', { class: 'gw-log-empty', text: 'No matching rows.' }));
      }
      for (const e of entries) {
        const lv = String(pick(e, 'level', 'info')).toLowerCase();
        const cat = String(pick(e, 'cat', ''));
        list.append(h('div', { class: 'gw-log-row lv-' + lv },
          h('span', { class: 'log-at', text: clock(pick(e, 'at', '')) }),
          h('span', { class: 'log-cat', text: cat || '—' }),
          h('span', { class: 'log-msg', text: String(pick(e, 'msg', '')) })
        ));
      }
      group.body.append(list);
    }
    return group.node;
  }

  function logQueryString(extra) {
    const q = draft.logQuery;
    const parts = [];
    if (q.cats.length) parts.push('cat=' + encodeURIComponent(q.cats.join(',')));
    if (q.level) parts.push('level=' + encodeURIComponent(q.level));
    if (q.q) parts.push('q=' + encodeURIComponent(q.q));
    if (q.day) parts.push('day=' + encodeURIComponent(q.day));
    if (extra) parts.push(extra);
    return parts.length ? 'logs?' + parts.join('&') : 'logs';
  }

  /* 验收钩子:让外部脚本读到这一页的内部状态,不必靠像素猜。只在 ZEN_UI_DIAG
     开着的构建里装,正常运行时它就是一次函数定义,没有任何开销。 */
  window.__gwDebug = () => ({
    face,
    rows: document.querySelectorAll('.gw-log-row').length,
    toggles: document.querySelectorAll('.toggle').length,
    /* 聚合面：这三条数就是"有没有真的画出来"的判据。光看像素分不清
       "卡片少了一张"和"候选链画断了"，而这些能。 */
    aggSteps: document.querySelectorAll('.agg-step').length,
    aggHops: document.querySelectorAll('.agg-hop').length,
    aggExpanded: document.querySelectorAll('.card.agg-vm.is-open').length,
    aggError: draft.aggregateError || '',
    trace: (window.__gwTrace || []).slice(-4)
  });

  async function loadLogs() {
    const res = await gw(logQueryString());
    if (!res.ok) { bad('Reading logs failed', res.error); return; }
    const d = res.data || {};
    draft.logs = Array.isArray(pick(d, 'entries', [])) ? pick(d, 'entries', []) : [];
    draft.logDays = Array.isArray(pick(d, 'days', [])) ? pick(d, 'days', []) : [];
    render();
  }

  async function exportLogs() {
    const picked = await host(M.pickSave, { prompt: 'Export logs', name: 'lamp-guide-log.txt' });
    if (!picked.ok) { bad('Couldn\'t pick a save location', picked.error || ''); return; }
    const d = picked.data || {};
    if (d.canceled) return;
    const route = 'logs/download' + (logQueryString().indexOf('?') >= 0
      ? '?' + logQueryString().split('?')[1] : '');
    const res = await gw(route, undefined, { saveTo: String(d.path || '') });
    if (!res.ok) { bad('Exporting logs failed', res.error); return; }
    const out = res.data || {};
    ok('Logs exported', tail(out.path, 80) + '  ·  ' + asNumber(out.bytes, 0) + ' bytes');
  }

  /* ------------------------------------------------------------ 渲染 */

  function faceNode() {
    switch (face) {
      case 'models': return buildModelsFace();
      case 'aggregate': return buildAggregateFace();
      case 'channels': return buildChannelFace();
      case 'providers': return buildProvidersFace();
      case 'network': return buildNetworkFace();
      case 'agents': return buildAgentsFace();
      case 'logs': return buildLogFace();
      case 'settings': return buildSettingsFace();
      default:
        return h('div', { class: 'page-body', style: 'gap:32px' },
          buildServiceFace(),
          buildEndpointsGroup(),
          buildAnnounceGroup(),
          buildMigrationGroup());
    }
  }

  function render() {
    if (!state) {
      body.replaceChildren(InfoBar({
        severity: 'error',
        title: 'The gateway isn\'t running',
        message: downReason || 'Couldn\'t reach the gateway.'
      }));
      return;
    }
    try {
      body.replaceChildren(faceNode());
    } catch (err) {
      /* 一面在构建时抛错,不能把整个页面留在上一帧——那会让"界面没变"看起来
         像"数据没来"。这里把异常摊开,而不是让页面静止。 */
      body.replaceChildren(InfoBar({
        severity: 'error',
        title: 'This page couldn\'t be drawn',
        message: String((err && err.message) || err)
      }));
      throw err;
    }
    if (alertBar) body.prepend(alertBar);
    mark('first-card');
  }

  /* typing 判断焦点是否落在可输入的控件里。自动刷新只在"没人正在输入"
     的帧上发生。 */
  function typing() {
    const el = document.activeElement;
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!(el.isContentEditable);
  }

  /* 首帧常常比网关的状态早一拍：出口探测要一次网络往返，目录与额度也是后台
     落库的。这里在头几秒补几拍，让"还没探测到出口 IP"这种过渡态自己消失，
     而不是等到 30 秒的轮询或者用户手点刷新。 */
  let settleTimers = [];
  function settle() {
    for (const t of settleTimers) clearTimeout(t);
    const before = {
      ip: String(pick(pick(state, 'egress', {}) || {}, 'ip', '')),
      probing: String(pick(state, 'probingModel', ''))
    };
    settleTimers = [1200, 3500, 8000].map((ms) => setTimeout(() => {
      if (typing()) return;
      load().then((got) => {
        if (!got) return;
        /* 只在"上一帧确实是过渡态"时补画：数据没变就不动，省得把展开器、
           滚动位置这些用户手动造成的状态擦掉。 */
        const ip = String(pick(pick(state, 'egress', {}) || {}, 'ip', ''));
        const probing = String(pick(state, 'probingModel', ''));
        const moved = ip !== before.ip || probing !== before.probing;
        if (moved && face !== 'logs') render();
      });
    }, ms));
  }

  async function reload() {
    window.__gwTrace = window.__gwTrace || [];
    await load();
    render();
    settle();
    document.dispatchEvent(new CustomEvent('gw-traced'));
  }

  return {
    node: root,
    title: faceMeta.label,
    onMount() {
      hideBar();
      /* 日志面一进来就拉一次：这一面只有日志查看器，空着等于什么都没做。 */
      if (face === 'logs' && !draft.logs) loadLogs();
      /* 聚合面不等 30 秒轮询：临期是"马上要作废"的数字，晚半分钟就换了一种说法。 */
      if (face === 'aggregate') { loadAggregate().then(render); }
      /* 渠道面一进来就读：登录态是活的，缓存一分钟就会说错「这家还没登录」。 */
      if (face === 'channels') { loadChannels().then(render); }
      if (face === 'agents') { loadQoder(); loadWorkBuddy(); }
      reload();
      /* 探测与出口检测都是后台跑完才落库的：首帧往往拿到的是空值，页面不刷新
         就永远停在"还没探测到出口 IP"。服务面还挂着运行时长与侧车状态，同样
         是活的数字，所以这几面一起按 30 秒一轮跟状态走。 */
      if (autoRefresh) clearInterval(autoRefresh);
      autoRefresh = setInterval(() => {
        if (face === 'channels' && !typing()) { loadCheckins().then(render); return; }
        const busy = String(pick(state, 'probingModel', '')) !== '';
        const live = face === 'models' || face === 'logs'
          || face === 'network' || face === 'service';
        /* 有输入框正被操作时不重画：replaceChildren 会把焦点和还没提交的
           字符一起丢掉，用户会觉得自己打的字被吞了。 */
        if ((busy || live) && !typing()) load().then(render);
      }, face === 'channels' ? 5000 : 30000);
    },
    onUnmount() {
      hideBar();
      if (autoRefresh) { clearInterval(autoRefresh); autoRefresh = null; }
    }
  };
}


