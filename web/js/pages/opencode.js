import { PageHead, Group, Button, Toggle, Combo, Dialog, InfoBar, h } from '../components/index.js';
import { BrandMark } from '../brands.js';

const labels = { available: 'Request succeeded', unknown: 'Not confirmed yet', throttled: 'Rate limited', unavailable: 'Unavailable', 'region-blocked': 'Region blocked' };
const tones = { available: 'ok', throttled: 'warn', unavailable: 'bad', 'region-blocked': 'warn', unknown: 'mute' };
const pill = (text, tone = 'mute') => h('span', { class: 'pill tone-' + tone, text });
const row = (...kids) => h('div', { class: 'oc-actions' }, kids);

function clock(ms) {
  return ms ? new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : 'Not checked yet';
}
function waitText(until) {
  const sec = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return sec > 60 ? Math.ceil(sec / 60) + ' min until you can retry' : sec + ' s until you can retry';
}

export default function createOpenCode(ctx) {
  const root = h('div', { class: 'page oc-root' });
  const head = PageHead({ title: 'OpenCode', sub: 'Accounts and egress', actions: [] });
  const body = h('div', { class: 'page-body oc-page' });
  root.append(head, body);
  let data = null, error = '', notice = null, mounted = false, timer = null, loading = false;
  let busy = '';
  const selected = new Map();
  const connections = new Map();
  const dialogs = new Set();

  async function api(path, payload) {
    try {
      const r = await ctx.call('Gateway', { path: 'opencode/' + path, body: payload === undefined ? null : payload });
      if (!r || !r.ok) throw new Error(r?.error || 'The gateway isn\'t responding');
      return r.data || {};
    } catch (e) { throw new Error(e?.message || String(e)); }
  }
  function show(severity, title, message = '') {
    notice = { severity, title, message };
    render();
  }
  async function refresh() {
    if (loading) return;
    loading = true;
    try { data = await api('state'); error = ''; }
    catch (e) { error = e.message; }
    finally { loading = false; if (mounted) render(); }
  }
  async function action(key, path, payload, success) {
    if (busy) return;
    busy = key; render();
    try {
      const result = await api(path, payload);
      if (path === 'proxy-test') {
        connections.set(key, result);
        show('success', 'Connection test passed', `Egress ${result.ip}${result.country ? ' (' + result.country + ')' : ''} · ${result.latencyMs} ms`);
      } else if (path === 'probe') {
        const r = result.result || {};
        show(r.state === 'available' ? 'success' : 'warning', labels[r.state] || 'Check complete', r.state === 'available' ? 'A real model request went through this account and its proxy.' : r.detail || 'Not confirmed usable this time; check the model status.');
      } else { show('success', success || 'Saved'); }
      await refresh();
    } catch (e) { show('error', 'Action not completed', e.message); }
    finally { busy = ''; if (mounted) render(); }
  }
  function openDialog(options) {
    const dlg = Dialog(options);
    dialogs.add(dlg); dlg.open();
    return dlg;
  }
  function confirm(title, message, run, label) {
    const dlg = openDialog({ title, content: h('p', { class: 'gw-hint', text: message }), primaryLabel: label, secondaryLabel: 'Cancel', onPrimary: run });
    dlg.card.querySelector('button')?.focus();
  }
  function addAccount(anonymous = false) {
    const nickname = h('input', { class: 'text-box', placeholder: anonymous ? 'e.g. backup egress' : 'e.g. work account', maxlength: '80', 'aria-label': 'Account name' });
    const token = h('input', { class: 'text-box', type: 'password', autocomplete: 'off', placeholder: 'Paste the OpenCode API key', 'aria-label': 'OpenCode API Key' });
    const err = h('div', { class: 'oc-form-error', role: 'status' });
    const content = h('div', { class: 'oc-form' },
      h('label', {}, h('span', { text: 'Name (optional)' }), nickname),
      anonymous ? h('p', { class: 'gw-hint', text: 'Anonymous channels use free models only. Channels sharing an egress may share upstream limits.' })
        : h('label', {}, h('span', { text: 'API Key' }), token), err);
    let saving = false;
    const dlg = openDialog({ title: anonymous ? 'Add anonymous channel' : 'Add an OpenCode account', content, primaryLabel: 'Add', secondaryLabel: 'Cancel', onPrimary: () => {
      if (saving) return false;
      if (!anonymous && !token.value.trim()) { err.textContent = 'Enter an API key'; return false; }
      saving = true; err.textContent = 'Saving…';
      api('add', { token: anonymous ? '' : token.value.trim(), nickname: nickname.value.trim(), anonymous }).then(async () => {
        dlg.close(); token.value = ''; await refresh(); show('success', anonymous ? 'Anonymous channel added' : 'Account added');
      }).catch(e => { err.textContent = e.message; }).finally(() => { saving = false; });
      return false;
    } });
    (anonymous ? nickname : token).focus();
  }
  function proxyDialog(a) {
    let mode = a.proxyMode || 'inherit';
    const input = h('input', { class: 'text-box', type: 'password', autocomplete: 'off', placeholder: a.proxySaved ? 'Saved; leave blank to keep the current address, or enter one to replace it' : 'http://127.0.0.1:7897', 'aria-label': 'Proxy address' });
    const status = h('div', { class: 'gw-hint', role: 'status' });
    const custom = h('div', { class: 'oc-form' },
      h('label', {}, h('span', { text: 'Proxy address' }), input),
      row(...[
        ['7897', 'http://127.0.0.1:7897'], ['7890', 'http://127.0.0.1:7890'], ['1080', 'socks5://127.0.0.1:1080'], ['10808', 'socks5://127.0.0.1:10808']
      ].map(([label, value]) => Button({ label, onClick: () => { input.value = value; status.textContent = ''; } }))),
      h('div', { class: 'gw-hint', text: 'Supports HTTP(S), SOCKS5 and username/password. Credentials in the address are hidden.' }));
    const update = () => { custom.hidden = mode !== 'custom'; };
    const payload = () => {
      const out = { key: a.key, proxyMode: mode };
      if (mode === 'custom' && input.value.trim()) out.proxyUrl = input.value.trim();
      return out;
    };
    let working = false;
    const test = Button({ label: 'Test connection', onClick: async () => {
      if (working) return;
      working = true; test.disabled = true; status.textContent = 'Checking through the selected egress…';
      try {
        const r = await api('proxy-test', payload());
        status.textContent = `Egress ${r.ip}${r.country ? ' (' + r.country + ')' : ''} · ${r.latencyMs} ms`;
      } catch (e) { status.textContent = e.message; }
      finally { working = false; test.disabled = false; }
    } });
    const content = h('div', { class: 'oc-form' },
      h('div', { class: 'gw-hint', text: a.label + ' · Now: ' + a.proxyLabel }),
      Combo({ value: mode, options: [{ label: 'Follow the global proxy', value: 'inherit' }, { label: 'Direct', value: 'direct' }, { label: 'Own proxy', value: 'custom' }], onChange: v => { mode = v; status.textContent = ''; update(); } }),
      custom, row(test), status);
    const dlg = openDialog({ title: 'Set the account egress', content, primaryLabel: 'Save', secondaryLabel: 'Cancel', onPrimary: () => {
      if (working) return false;
      working = true; status.textContent = 'Saving…';
      api('settings', payload()).then(async () => {
        dlg.close(); input.value = ''; connections.delete(a.key); await refresh(); show('success', 'Account proxy saved');
      }).catch(e => { status.textContent = e.message; }).finally(() => { working = false; });
      return false;
    } });
    update();
  }
  function accountCard(a) {
    const states = a.states || {};
    const active = Object.values(states).filter(s => s.until > Date.now()).length;
    const count = Object.keys(states).length;
    const card = h('article', { class: 'oc-account' });
    const brand = BrandMark({ id: 'opencode' });
    const identity = h('div', { class: 'oc-identity' },
      h('div', { class: 'oc-name', text: a.label }),
      h('div', { class: 'oc-account-id', text: 'Account ID: ' + (a.id || a.key) }));
    card.append(h('div', { class: 'oc-account-head' }, brand, identity,
      row(pill(a.anonymous ? 'Anonymous' : 'API Key'), pill(a.enabled ? 'Enabled' : 'Disabled', a.enabled ? 'ok' : 'mute'),
        Toggle({ checked: a.enabled, labelOn: a.label + ': enabled', labelOff: a.label + ': disabled', onChange: value => action(a.key, 'settings', { key: a.key, enabled: value }, value ? 'Account enabled' : 'Account disabled') }))));
    const connection = connections.get(a.key);
    const config = h('div', { class: 'oc-proxy-row' },
      h('div', { class: 'oc-proxy-copy' }, h('strong', { text: 'Egress proxy' }),
        h('div', { class: 'oc-proxy-label', text: a.proxyLabel }),
        connection ? h('div', { class: 'gw-hint', text: `${connection.ip} · ${connection.country || 'unknown region'} · ${connection.latencyMs} ms` }) : null),
      row(Button({ label: 'Set proxy', onClick: () => proxyDialog(a) }), Button({ label: busy === a.key ? 'Working…' : 'Test connection', disabled: !!busy, onClick: () => action(a.key, 'proxy-test', { key: a.key }) })));
    card.append(config);
    const list = h('div', { class: 'oc-state-list' });
    list.append(h('div', { class: 'oc-state-summary', text: active ? `${active} models are cooling down; the rest are judged on their own` : count ? 'These are the results of the latest real request' : 'No requests recorded on this channel yet; pick a model and re-test' }));
    for (const [model, s] of Object.entries(states).sort((a, b) => b[1].at - a[1].at)) {
      const expired = s.until && s.until <= Date.now();
      list.append(h('div', { class: 'oc-model-state' },
        h('span', { class: 'oc-model-id', text: model }),
        pill(expired ? 'Cooldown over, needs verifying' : labels[s.state] || s.state, expired ? 'mute' : tones[s.state] || 'mute'),
        h('span', { class: 'oc-model-time', text: s.until > Date.now() ? waitText(s.until) : 'checked at ' + clock(s.at) })));
    }
    card.append(list);
    const models = data.models || [];
    const chosen = selected.get(a.key);
    const model = models.some(m => m.id === chosen) ? chosen : models[0]?.id || '';
    selected.set(a.key, model);
    const select = Combo({ value: model, options: models.map(m => ({ label: m.id, value: m.id })), onChange: v => selected.set(a.key, v) });
    select.querySelector('button')?.setAttribute('aria-label', a.label + ': re-test models');
    card.append(h('div', { class: 'oc-account-foot' },
      h('div', { class: 'oc-probe-controls' }, select, Button({ label: 'Re-test models', disabled: !!busy || !model, onClick: () => action(a.key, 'probe', { key: a.key, model: selected.get(a.key) }) })),
      row(Button({ label: 'Clear local rate limit', disabled: !!busy || !count, onClick: () => confirm('Clear local rate limit', 'Clears this channel\'s local checks and cooldown records only; server-side quota is unchanged.', () => action(a.key, 'reset', { key: a.key }, 'Local rate-limit records cleared'), 'Clear history') }),
        a.builtin ? null : Button({ label: 'Remove account', disabled: !!busy, onClick: () => confirm('Remove account', 'Remove "' + a.label + '" along with its locally saved credentials and proxy settings.', () => action(a.key, 'delete', { key: a.key }, 'Account removed'), 'Remove account') })),
      h('div', { class: 'gw-hint oc-probe-hint', text: 'A re-test sends a real request through this account and proxy and may spend usage; disabled accounts can still be checked by hand.' })));
    return card;
  }
  function render() {
    if (!mounted) return;
    const toolbar = row(Button({ label: 'Refresh status', disabled: loading, onClick: refresh }), Button({ label: 'Add anonymous channel', onClick: () => addAccount(true) }), Button({ label: 'Add account', variant: 'accent', onClick: () => addAccount() }));
    head.__actions.replaceChildren(toolbar);
    const nodes = [];
    if (notice) nodes.push(InfoBar({ ...notice, onClose: () => { notice = null; render(); } }));
    if (error) nodes.push(InfoBar({ severity: 'error', title: 'Reading OpenCode status failed', message: error }));
    if (!data) { if (!error) nodes.push(h('div', { class: 'gw-hint', role: 'status', text: 'Reading account and egress settings…' })); body.replaceChildren(...nodes); return; }
    const accounts = data.accounts || [];
    const enabled = accounts.filter(a => a.enabled).length;
    const cooling = accounts.reduce((sum, a) => sum + Object.values(a.states || {}).filter(s => s.until > Date.now()).length, 0);
    nodes.push(h('div', { class: 'oc-overview' }, ...[
      ['channel', accounts.length, 'Accounts and anonymous entry'], ['Enabled', enabled, 'Included in request selection'], ['Model cooldown', cooling, 'Recorded per account and per model']
    ].map(([label, value, detail]) => h('div', { class: 'oc-stat' }, h('span', { text: label }), h('strong', { text: String(value) }), h('small', { text: detail })))));
    nodes.push(h('div', { class: 'oc-explanation' },
      h('strong', { text: 'Channel status only; remaining quota unknown' }),
      h('p', { text: 'Refreshing status only updates local records. Clearing the rate limit doesn\'t reset server-side quota, and changing the fingerprint doesn\'t add quota. Channels sharing an egress may share upstream limits.' })));
    const group = Group({ title: 'Accounts and anonymous channels', desc: 'Prefers enabled accounts whose model isn\'t cooling down; the default anonymous channel backs them up. Own proxies only affect their channel.' });
    group.body.classList.add('oc-account-list');
    for (const a of accounts) group.body.append(accountCard(a));
    nodes.push(group.node);
    body.replaceChildren(...nodes);
  }
  return { node: root, title: 'OpenCode', onMount() {
    mounted = true; render(); refresh();
    timer = setInterval(() => {
      if (!busy && !document.querySelector('.dialog-scrim') && !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) refresh();
    }, 15000);
  }, onUnmount() {
    mounted = false; clearInterval(timer);
    for (const dlg of dialogs) dlg.close(); dialogs.clear();
  } };
}
