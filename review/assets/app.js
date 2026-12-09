/* Transaction review page. Sends what was pasted to POST /review (behind the token) and draws the answer: summary and
   risk flags, a map of the permission changes (lane = the avatar acting under a role, then one box per target grouped
   by protocol, then one edge per function, coloured added / changed / revoked), the call tree and the events.
   The map follows the treasury dashboard's Permissions view (plain SVG: drag to pan when zoomed, + / − / fit, ctrl+wheel
   or a pinch). Read-only: nothing here signs or sends a transaction. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { } return null; };
  const token = () => ls('rtr_token') || '';
  const authHeaders = (h = {}) => token() ? { ...h, Authorization: 'Bearer ' + token() } : h;
  const short = a => a && a.length === 42 ? a.slice(0, 6) + '…' + a.slice(-4) : (a || '');
  const REF = '0x82023249cdbdb70033d636d1420caa944ef45ea5c96800662792b9be5c729ada';
  const ST = { added: '#2d8561', changed: '#c98a00', revoked: '#c0392b', unchanged: '#9aa0a8', 'no-op': '#9aa0a8', set: '#4f8cff', call: '#4f8cff' };
  const ST_WORD = { added: 'added', changed: 'changed', revoked: 'revoked', unchanged: 'unchanged', 'no-op': 'no-op', set: 'set', call: 'call' };
  let AUTH = null, R = null;
  const ui = { mode: null, sel: null, view: { k: 1, x: 0, y: 0 }, W: 0, H: 0 };

  async function withTimeout(url, ms, opts) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    try { return await fetch(url, { ...opts, signal: ac.signal }); } finally { clearTimeout(t); }
  }

  /* ------------------------------------------------------------------ the token gate
     Same shape as the dashboard's: nothing but this screen until /auth accepts the stored token. */
  async function tokenOk() {
    // no stored token: /auth still answers 200 where the server opens this page's origin (the GitHub Pages copy)
    for (let i = 0; i < 3; i++) {
      try {
        const r = await withTimeout('auth', 10000, { cache: 'no-store', headers: authHeaders() });
        if (r.status === 401) return false;
        if (r.ok) { AUTH = await r.json(); if (AUTH.open && $('#lock')) $('#lock').hidden = true; return true; }
      } catch (e) { }
      await new Promise(res => setTimeout(res, 600));
    }
    return null;
  }
  function gate(msg, err) {
    $('#gate').hidden = false; $('#wrap').hidden = true;
    $('#gateMsg').textContent = msg || ''; $('#gateMsg').className = 'gate-msg' + (err ? ' err' : '');
    $('#gateBtn').disabled = false; $('#gateInput').focus();
  }
  async function unlock() {
    const v = $('#gateInput').value.trim();
    if (!v) return gate('Enter the access token.', true);
    ls('rtr_token', v); $('#gateBtn').disabled = true; $('#gateMsg').className = 'gate-msg'; $('#gateMsg').textContent = 'Checking…';
    const ok = await tokenOk();
    if (ok) return open();
    if (ok === null) return gate('The server did not answer. The token is kept; press Unlock to try again.', true);
    ls('rtr_token', null); gate('That token was refused.', true);
  }
  function open() { $('#gate').hidden = true; $('#wrap').hidden = false; init(); }
  async function start() {
    $('#gateBtn').onclick = unlock;
    $('#gateInput').addEventListener('keydown', e => { if (e.key === 'Enter') unlock(); });
    $('#gateWipe').onclick = () => { ls('rtr_token', null); $('#gateInput').value = ''; gate('Token cleared.'); };
    const ok = await tokenOk();
    if (ok) return open();
    gate(token() ? (ok === null ? 'The server did not answer.' : 'The stored token is no longer accepted.') : '', !!token());
  }

  /* ------------------------------------------------------------------ input */
  let inited = false;
  function init() {
    if (inited) return; inited = true;
    const sel = $('#chain');
    sel.innerHTML = (AUTH.chains || []).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    sel.value = ls('rtr_chain') || '1';
    sel.onchange = () => ls('rtr_chain', sel.value);
    const arch = (AUTH.chains || []).filter(c => c.archive).map(c => c.name);
    $('#archNote').textContent = (arch.length ? `This server reads full event history on ${arch.join(', ')}. ` : 'This server has no archive RPC configured: the comparison may be refused. ')
      + 'The first comparison for a modifier replays its events from creation and can take a minute; later ones read only new blocks.'
      + (AUTH.etherscan ? '' : ' No Etherscan key on the server: names come from Sourcify and 4byte only.');
    const src = $('#src');
    src.value = ls('rtr_draft') || '';
    src.addEventListener('input', () => { if (src.value.length < 300000) ls('rtr_draft', src.value); });
    src.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(); });
    $('#diff').checked = ls('rtr_diff') === '1';
    $('#diff').onchange = () => ls('rtr_diff', $('#diff').checked ? '1' : '0');
    if ($('#diff').checked) $('#opts').open = true;
    $('#go').onclick = go;
    $('#example').onclick = () => { src.value = REF; sel.value = '1'; ls('rtr_draft', REF); go(); };
    $('#file').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      e.target.value = '';
      let t = await f.text();
      if (/^\s*</.test(t)) {
        // a Roles app diff page: slimmed here (same rules as review/purdiff.py slim) and kept out of the text box
        if (!t.includes('diffContainer')) return msg('This HTML is not a Roles app permissions diff page (no Current / Proposed columns).', 'err');
        t = slimDiff(t);
        if (t.length > 60 * 1024 * 1024) return msg(`That page is ${(t.length / 1048576).toFixed(1)} MB even after removing images and styling (the limit is 60 MB).`, 'err');
        ui.html = { name: f.name, text: t };
        src.value = `[Roles permissions diff page: ${f.name}, ${(t.length / 1024).toFixed(0)} KB after removing images and styling]`;
        return go();
      }
      if (f.size > 5 * 1024 * 1024) return msg('That file is over 5 MB.', 'err');
      ui.html = null;
      src.value = t; ls('rtr_draft', src.value.length < 300000 ? src.value : null); go();
    };
    $('#lock').onclick = () => { ls('rtr_token', null); location.reload(); };
    $('#cpMd').onclick = () => copyText(withAi(R.markdown), 'Markdown copied');
    $('#cpDoc').onclick = copyDoc;
    $('#dlJson').onclick = () => { const b = new Blob([JSON.stringify(R, null, 1)], { type: 'application/json' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'review-' + ((R.tx && R.tx.hash.slice(0, 10)) || Date.now()) + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
    $('#dlClient').onclick = () => clientPage(false);
    $('#dlBundle').onclick = () => clientPage(true);
    $$('[data-mode]').forEach(b => b.onclick = () => { ui.mode = b.dataset.mode; ls('rtr_mode', ui.mode); drawMap(); });
    $('#expand').onclick = () => { const all = $$('#calls details'), openAll = all.some(d => !d.open); all.forEach(d => d.open = openAll); $('#expand').textContent = openAll ? 'collapse all' : 'expand all'; };
    let rt = null; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (R && mode() === 'graph') fit(true); }, 120); });
    if (window.RTR_REQUEST_INIT) window.RTR_REQUEST_INIT();
    const q = new URLSearchParams(location.hash.slice(1));
    if (q.get('tx')) { src.value = q.get('tx'); if (q.get('chain')) sel.value = q.get('chain'); go(); }
  }
  function msg(t, cls) { const m = $('#msg'); m.textContent = t || ''; m.className = 'msg' + (cls ? ' ' + cls : ''); }
  let busy = false;
  // the Roles app diff page as saved: embedded images, styles and styling classes out, switch icons as on/off markers
  const KEEP = new Set(['diffContainer', 'invisible', 'justify-between', 'p-4', 'rounded-sm', '[writing-mode:vertical-lr]', 'relative',
    'flex', 'flex-col', 'gap-2', 'ml-4', 'p-2', 'pl-6', 'text-fg-muted', 'font-mono', 'text-md']);
  function slimDiff(h) {
    return h.replace(/src="data:[^"]*"/g, 'src=""')
      .replace(/<style[\s>][\s\S]*?<\/style>/g, '')
      .replace(/<svg[\s>][\s\S]*?<\/svg>/g, m => m.includes('v-2h16v2Z') ? '<i data-sw="off"></i>' : '<i data-sw="on"></i>')
      .replace(/class="([^"]*)"/g, (m, c) => 'class="' + c.split(/\s+/).filter(x => KEEP.has(x)).join(' ') + '"');
  }
  // the payload review page for clients: the server writes it from this review (no AI text), the browser saves it
  async function saveHtml(r, fallback) {
    if (r.status === 401) { ls('rtr_token', null); return gate('The token is no longer accepted.', true); }
    if (!r.ok) { const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status })); throw new Error(j.error || 'HTTP ' + r.status); }
    const name = ((r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || fallback;
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    msg(/\.zip$/.test(name) ? `Saved ${name}: unzip it into resources/ of kpk-labs/external-resources when it is to be published.` : `Saved ${name}: open it to check, then send it with the payload.`);
  }
  window.RTR_SAVE_HTML = saveHtml;
  async function clientPage(bundle) {
    if (!R) return;
    const { html, markdown, calls, events, ai, ...rest } = R;          // the page needs the graph, changes and flags
    const slim = c => ({ kind: c.kind, summary: c.summary, to: c.to, fn: c.fn && { name: c.fn.name }, children: (c.children || []).map(slim) });
    let body = JSON.stringify({ review: { ...rest, calls: (calls || []).map(slim) }, bundle: !!bundle });
    const hdr = { 'Content-Type': 'application/json' };
    if (body.length > 512 * 1024 && window.CompressionStream) {
      body = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      hdr['Content-Encoding'] = 'gzip';
    }
    try { await saveHtml(await fetch('client-page', { method: 'POST', headers: authHeaders(hdr), body }), 'permissions-update-review.html'); }
    catch (e) { msg(String(e.message || e), 'err'); }
  }

  async function go() {
    if (busy) return;
    let input = $('#src').value.trim();
    if (ui.html && input.startsWith('[Roles permissions diff page:')) input = ui.html.text;
    else ui.html = null;
    if (!input) return msg('Paste a transaction hash, a JSON file or calldata first.', 'err');
    busy = true; $('#go').disabled = true;
    const t0 = Date.now(), tick = setInterval(() => msg(`Reading and decoding… ${Math.round((Date.now() - t0) / 1000)} s`, 'busy'), 500);
    msg('Reading and decoding…', 'busy');
    try {
      let body = JSON.stringify({ input, chain: $('#chain').value, diff: $('#diff').checked, modifier: $('#mod').value.trim(), role_key: $('#role').value.trim() });
      const hdr = { 'Content-Type': 'application/json' };
      if (body.length > 512 * 1024 && window.CompressionStream) {
        // large inputs (a Roles diff page) go gzipped: ~30x smaller, under the server's 6 MB body limit
        body = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
        hdr['Content-Encoding'] = 'gzip';
      }
      const r = await fetch('review', { method: 'POST', headers: authHeaders(hdr), body });
      if (r.status === 413) throw new Error('The input is too large for the server' + (hdr['Content-Encoding'] ? ' even compressed.' : '.'));
      if (r.status === 401) { ls('rtr_token', null); return gate('The token is no longer accepted.', true); }
      const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status }));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      R = j; ui.sel = null; ui.view = { k: 1, x: 0, y: 0 };
      if (R.tx && /^0x[0-9a-f]{64}$/i.test(input)) history.replaceState(null, '', '#tx=' + R.tx.hash + '&chain=' + R.chain.id);
      const fromPage = R.input && R.input.meta && R.input.meta.chain_from === 'page';
      const picked = $('#chain').value;
      if (fromPage && String(R.chain.id) !== picked && [...$('#chain').options].some(o => o.value === String(R.chain.id))) $('#chain').value = String(R.chain.id);
      render();
      msg(`Done in ${((Date.now() - t0) / 1000).toFixed(1)} s.` + (fromPage && String(R.chain.id) !== picked ? ` The page is for ${R.chain.name}, so it was read on ${R.chain.name}.` : ''));
    } catch (e) { msg(String(e.message || e), 'err'); }
    finally { clearInterval(tick); busy = false; $('#go').disabled = false; }
  }

  /* ------------------------------------------------------------------ results */
  const explorer = () => (R && R.chain && R.chain.explorer) || 'https://etherscan.io';
  const addrLink = (a, label) => a ? `<a class="num" href="${explorer()}/address/${esc(a)}" target="_blank" rel="noopener noreferrer">${esc(label || a)}</a>` : '';
  const lbl = a => (R.labels && R.labels[a]) || short(a);
  const named = a => { const n = lbl(a); return n.includes(short(a)) ? n : `${n} (${short(a)})`; };
  function render() {
    $('#out').hidden = false;
    $('#plain').textContent = R.explain || ''; $('#plain').hidden = !R.explain;
    drawAi();
    $('#summary').innerHTML = R.summary.map(s => `<li>${esc(s)}</li>`).join('');
    $('#flags').className = 'flags';
    $('#flags').innerHTML = R.flags.map(f => `<div class="flag ${f.level}"><b>${f.level === 'red' ? 'Risk' : 'Check'}</b>${esc(f.text)}</div>`).join('');
    const m = [];
    if (R.tx) m.push(`Tx <a class="num" href="${explorer()}/tx/${R.tx.hash}" target="_blank" rel="noopener noreferrer">${short(R.tx.hash)}</a> · block ${R.tx.block.toLocaleString('en-US')}`);
    m.push(`${esc(R.chain.name)}`, `${(R.took_ms / 1000).toFixed(1)} s`);
    (R.diff.groups || []).forEach(g => m.push(g.error ? `<span class="bad">comparison: ${esc(g.error)}</span>` : `compared with ${g.events} Roles events (${esc(g.as_of)})`));
    if (R.diff.note) m.push(esc(R.diff.note));
    (R.notes || []).forEach(n => m.push(esc(n)));
    $('#meta').innerHTML = m.join(' · ');
    $('#dlClient').hidden = $('#dlBundle').hidden = !(R.graph && R.graph.mode === 'permissions');
    drawPur();
    if (R.pur) { ['#callsCard', '#evCard', '#moveCard'].forEach(s => $(s).hidden = true); drawMap(); return; }
    $('#callsCard').hidden = false;
    drawMoves(); drawMap(); drawCalls(); drawEvents();
  }

  /* ------------------------------------------------------------------ a permissions update read from a diff page */
  function drawPur() {
    const p = R.pur, card = $('#purCard');
    card.hidden = !p;
    if (!p) return;
    $('#purTitle').textContent = `Permissions update: role "${p.role || '?'}"`;
    const LOGIC = new Set(['AND', 'OR', 'NOR']);
    const conds = lines => {
      const c = (lines || []).filter(l => !LOGIC.has(l));
      return c.length ? `<ul class="pur-c">${c.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p class="fine">any arguments</p>';
    };
    const opts = f => (f.send ? ' <span class="st changed">may send ETH</span>' : '') + (f.delegatecall ? ' <span class="st revoked">delegatecall</span>' : '');
    const fn = (f, body) => `<div class="pur-f"><code>${esc(f.name)}</code>${f.selector ? ` <span class="fine">${esc(f.selector)}</span>` : ''}${opts(f)}${body}</div>`;
    const block = (st, label, c, inner, open) => `<details class="call pur-b"${open ? ' open' : ''}><summary><span class="st ${st}">${label}</span>${esc(c.name || '')} <span class="fine">${esc(short(c.address))}</span></summary>${inner}</details>`;
    const h = [];
    p.added.forEach(c => h.push(block('added', 'added', c, c.functions.map(f => fn(f, conds(f.lines_named))).join(''), true)));
    p.removed.forEach(c => h.push(block('revoked', 'removed', c, c.functions.map(f => fn(f, conds(f.lines_named))).join(''), true)));
    p.changed.forEach(c => {
      const inner = c.functions_added.map(f => fn(f, ' <span class="st added">function added</span>' + conds(f.lines_named))).join('')
        + c.functions_removed.map(f => fn(f, ' <span class="st revoked">function removed</span>')).join('')
        + c.functions_changed.map(f => fn(f, `<ul class="pur-c pur-d">${f.lines_named.filter(l => !LOGIC.has(l.slice(2))).map(l =>
            `<li class="${l[0] === '+' ? 'plus' : 'minus'}">${l[0] === '+' ? '+' : '−'} ${esc(l.slice(2))}</li>`).join('')}`
            + (f.options || []).map(([o, , now]) => `<li class="${now ? 'plus' : 'minus'}">${o === 'send' ? 'send ETH' : 'delegatecall'}: ${now ? 'on' : 'off'}</li>`).join('') + '</ul>')).join('');
      h.push(block('changed', 'changed', c, inner, true));
    });
    if ((p.members_added || []).length || (p.members_removed || []).length)
      h.push(`<div class="pur-f"><b>Members</b><ul class="pur-c pur-d">${p.members_added.map(m => `<li class="plus">+ ${esc(m)}</li>`).join('')}${p.members_removed.map(m => `<li class="minus">− ${esc(m)}</li>`).join('')}</ul></div>`);
    h.push(`<p class="fine">${p.unchanged} other contract${p.unchanged === 1 ? '' : 's'} keep their permissions · members: ${esc((p.members.proposed || []).join(', ') || 'none')}</p>`);
    $('#pur').innerHTML = h.join('') || '<p class="fine">No differences between the two columns.</p>';
    $('#purExpand').onclick = () => { const all = $$('#pur details'), openAll = all.some(d => !d.open); all.forEach(d => d.open = openAll); };
  }

  /* ------------------------------------------------------------------ AI explanation
     Written in the background by a small open model on its own instance (review/ai.py); the review comes back first
     and this box asks GET /ai/<key> until the paragraph is there. A draft: the checked summary stays above it. */
  let aiSeq = 0;
  function drawAi() {
    const a = R.ai || { status: 'off' }, box = $('#aibox'), my = ++aiSeq;
    box.hidden = a.status === 'off' || a.status === 'unknown';
    if (box.hidden) return;
    if (a.status === 'ready') {
      $('#aiText').className = ''; $('#aiText').textContent = a.text;
      $('#aiMeta').textContent = `draft by ${a.model} ${a.where ? (a.where === "Z.ai" ? "via the Z.ai API" : "on " + a.where) : "on our own server"}, from the decoded facts and the on-chain lookups below${a.seconds ? `, in ${Math.round(a.seconds)} s` : ''}`;
      $('#aiLookups').innerHTML = (a.unverified && a.unverified.length
        ? `<div class="flag amber"><b>Check</b>Unverified: ${esc(a.unverified.join(', '))} ${a.unverified.length > 1 ? 'are' : 'is'} not in the decoded facts or the lookups. Treat this paragraph as a guess.</div>` : '')
        + lookupsHtml(a.evidence || []);
      return;
    }
    $('#aiLookups').innerHTML = '';
    if (a.status === 'skipped') {
      $('#aiText').className = 'wait'; $('#aiText').textContent = 'Not needed: ' + (a.reason || 'the summary above is complete') + '.';
      $('#aiMeta').textContent = ''; $('#aiLookups').innerHTML = ''; return;
    }
    if (a.status === 'error') { $('#aiText').className = 'wait'; $('#aiText').textContent = 'Not available: ' + (a.error || 'the model did not answer'); $('#aiMeta').textContent = ''; return; }
    const t0 = Date.now();
    $('#aiText').className = 'wait';
    const tick = () => { $('#aiText').textContent = `Writing… ${Math.round((Date.now() - t0) / 1000)} s (usually under a minute${a.ahead ? `, ${a.ahead} ahead in the queue` : ''})`; };
    tick(); $('#aiMeta').textContent = 'small open model, our own server';
    const poll = async () => {
      if (my !== aiSeq) return;
      tick();
      if (Date.now() - t0 > 8 * 60000) { $('#aiText').textContent = 'Still not ready after 8 minutes: review again later to pick it up.'; return; }
      try {
        const r = await fetch('ai/' + a.key, { cache: 'no-store', headers: authHeaders() });
        const j = await r.json();
        if (my !== aiSeq) return;
        if (j.status === 'ready' || j.status === 'error') { R.ai = j; return drawAi(); }
      } catch (e) { }
      setTimeout(poll, 4000);
    };
    setTimeout(poll, 3000);
  }
  /* What the lookups read on the called contracts (review/evidence.py), shown as read: every number in the paragraph
     above should be one of these. */
  function lookupsHtml(ev) {
    const n = ev.reduce((k, b) => k + b.findings.filter(x => !(x.empty && x.kind === 'events')).length, 0);
    if (!n) return '';
    const txl = h => `<a class="num" href="${explorer()}/tx/${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(h.slice(0, 10))}…</a>`;
    const fields = f => f.map(([k, v]) => `<span class="lk-f"><span class="fine">${esc(k)}</span> ${esc(v)}</span>`).join(' ');
    return `<details class="lk"><summary>On-chain lookups (${n}): what the review read on the contracts this calls</summary>`
      + `<p class="fine">A search reads functions and events whose names, ids or accounts relate to each call, over recent blocks only (about eight weeks on Ethereum). Not found here does not mean it did not happen.</p>` + ev.map(b =>
      `<div class="lk-b"><div class="lk-h">${addrLink(b.contract, b.label)} <span class="fine">for ${esc(b.calls.slice(0, 4).join(', '))}${b.calls.length > 4 ? '…' : ''}</span></div><ul>`
      + b.findings.filter(x => !(x.empty && x.kind === 'events')).map(x => typeof x.result === 'string'
        ? `<li><b>${esc(x.what)}</b>: ${esc(x.result)}</li>`
        : x.kind === 'read'
          ? `<li><b>read ${esc(x.what)}</b>${x.empty ? ' <span class="fine">(all empty: likely already used)</span>' : ''}<br>${fields(x.result)}`
            + (x.resolves ? `<br><span class="st set">the call's ${esc(x.resolves.args.map(a => a.replace(/^_+|_+$/g, '')).join(' and '))} identify ${esc(x.resolves.value)}</span>` : '') + `</li>`
          : `<li><b>${esc(x.what)}</b> <span class="fine">${x.total} found</span><ul>${x.result.map(r => `<li>${r.paired ? `<span class="st added">pays id ${esc(Number(r.id).toLocaleString('en-US'))}</span> ` : r.id != null ? `<span class="st set">id ${esc(Number(r.id).toLocaleString('en-US'))}</span> ` : ''}block ${r.block.toLocaleString('en-US')} · ${txl(r.tx)}<br>${fields(r.fields)}</li>`).join('')}</ul></li>`).join('')
      + `</ul></div>`).join('') + `</details>`;
  }
  // the copies carry the AI paragraph once it is there, marked as a draft
  const withAi = (text, html) => {
    const a = R.ai || {};
    if (a.status !== 'ready') return text;
    if (html) return text.replace('<h2>Summary</h2>', `<h2>Summary</h2><p><i>AI explanation (draft, ${esc(a.model)}):</i> ${esc(a.text)}</p>`);
    return text.replace('## Summary\n', `## Summary\n\n*AI explanation (draft, ${a.model}):* ${a.text}\n`);
  };

  /* ------------------------------------------------------------------ map */
  const mode = () => ui.mode || ls('rtr_mode') || (window.innerWidth < 700 ? 'list' : 'graph');
  const dark = () => (ls('rtr_canvas') || 'dark') === 'dark';
  const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const allFns = () => R.graph.protocols.flatMap(p => p.nodes.flatMap(n => n.fns.map(f => ({ f, n, p }))));
  function drawMap() {
    const g = R.graph, perm = g.mode === 'permissions';
    $('#mapTitle').textContent = perm ? 'Permission map' : 'Call map';
    const nF = allFns().length;
    $('#mapCard').hidden = !nF;
    if (!nF) return;
    $('#mapNote').textContent = perm && R.pur
      ? (mode() === 'list' ? 'Every contract the update touches, grouped by protocol, each function marked added, changed or removed. Open a contract for its conditions.'
        : 'Left: the role. Right: every contract the update touches, grouped by protocol, one line per function, coloured by what happens to it. Click a line or a row for its conditions, and what changes.')
      : perm
      ? (mode() === 'list' ? 'Every target the change touches, grouped by protocol, each function marked by what happens to it. Open a target for its conditions.'
        : 'Left: the avatar acting under each role. Right: every target the change touches, grouped by protocol, with one line per function, coloured by what happens to it. Click a line or a row for its conditions.')
      : 'No Roles permission changes here: the map shows who calls what. Click a line for the call.';
    $$('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode()));
    $('#pmWrap').classList.toggle('list', mode() === 'list');
    if (mode() === 'list') { $('#pmStage').innerHTML = listHtml(); $('#pmSide').hidden = true; wireList(); return; }
    $('#pmSide').hidden = false;
    svg();
    side();
  }
  function layout() {
    const g = R.graph, LX = 14, LW = 214, PX = 330, PW = 380, HEAD = 46, ROW = 24, TOP = 48, FH = 30;
    const frames = [], boxes = [], rows = {};
    let y = TOP;
    g.protocols.forEach(p => {
      const fy = y; y += FH;
      p.nodes.forEach(n => {
        const h = HEAD + n.fns.length * ROW + 6;
        boxes.push({ n, p, x: PX, y, w: PW, h });
        n.fns.forEach((f, i) => { rows[f.id] = { f, n, p, x: PX, y: y + HEAD + i * ROW, w: PW, h: ROW, lane: n.lane }; });
        y += h + 8;
      });
      frames.push({ p, x: PX - 10, y: fy, w: PW + 20, h: y - fy + 2 });
      y += 14;
    });
    const LH = g.mode === 'permissions' ? 104 : 70;
    const lanes = []; let ly = TOP;
    g.lanes.forEach(l => {
      const ys = Object.values(rows).filter(r => r.lane === l.id).map(r => r.y + r.h / 2);
      // centred on its rows, unless they run long: then at the top, where the map opens
      const want = ys.length && Math.max(...ys) - Math.min(...ys) < 520 ? (Math.min(...ys) + Math.max(...ys)) / 2 - LH / 2 : ly;
      const top = Math.max(ly, Math.min(want, Math.max(ly, y - LH)));
      lanes.push({ l, x: LX, y: top, w: LW, h: LH }); ly = top + LH + 16;
    });
    return { frames, boxes, rows, lanes, W: PX + PW + 24, H: Math.max(y, ly) + 4 };
  }
  function svg() {
    const L = layout(); ui.W = L.W; ui.H = L.H;
    const perm = R.graph.mode === 'permissions', sel = ui.sel, laneOf = {};
    L.lanes.forEach(b => laneOf[b.l.id] = b);
    const fr = L.frames.map(f => `<g class="pm-frame"><rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" rx="12"/><text class="t" x="${f.x + 14}" y="${f.y + 20}">${esc(f.p.name)}</text><text class="s" x="${f.x + f.w - 12}" y="${f.y + 20}" text-anchor="end">${f.p.nodes.length} contract${f.p.nodes.length > 1 ? 's' : ''}</text></g>`).join('');
    const ed = Object.values(L.rows).map(r => {
      const lb = laneOf[r.lane]; if (!lb) return '';
      const sx = lb.x + lb.w, sy = lb.y + lb.h / 2, ex = r.x, ey = r.y + r.h / 2, mx = sx + (ex - sx) * 0.55;
      const d = `M${sx},${sy} C${mx},${sy} ${mx},${ey} ${ex},${ey}`, col = ST[r.f.status] || ST.set;
      const tip = `${r.f.name} on ${r.n.label}: ${ST_WORD[r.f.status] || r.f.status}`;
      return `<g class="pm-edge${sel === r.f.id ? ' on' : ''}" data-e="${esc(r.f.id)}" tabindex="0" role="button" aria-label="${esc(tip)}"><title>${esc(tip)}</title><path class="hit" d="${d}"/><path class="ln ${esc(r.f.status)}" d="${d}" style="stroke:${col}"/></g>`;
    }).join('');
    const bx = L.boxes.map(b => {
      const n = b.n, tc = n.target_change, sub = [short(n.target), n.token || n.contract_name].filter(Boolean).join(' · ');
      const tcChip = tc ? `<text class="chip" x="${b.x + b.w - 12}" y="${b.y + 19}" text-anchor="end" style="fill:${ST[tc.status] || ST.set}">${esc({ scope_target: 'target scoped', allow_target: 'whole target', revoke_target: 'target revoked' }[tc.kind] || '')} · ${esc(ST_WORD[tc.status] || tc.status)}</text>` : '';
      const rows = n.fns.map((f, i) => {
        const ry = b.y + 46 + i * 24, col = ST[f.status] || ST.set;
        return `<g class="pm-row${sel === f.id ? ' on' : ''}" data-e="${esc(f.id)}" tabindex="0" role="button" aria-label="${esc(f.name)}"><rect x="${b.x + 1}" y="${ry}" width="${b.w - 2}" height="24"/>`
          + `<circle cx="${b.x + 12}" cy="${ry + 12}" r="4" style="fill:${col}"/><text class="fr" x="${b.x + 24}" y="${ry + 16}">${esc(cut(f.name, 34))}${f.selector ? ` <tspan class="s num">${esc(f.selector)}</tspan>` : ''}</text>`
          + `<text class="chip" x="${b.x + b.w - 12}" y="${ry + 16}" text-anchor="end" style="fill:${col}">${esc((ST_WORD[f.status] || f.status).toUpperCase())}${f.scope === 'any arguments' && f.kind !== 'revoke_function' ? ' · ANY ARGS' : ''}</text></g>`;
      }).join('');
      return `<g class="pm-box${sel === 'T:' + n.id ? ' on' : ''}" data-t="${esc(n.id)}"><rect class="bg" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10"/>`
        + `<g data-t="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}"><text class="t" x="${b.x + 12}" y="${b.y + 19}">${esc(cut(n.label, 30))}</text><text class="s num" x="${b.x + 12}" y="${b.y + 35}">${esc(cut(sub, 52))}</text></g>${tcChip}${rows}</g>`;
    }).join('');
    const ln = L.lanes.map(b => {
      const l = b.l, x = b.x + 12; let t;
      if (perm) {
        t = [`<text class="s" x="${x}" y="${b.y + 18}">${l.avatar ? 'Avatar' : 'Role'}</text>`,
          `<text class="t" x="${x}" y="${b.y + 36}">${esc(cut(l.avatar ? lbl(l.avatar) : l.role, 26))}</text>`,
          `<text class="s" x="${x}" y="${b.y + 54}">${esc(cut(l.role, 34))}</text>`,
          l.modifier ? `<text class="s num" x="${x}" y="${b.y + 70}">Roles ${esc(short(l.modifier))}${l.version ? ' · v' + l.version : ''}</text>` : `<text class="s" x="${x}" y="${b.y + 70}">from the Roles app diff page</text>`,
          l.scheduled ? `<text class="s" x="${x}" y="${b.y + 88}">via timelock ${esc(short(l.timelock))}</text>` : (l.members && l.members.length ? `<text class="s" x="${x}" y="${b.y + 88}">${l.members.length} member${l.members.length > 1 ? 's' : ''} now</text>` : '')];
      } else {
        t = [`<text class="s" x="${x}" y="${b.y + 18}">${l.safe ? 'Safe' : 'Caller'}</text>`, `<text class="t" x="${x}" y="${b.y + 36}">${esc(cut(l.caller_label, 28))}</text>`,
          `<text class="s num" x="${x}" y="${b.y + 54}">${esc(short(l.caller))}</text>`];
      }
      return `<g class="pm-box lane" data-l="${esc(l.id)}"><rect class="bg" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="12"/>${t.join('')}</g>`;
    }).join('');
    const legend = (perm ? ['added', 'changed', 'set', 'unchanged', 'revoked'] : ['call']).map(k => `<span><i style="background:${ST[k]}"></i>${esc(k === 'set' ? 'set (not compared)' : k)}</span>`).join('');
    $('#pmStage').innerHTML = `<div class="pm-canvas${dark() ? '' : ' light'}"><div class="pm-tools"><button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">−</button><button type="button" data-z="fit" aria-label="Fit">fit</button><button type="button" data-z="theme" aria-label="Dark or light canvas">◐</button></div>`
      + `<svg class="pm-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Permission map">${fr}${ed}${ln}${bx}</svg><div class="pm-legend">${legend}</div></div>`;
    wireSvg(); fit(true);
  }
  function fit(keep) {
    const s = $('#pmStage .pm-svg'); if (!s) return;
    const cw = s.parentElement.clientWidth || 800;
    s.style.height = Math.round(cw * ui.H / ui.W) + 'px';
    if (!keep) ui.view = { k: 1, x: 0, y: 0 };
    view();
  }
  function view() {
    const s = $('#pmStage .pm-svg'); if (!s) return;
    const v = ui.view, w = ui.W / v.k, h = ui.H / v.k;
    v.x = Math.max(0, Math.min(v.x, ui.W - w)); v.y = Math.max(0, Math.min(v.y, ui.H - h));
    s.setAttribute('viewBox', `${v.x} ${v.y} ${w} ${h}`);
    s.style.touchAction = v.k > 1 ? 'none' : 'pan-y';
    s.classList.toggle('zoomed', v.k > 1);
  }
  function zoom(f, cx, cy) {
    const v = ui.view, k = Math.max(1, Math.min(6, v.k * f));
    const px = cx == null ? v.x + ui.W / v.k / 2 : cx, py = cy == null ? v.y + ui.H / v.k / 2 : cy;
    v.x = px - (px - v.x) * v.k / k; v.y = py - (py - v.y) * v.k / k; v.k = k; view();
  }
  function wireSvg() {
    const stage = $('#pmStage'), s = stage.querySelector('.pm-svg'), unit = () => ui.W / ui.view.k / (s.clientWidth || 1);
    const pt = e => { const r = s.getBoundingClientRect(), u = unit(); return [ui.view.x + (e.clientX - r.left) * u, ui.view.y + (e.clientY - r.top) * u]; };
    $$('[data-z]', stage).forEach(b => b.onclick = () => {
      const z = b.dataset.z;
      if (z === 'in') zoom(1.4); else if (z === 'out') zoom(1 / 1.4); else if (z === 'fit') fit();
      else { ls('rtr_canvas', dark() ? 'light' : 'dark'); stage.querySelector('.pm-canvas').classList.toggle('light', !dark()); }
    });
    s.addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); const [x, y] = pt(e); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, x, y); }, { passive: false });
    const ptrs = new Map(); let moved = 0, pinch = null;
    s.addEventListener('pointerdown', e => { ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    s.addEventListener('pointermove', e => {
      const last = ptrs.get(e.pointerId); if (!last) return;
      const dx = e.clientX - last[0], dy = e.clientY - last[1]; ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()], dd = Math.hypot(a[0] - b[0], a[1] - b[1]); zoom(dd / pinch); pinch = dd; moved += 10; return; }
      if (ui.view.k <= 1) return;
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 4) { s.setPointerCapture(e.pointerId); const u = unit(); ui.view.x -= dx * u; ui.view.y -= dy * u; view(); }
    });
    const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; };
    s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
    const act = el => {
      const e = el.closest('[data-e]'), t = el.closest('[data-t]');
      ui.sel = e ? e.dataset.e : t ? 'T:' + t.dataset.t : null;
      svg(); side();
      if (window.innerWidth < 900) { const sd = $('#pmSide'); if (sd) sd.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    };
    s.addEventListener('click', e => { if (moved > 4) return; act(e.target); });
    s.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(e.target); } });
    // hover opens the details too, on a pointer that can hover, without redrawing the map
    s.addEventListener('mouseover', e => {
      if (!matchMedia('(hover: hover)').matches || ui.sel) return;
      const el = e.target.closest('[data-e]'); if (el) side(el.dataset.e);
    });
    s.addEventListener('mouseleave', () => { if (!ui.sel) side(); });
  }

  /* ------------------------------------------------------------------ details */
  const chip = s => `<span class="st ${esc(s)}">${esc(ST_WORD[s] || s)}</span>`;
  function findFn(id) { return allFns().find(x => x.f.id === id); }
  function findNode(id) { for (const p of R.graph.protocols) { const n = p.nodes.find(x => x.id === id); if (n) return { n, p }; } return {}; }
  function findCall(id, list = R.calls) { for (const c of list || []) { if (c.id === id) return c; const k = findCall(id, c.children); if (k) return k; } return null; }
  function lineList(lines, cls) { return lines && lines.length ? `<ul class="cond${cls ? ' ' + cls : ''}">${lines.map(([d, t]) => `<li style="margin-left:${d * 14}px">${esc(t)}</li>`).join('')}</ul>` : ''; }
  function optsHtml(o) {
    if (!o) return '';
    return `<div class="opts-l"><span>Send ETH: <b class="${o.send ? 'bad' : ''}">${o.send ? 'allowed' : 'no'}</b></span><span>Delegatecall: <b class="${o.delegatecall ? 'bad' : ''}">${o.delegatecall ? 'allowed' : 'no'}</b></span></div>`;
  }
  function changeHtml(c) {
    const f = c.fn || {}, cond = c.conditions || {};
    const head = c.selector ? `<b>${esc(f.name || c.selector)}</b> <code>${esc(c.selector)}</code>` : `<b>${esc(c.text || c.kind)}</b>`;
    const flags = (R.flags || []).filter(x => x.node && x.node === c.node && (!f.name || x.text.includes(f.name) || !c.selector)).map(x => `<div class="side-flag ${x.level}">${esc(x.text)}</div>`).join('');
    const scope = c.kind === 'scope_function' ? (cond.scope === 'conditions' ? 'conditions on the arguments' : 'any arguments (every argument wildcarded)')
      : c.kind === 'allow_function' ? 'any arguments (allowFunction)' : c.kind === 'revoke_function' ? 'revoked' : c.kind === 'allow_target' ? 'every function, any arguments' : c.kind === 'scope_target' ? 'only functions allowed one by one' : c.kind.replace('_', ' ');
    return `<div class="fn"><div class="fn-h">${chip(c.status)}${head}</div>`
      + (f.signature ? `<div class="sig"><code>${esc(f.signature)}</code>${f.source ? ` <span class="fine">· ${esc(f.source)}</span>` : ''}</div>` : (c.selector && !R.pur ? '<div class="sig fine">No signature known for this selector.</div>' : ''))
      + `<div class="opts-l"><span>Scope: <b>${esc(scope)}</b></span></div>` + (c.kind !== 'revoke_function' && c.kind !== 'revoke_target' ? optsHtml(c.options) : '')
      + lineList(cond.lines)
      + (c.delta && c.delta.length ? `<div class="fine" style="margin-top:6px"><b>What changes</b></div><ul class="cond delta">${c.delta.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : '')
      + (c.status === 'changed' && c.before_conditions ? `<details class="fine" style="margin-top:6px"><summary>Before</summary>${lineList(c.before_conditions.lines.length ? c.before_conditions.lines : [[0, 'any arguments']], 'before')}${optsHtml(c.before_options)}</details>` : '')
      + (c.status === 'changed' && c.before && !c.before_conditions ? `<div class="fine" style="margin-top:6px">Before: ${esc(c.before.clearance || '')} (options ${c.before.options})</div>` : '')
      + flags + `</div>`;
  }
  function laneHtml(l) {
    if (!l) return '';
    if (R.graph.mode !== 'permissions') return `<dl class="kv"><dt>Caller</dt><dd>${addrLink(l.caller, named(l.caller))}</dd></dl>`;
    return `<dl class="kv"><dt>Role</dt><dd>${esc(l.role)}${l.role_key ? ` <span class="num fine">${esc(l.role_key.length > 20 ? l.role_key.slice(0, 10) + '…' : l.role_key)}</span>` : ''}</dd>`
      + (l.modifier ? `<dt>Roles modifier</dt><dd>${addrLink(l.modifier, named(l.modifier))} · v${l.version}</dd>` : '')
      + (l.avatar ? `<dt>Avatar</dt><dd>${addrLink(l.avatar, named(l.avatar))}</dd>` : '')
      + (l.owner ? `<dt>Owner</dt><dd>${addrLink(l.owner, named(l.owner))}</dd>` : '')
      + (l.scheduled ? `<dt>Takes effect</dt><dd>after the timelock ${addrLink(l.timelock, short(l.timelock))} delay (${esc(dur(l.delay))}) and an execute call</dd>` : '')
      + (l.members ? `<dt>${R.pur ? 'Members (proposed)' : 'Members now'}</dt><dd>${l.members.length ? l.members.map(m => addrLink(m, named(m))).join(', ') : 'none'}</dd>` : '') + `</dl>`;
  }
  const dur = s => s == null ? '?' : s >= 86400 && s % 3600 === 0 ? `${s / 86400} day${s === 86400 ? '' : 's'}` : s >= 3600 ? `${s / 3600} hours` : `${s} s`;
  function side(hoverId) {
    const el = $('#pmSide'); if (!el) return;
    const id = hoverId || ui.sel;
    const x = (id && !id.startsWith('T:')) ? findFn(id) : null;
    const close = `<button type="button" class="x" data-x aria-label="Close">×</button>`;
    if (x) {
      const lane = R.graph.lanes.find(l => l.id === x.n.lane);
      let body;
      if (x.f.kind === 'call') {
        const c = findCall(x.f.node);
        body = c ? callHtml(c, 0, true) : '';
      } else body = changeHtml(R.changes[x.f.index]);
      el.innerHTML = `<div class="pm-side-h"><span class="dot" style="background:${ST[x.f.status] || ST.set}"></span><b>${esc(x.f.name)} on ${esc(x.n.label)}</b>${close}</div>`
        + `<dl class="kv"><dt>Target</dt><dd>${addrLink(x.n.target, x.n.target)}</dd><dt>Protocol</dt><dd>${esc(x.p.name)}${x.n.contract_name ? ' · ' + esc(x.n.contract_name) : ''}</dd></dl>` + body + laneHtml(lane);
    } else if (id && id.startsWith('T:')) {
      const { n, p } = findNode(id.slice(2));
      if (!n) { ui.sel = null; return side(); }
      const lane = R.graph.lanes.find(l => l.id === n.lane), tc = n.target_change;
      el.innerHTML = `<div class="pm-side-h"><span class="dot" style="background:${ST[(tc || {}).status] || ST.set}"></span><b>${esc(n.label)}</b>${close}</div>`
        + `<dl class="kv"><dt>Target</dt><dd>${addrLink(n.target, n.target)}</dd><dt>Protocol</dt><dd>${esc(p.name)}</dd>${n.contract_name ? `<dt>Contract</dt><dd>${esc(n.contract_name)}</dd>` : ''}${n.token ? `<dt>Token</dt><dd>${esc(n.token)}</dd>` : ''}</dl>`
        + (tc ? changeHtml(R.changes[tc.index]) : '') + n.fns.filter(f => !tc || f.index !== tc.index).map(f => f.kind === 'call' ? (findCall(f.node) ? callHtml(findCall(f.node), 0, true) : '') : changeHtml(R.changes[f.index])).join('') + laneHtml(lane);
    } else {
      el.innerHTML = `<p class="fine">Click (or hover) a line or a function row for what the role may do there: the signature, each argument's condition in words, and whether it may send ETH or delegatecall. Click a box's name for the whole target.</p>`
        + R.graph.lanes.map(laneHtml).join('');
    }
    const xb = el.querySelector('[data-x]'); if (xb) xb.onclick = () => { ui.sel = null; svg(); side(); };
  }
  function listHtml() {
    return R.graph.lanes.map(l => `<div class="fn" style="margin-bottom:8px">${laneHtml(l)}</div>`).join('') + R.graph.protocols.map(p => {
      const cnt = {}; p.nodes.forEach(n => n.fns.forEach(f => cnt[f.status] = (cnt[f.status] || 0) + 1));
      return `<details class="li" open><summary><b>${esc(p.name)}</b><small>${p.nodes.length} contract${p.nodes.length > 1 ? 's' : ''}</small>${Object.entries(cnt).map(([k, v]) => `<span class="st ${esc(k)}">${v} ${esc(ST_WORD[k] || k)}</span>`).join('')}</summary><div class="body">`
        + p.nodes.map(n => `<details class="li li2"><summary><b>${esc(n.label)}</b><small class="num">${esc(short(n.target))}</small>${n.fns.map(f => `<span class="st ${esc(f.status)}">${esc(cut(f.name, 22))}</span>`).join('')}</summary><div class="body">`
          + `<dl class="kv"><dt>Target</dt><dd>${addrLink(n.target, n.target)}</dd>${n.contract_name ? `<dt>Contract</dt><dd>${esc(n.contract_name)}</dd>` : ''}</dl>`
          + n.fns.map(f => f.kind === 'call' ? (findCall(f.node) ? callHtml(findCall(f.node), 0, true) : '') : changeHtml(R.changes[f.index])).join('') + `</div></details>`).join('')
        + `</div></details>`;
    }).join('');
  }
  function wireList() { }

  /* ------------------------------------------------------------------ calls and events */
  const KIND = { safe_exec: 'Safe', multisend: 'batch', batch: 'batch', safe_tx: 'Safe tx', timelock_schedule: 'timelock', timelock_execute: 'timelock',
    roles_admin: 'Roles', roles_exec: 'Roles', module_exec: 'module', erc20: 'token', safe_admin: 'Safe settings', vault: 'vault', eth_transfer: 'ETH',
    multicall: 'multicall', upgrade: 'upgrade', access_control: 'access', timelock_admin: 'timelock', unknown: 'unknown', call: 'call', wrap: 'wrap' };
  const WRAPPERS = new Set(['multisend', 'safe_exec', 'timelock_schedule', 'timelock_execute', 'batch', 'safe_tx', 'roles_exec', 'module_exec', 'multicall']);
  function callHtml(n, depth, flat) {
    // everything from the server is text (it can carry a pasted batch name or an on-chain token name): escaped here,
    // once; only the lines built below, from escaped parts, are HTML
    const det = (n.details || []).map(d => esc(d));
    if (n.fn && n.fn.signature) det.push(`<code>${esc(n.fn.signature)}</code> on ${addrLink(n.to, named(n.to))}${n.operation === 1 ? ' · <b>delegatecall</b>' : ''}${n.fn.source ? ` <span class="fine">· ${esc(n.fn.source)}</span>` : ''}`);
    else if (n.to) det.push(`on ${addrLink(n.to, named(n.to))}${n.selector ? ` · selector <code>${esc(n.selector)}</code>` : ''}`);
    if (n.doc) det.push(`<span class="doc">Contract docs: ${esc(n.doc)}</span>`);
    if (n.scheduled && !WRAPPERS.has(n.kind)) det.push(`Scheduled: takes effect only when the timelock executes it (delay ${esc(dur(n.scheduled.delay))}).`);
    // (each entry of det is now HTML: server text was escaped above, the rest is built from escaped parts)
    const args = (n.args || []).filter(a => !(WRAPPERS.has(n.kind) && /^bytes(\[\])?$/.test(a.type)) && !(n.kind === 'roles_admin' && /^\(/.test(a.type)));
    const cond = (n.changes || []).map(i => R.changes[i]).filter(c => c && c.conditions && c.conditions.lines && c.conditions.lines.length).map(c => lineList(c.conditions.lines)).join('');
    const inner = `<ul class="det">${det.map(d => `<li>${d}</li>`).join('')}</ul>`
      + (args.length ? `<dl class="args">${args.map(a => `<dt>${esc(a.name)}</dt><dd>${esc(a.display)}${a.doc ? `<span class="doc">${esc(a.doc)}</span>` : ''}</dd>`).join('')}</dl>` : '') + cond
      + (n.flags || []).map(f => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join('')
      + (n.children || []).map(c => callHtml(c, depth + 1)).join('');
    if (flat) return `<div class="fn"><div class="fn-h"><b>${esc(n.summary)}</b></div>${inner}</div>`;
    return `<details class="call"${depth < 3 ? ' open' : ''}><summary><span class="k">${esc(KIND[n.kind] || n.kind)}</span>${esc(n.summary)}</summary>${inner}</details>`;
  }
  function drawCalls() { $('#calls').innerHTML = (R.calls || []).length ? R.calls.map(c => callHtml(c, 0)).join('') : '<p class="fine">No calls: this input is a permissions export.</p>'; }
  function drawEvents() {
    $('#evCard').hidden = !(R.events || []).length;
    $('#evTitle').textContent = `Events (${(R.events || []).length})`;
    $('#events').innerHTML = (R.events || []).map(e => `<li><span class="i">#${e.index}</span>${esc(e.summary)}${e.name ? '' : ` <code>${esc((e.topic0 || '').slice(0, 10))}</code>`}</li>`).join('');
  }

  /* ------------------------------------------------------------------ copy */
  function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 1800); }
  async function copyText(t, done) {
    try { await navigator.clipboard.writeText(t); toast(done); }
    catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); toast(done); }
  }
  async function copyDoc() {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([withAi(R.html, true)], { type: 'text/html' }), 'text/plain': new Blob([withAi(R.markdown)], { type: 'text/plain' }) })]);
      toast('Copied: paste into a Google Doc');
    } catch (e) {
      const d = document.createElement('div'); d.contentEditable = 'true'; d.innerHTML = withAi(R.html, true); d.style.position = 'fixed'; d.style.left = '-9999px'; document.body.appendChild(d);
      const r = document.createRange(); r.selectNodeContents(d); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); s.removeAllRanges(); d.remove();
      toast('Copied: paste into a Google Doc');
    }
  }

  /* ------------------------------------------------------------------ assets moved / simulation */
  function drawMoves() {
    const sim = R.simulation, fl = R.flows, card = $('#moveCard');
    if (!sim && R.simulation_skipped) {
      card.hidden = false; $('#moveTitle').textContent = 'Simulation';
      $('#moves').innerHTML = `<div class="flag amber"><b>Not run</b>${esc(R.simulation_skipped.replace(/^Not simulated: /, ''))}</div>`;
      return;
    }
    const rows = ms => `<div class="scroll"><table class="moves"><thead><tr><th>Asset</th><th class="r">Amount</th><th>From</th><th>To</th></tr></thead><tbody>`
      + ms.map(m => `<tr><td>${esc(m.asset || '')}</td><td class="r num">${esc(m.amount || '')}</td><td>${m.frm ? addrLink(m.frm, m.frm_label || short(m.frm)) : ''}</td><td>${m.to ? addrLink(m.to, m.to_label || short(m.to)) : ''}</td></tr>`).join('')
      + `</tbody></table></div>`;
    if (sim) {
      card.hidden = false; $('#moveTitle').textContent = 'Simulation';
      $('#moves').innerHTML = `<div class="flag ${sim.ok ? 'ok' : 'red'}"><b>${sim.ok ? 'Succeeds' : 'Fails'}</b>${esc(sim.ok ? 'This would execute without reverting at the latest block.' : (sim.why || sim.error || 'It reverts.'))}`
        + (!sim.ok && sim.why && sim.error ? `<div class="fine">Revert reason: <code>${esc(sim.error)}</code></div>` : '') + `</div>`
        + `<p class="fine">${esc(sim.engine)} · ${esc(sim.how)}${sim.note ? ' · ' + esc(sim.note) : ''}${(sim.tried || []).length ? ' · tried first: ' + esc(sim.tried.join('; ')) : ''}</p>`
        + (sim.moves && sim.moves.length ? rows(sim.moves) : sim.ok ? `<p class="fine">${sim.moves ? 'No token or ETH movement.' : 'This engine reports success only, not movements.'}</p>` : '')
        + (sim.events && sim.events.length ? `<details class="lk"><summary>Events it would emit (${sim.events.length})</summary><ol class="events">`
          + sim.events.map(e => `<li>${esc(e.summary)}</li>`).join('') + `</ol></details>` : '');
      return;
    }
    if (fl && (fl.moves || []).length) {
      card.hidden = false; $('#moveTitle').textContent = 'Assets moved';
      $('#moves').innerHTML = (fl.net && fl.net.length ? `<ul class="summary">${fl.net.map(n => `<li><b>${esc(n.label)}</b>: ${esc(n.amount)} ${esc(n.asset)}</li>`).join('')}</ul>` : '')
        + rows(fl.moves) + `<p class="fine">From the receipt: token Transfer events, wraps, the transaction's value${fl.internal_read ? ' and its internal ETH transfers' : ' (internal ETH transfers not read)'}.</p>`;
      return;
    }
    card.hidden = true;
  }

  // the permission request tab (request.js) shows a generated batch's review with the same cards
  window.RTR = {
    show(j) { R = j; ui.sel = null; ui.view = { k: 1, x: 0, y: 0 }; render(); },
    hide() { $('#out').hidden = true; },
    auth: () => AUTH, authHeaders, esc, short, gate: m => { ls('rtr_token', null); gate(m, true); },
  };
  start();
})();
