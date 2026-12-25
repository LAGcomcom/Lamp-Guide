import { Card, Group, Toggle, InfoBar, Button, h, icon } from '../components/index.js';

const LABELS = { claimed: 'Claimed', already: 'Claimed today', failed: 'Claim failed', pending: 'Processing',
  inactive: 'Campaign not open', login_required: 'Sign in again', manual: 'Verify manually' };

export default function checkinPanel(data, error, save, run, refresh) {
  const group = Group({ title: 'Check-in center',
    desc: 'Claims per account on Beijing time and catches up on the day\'s tasks at startup. Nothing runs while the app is closed; rotation and check-in are separate.' });
  if (!data || error) {
    group.body.append(Card({ icon: 'restart', title: 'Check-in status unavailable right now', desc: error || 'Reading settings',
      right: Button({ label: 'Refresh', onClick: refresh }) }));
    return group.node;
  }
  const settings = data.settings || {};
  if (data.error) group.body.append(InfoBar({ severity: 'error', title: 'Check-in stopped', message: data.error }));
  group.body.append(Card({ icon: 'restart', width: 'full', title: 'Claim the daily reward automatically',
    desc: 'Daily ' + (settings.times || []).join('、') + '(UTC+8); retries on failure, at most 4 times per window.',
    right: Toggle({ checked: !!settings.enabled, onChange: (v) => save({ enabled: v }) }) }));
  const times = h('input', { class: 'text-box', value: (settings.times || []).join(','),
    'aria-label': 'Daily check-in times, comma separated', placeholder: '09:00,21:00' });
  const submitTimes = () => save({ times: times.value.split(/[,，]/).map((v) => v.trim()).filter(Boolean) });
  const field = h('div', { class: 'card gw-field-card is-full' },
    h('div', { class: 'card-main has-desc' },
      h('div', { class: 'card-title', text: 'Daily run time' }),
      h('div', { class: 'card-desc', text: 'Enter 1 to 4 times, comma separated.' })),
    h('div', { class: 'gw-field-line' }, times, Button({ label: 'Saved time', onClick: submitTimes })));
  group.body.append(field);
  group.body.append(Card({ icon: 'play', width: 'full', title: data.running ? 'Checking in account by account' : 'Manual check-in',
    desc: 'Only enabled channels; accounts already confirmed today are skipped. Manual check-in still works with auto-claim off.',
    right: Button({ label: data.running ? 'Checking in…' : 'Check in all', variant: 'accent', disabled: !!data.running || !!data.error, onClick: run }) }));
  const tag = (text, tone = 'mute') => h('span', { class: 'pill tone-' + tone, text });
  const stamp = (ms) => ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '';
  const groups = new Map();
  for (const account of (data.accounts || [])) {
    if (!groups.has(account.channel)) groups.set(account.channel, []);
    groups.get(account.channel).push(account);
  }
  if (!groups.size) group.body.append(Card({ icon: 'key', title: 'No signed-in accounts yet', desc: 'After signing in to a channel, its check-in capability and per-account results show here.' }));
  for (const [channel, accounts] of groups) {
    const first = accounts[0];
    const automatic = first.mode === 'automatic';
    const card = h('div', { class: 'chan-card' });
    card.append(h('div', { class: 'chan-head' },
      h('span', { class: 'card-brand', 'aria-hidden': 'true' }, icon('timer')),
      h('div', { class: 'chan-head-main' },
        h('div', { class: 'agg-turn-name' }, h('span', { text: first.label.split(' · ')[0] }),
          tag(automatic ? (first.enabled ? 'Included in check-in' : 'Check-in disabled') : first.mode === 'manual' ? 'Needs manual action' : 'Auto check-in not supported', automatic && first.enabled ? 'ok' : 'mute')),
        h('div', { class: 'agg-turn-sub', text: first.reason })),
      automatic ? h('div', { class: 'chan-head-right' }, Toggle({ checked: !!first.enabled,
        onChange: (v) => save({ disabled: { ...(settings.disabled || {}), [channel]: !v } }) })) : null));
    const rows = h('div', { class: 'chan-accs' });
    for (const account of accounts) {
      const result = account.result || {};
      const current = result.day === data.today;
      const complete = result.coveredDay === data.today;
      let status = automatic ? (current ? (LABELS[result.status] || 'Not finished') : 'To claim today')
        : account.mode === 'manual' ? 'Needs manual action' : 'No auto-claim needed';
      if (current && ['claimed', 'already'].includes(result.status) && !complete) status = 'Today\'s result needs checking';
      const detail = [stamp(result.updatedAt), result.message || '',
        result.nextAttemptAt && current && result.attempts < 4 ? 'Next retry ' + stamp(result.nextAttemptAt) : ''].filter(Boolean).join(' · ');
      rows.append(h('div', { class: 'chan-acc' },
        h('span', { class: 'chan-acc-dot ' + (complete ? 'is-ok' : 'is-mute'), 'aria-hidden': 'true' }),
        h('div', { class: 'chan-acc-main' }, h('div', { class: 'chan-acc-name', text: account.label }),
          h('div', { class: 'chan-acc-meta', text: detail || account.reason })),
        h('div', { class: 'chan-acc-side' }, tag(status, complete ? 'ok' : current && result.status === 'failed' ? 'warn' : 'mute'),
          current && result.status === 'claimed' && typeof result.amount === 'number' ? tag('This run ' + result.amount + ' credits') : null)));
    }
    card.append(rows);
    group.body.append(card);
  }
  return group.node;
}
