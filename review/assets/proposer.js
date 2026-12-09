/* Proposer Safe tab. Two ways in. From a JSON payload: a Safe Transaction Builder batch for A is built into A's SafeTx,
   simulated on Tenderly as A (POST /proposer/check with {build}), and the connected wallet (an owner of P) signs P's
   message for it, which the page POSTs from this browser to P's Messages on the Safe Queue Service. From P's
   message link: a SafeTx message signed by a proposer Safe P signed by a proposer Safe P (its link from Safe{Wallet}) goes to POST
   /proposer/check, which runs every check read-only and returns the proposal for the target Safe A. Only when every
   check passes does "Submit proposal" appear; the click sends the proposal to the service picked under "Send to"
   (the legacy Transaction Service path proven on 2026-11-10, or the Queue Service, where a Safe as delegate is not
   documented and untested), then reads the transaction back. Every Safe API call goes through our POST /safe, which forwards it unchanged with
   KPK's Safe API key (see sfetch); the server never originates one. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const api = () => window.RTR;
  const esc = s => api().esc(s);
  let R = null, busy = false, buildRevision = 0;

  const TIPS = {
    ppBatch: 'The Safe Transaction Builder JSON of the transaction(s) A should run, e.g. the file the Permissions builder downloads. Several calls become one MultiSendCallOnly call, as Safe{Wallet} does.',
    ppP: 'The proposer Safe: a delegate of A whose owner is your wallet. Empty: found among A\'s delegates.',
    ppA: 'The Safe whose queue gets the proposal. Empty: the JSON\'s meta.createdFromSafeAddress.',
    ppNonce: 'A\'s nonce for this transaction. Empty: the next free one (after anything already queued). A queued nonce makes this a competing transaction for that slot.',
    ppLink: 'In Safe{Wallet}, open the proposer Safe P, go to Messages and copy the link of the SafeTx message its owners signed. It looks like app.safe.global/transactions/msg?safe=eth:0x…&messageHash=0x…. A chain prefix and the hash (eth:0x…) also work.',
  };
  const msg = (t, cls) => { const m = $('#ppMsg'); m.textContent = t || ''; m.className = 'msg' + (cls ? ' ' + cls : ''); };
  const sleep = ms => new Promise(res => setTimeout(res, ms));

  // Every call to the Safe Transaction Service goes through sfetch, which sends it to our POST /safe: the server
  // forwards it unchanged with KPK's Safe API key (review/safeproxy.py; anonymous browser calls hit a per-second
  // limit, HTTP 429). The answer is the service's own status and body. Calls also go one at a time, GAP ms apart, and
  // a 429 is retried after a growing wait (Retry-After when the service gives one). A 429 means the service did not
  // take the request, so retrying a POST cannot post it twice. onWait(seconds, attempt, of) lets the caller say on
  // the page that it is waiting.
  const GAP = 500, WAITS = [2, 4, 8, 15, 30];
  let lane = Promise.resolve(), lastAt = 0;
  const viaServer = (url, opts) => fetch('safe', { method: 'POST', cache: 'no-store', headers: api().authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ method: (opts && opts.method) || 'GET', url, body: (opts && opts.body) || null }) });
  function sfetch(url, opts, onWait) {
    const run = async () => {
      for (let i = 0; ; i++) {
        const gap = lastAt + GAP - Date.now(); if (gap > 0) await sleep(gap);
        lastAt = Date.now();
        const r = await viaServer(url, opts);
        if (r.status === 401) { api().gate('The token is no longer accepted.'); throw new Error('The access token is no longer accepted: enter it again.'); }
        if (r.status !== 429 || i >= WAITS.length) return r;
        const ra = Number(r.headers.get('retry-after'));
        const s = ra > 0 && ra <= 120 ? ra : WAITS[i];
        if (onWait) onWait(s, i + 1, WAITS.length);
        await sleep(s * 1000);
      }
    };
    const p = lane.then(run, run);
    lane = p.catch(() => null);
    return p;
  }
  const waitNote = (el, what) => (s, k, n) => {
    if (el) el.innerHTML = `<div class="flag amber"><b>Waiting</b>The Safe API asked us to slow down (HTTP 429, too many requests per second). ${esc(what)} again in ${s} s (retry ${k} of ${n}). Nothing has been sent twice; keep this page open.</div>`;
  };

  function show(on) {
    $('#propCard').hidden = !on;
    if (on) { api().hide(); ($('#ppLinkBox').hidden ? $('#ppBatch') : $('#ppIn')).focus(); }
  }

  function tip(btn) {
    let t = $('#ppTip');
    if (!t) { t = document.createElement('div'); t.id = 'ppTip'; t.className = 'tip'; t.hidden = true; $('#propCard').appendChild(t); }
    if (!t.hidden && t.dataset.k === btn.dataset.tip) { t.hidden = true; return; }
    t.textContent = TIPS[btn.dataset.tip] || ''; t.dataset.k = btn.dataset.tip; t.hidden = false;
    const r = btn.getBoundingClientRect(), c = $('#propCard').getBoundingClientRect();
    t.style.left = Math.max(8, Math.min(r.left - c.left - 12, c.width - 330)) + 'px'; t.style.top = (r.bottom - c.top + 6) + 'px';
  }

  async function check() {
    if (busy) return;
    const input = $('#ppIn').value.trim();
    if (!input) return msg('Paste the message link from P.', 'err');
    busy = true; $('#ppGo').disabled = true; msg('Checking with the Safe API and the chain…', 'busy');
    try {
      const r = await fetch('proposer/check', { method: 'POST', headers: api().authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ input }) });
      if (r.status === 401) return api().gate('The token is no longer accepted.');
      const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status }));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      R = j; draw(); msg('');
      history.replaceState(null, '', '#prop=' + encodeURIComponent(input));
    } catch (e) { msg(String(e.message || e), 'err'); $('#ppOut').hidden = true; }
    finally { busy = false; $('#ppGo').disabled = false; }
  }

  const ICON = { pass: '✓', fail: '✗', warn: '!', info: 'i' };

  function curl() {
    return `curl -sS -X POST '${R.endpoint}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify(R.payload).replace(/'/g, "'\\''")}' -w '\\nHTTP %{http_code}\\n'`;
  }

  function draw() {
    const box = $('#ppOut'); box.hidden = false;
    const failed = R.checks.some(c => c.status === 'fail');
    const head = R.already ? ['muted', 'Already in A\'s queue: nothing to submit']
      : R.ready ? ['good', 'Every check passed: ready to submit'] : ['bad', 'Not ready: a check failed'];
    const h = [`<div class="rq-verdict ${head[0]}"><b>${esc(head[1])}</b></div>`];
    const facts = [];
    if (R.proposer) facts.push(['Proposer Safe (P)', `<span class="num">${esc(R.proposer)}</span>`]);
    if (R.target) facts.push(['Target Safe (A)', `<span class="num">${esc(R.target)}</span> · ${esc(R.chain_name)}`]);
    if (R.safeTxHash) facts.push(['safeTxHash', `<span class="num">${esc(R.safeTxHash)}</span>`]);
    facts.push(['P\'s message', `<span class="num">${esc(R.messageHash)}</span>`]);
    h.push(`<dl class="rq-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`);
    h.push(`<ol class="pp-checks">${R.checks.map(c => `<li class="pp-${c.status}"><span class="pp-ic">${ICON[c.status] || ''}</span><div><b>${esc(c.name)}</b><div class="fine">${esc(c.detail)}</div></div></li>`).join('')}</ol>`);
    if (R.already) {
      const a = R.already;
      h.push(`<p class="fine">Submitted ${esc(a.created || '')} · via <b>${esc(a.proposedVia || '?')}</b> · signed by <span class="num">${esc(a.proposedBy || '')}</span> · credited to <span class="num">${esc(a.proposer || '')}</span>${a.executed ? ' · executed' : ''}. <a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Open it in Safe{Wallet}</a></p>`);
    }
    if (R.payload && R.proposals) {
      h.push(`<div class="row"><label class="fine" for="ppVia">Send to</label><select id="ppVia">${Object.entries(R.proposals).map(([k, v]) => `<option value="${esc(k)}"${k === R.via ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>`);
      if (R.via === 'queue') h.push('<div class="flag amber"><b>Untested</b>The Queue Service documents delegate proposals by EOAs only. Whether it accepts a Safe (EIP-1271) delegate has not been tested live: a 422 here means it does not, and the Transaction Service path still works until Safe\'s cutover.</div>');
    }
    if (R.payload) {
      h.push(`<h4 class="rq-h4">Proposal <span class="fine">POST ${esc(R.endpoint)} · signature ${R.signature_bytes} bytes (P's signature wrapped as a contract signature)</span></h4>`);
      h.push(`<pre class="pp-json">${esc(JSON.stringify(R.payload, null, 2))}</pre>`);
      h.push(`<div class="row"><button class="btn${R.ready ? '' : ' ghost'}" id="ppSubmit" type="button" ${R.ready ? '' : 'disabled'}>Submit proposal</button>`
        + `<button class="btn ghost sm" id="ppCurl" type="button">Copy as curl</button><button class="btn ghost sm" id="ppJson" type="button">Copy JSON</button>`
        + `<span class="fine">${R.ready ? 'Sends this JSON, on your click, unchanged through our server (KPK\'s Safe API key) to the service picked above.' : failed ? 'Fix the failed check first.' : 'Already proposed.'}</span></div>`);
      h.push('<div id="ppSent"></div>');
    }
    box.innerHTML = h.join('');
    if (R.payload) {
      $('#ppCurl').onclick = () => navigator.clipboard.writeText(curl()).then(() => msg('curl copied'));
      $('#ppJson').onclick = () => navigator.clipboard.writeText(JSON.stringify(R.payload, null, 2)).then(() => msg('JSON copied'));
      $('#ppSubmit').onclick = submit;
      const v = $('#ppVia');
      if (v) v.onchange = () => { pickVia(v.value); draw(); };
    }
  }

  // the proposal for the service picked under "Send to" (R.proposals from /proposer/check)
  function pickVia(k) {
    const p = R && R.proposals && R.proposals[k]; if (!p) return;
    R.via = k; R.payload = p.payload; R.endpoint = p.endpoint; R.readback = p.readback;
  }

  async function submit() {
    if (!R || !R.ready || !R.payload) return;
    if (!confirm(`Submit this proposal to ${R.target}'s queue on ${R.chain_name}?\n\nsafeTxHash ${R.safeTxHash}\nproposed by P ${R.proposer}\nvia ${R.via === 'queue' ? 'the Safe Queue Service (untested for a Safe as delegate)' : 'the Safe Transaction Service (legacy)'}`)) return;
    const btn = $('#ppSubmit'); btn.disabled = true; btn.textContent = 'Submitting…';
    const out = $('#ppSent');
    try {
      // to the tx service through POST /safe (our token to us; KPK's Safe API key from there)
      const r = await sfetch(R.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(R.payload) }, waitNote(out, 'Submitting'));
      const body = await r.text();
      if (r.status !== 201) {
        const hint = r.status === 409 ? ' A transaction with this safeTxHash already exists.'
          : r.status === 422 && R.via === 'queue' ? ' The Queue Service refused it (signature, nonce or hash). If the signature is the cause, it does not accept a Safe as delegate: switch "Send to" to the Transaction Service while that still runs.' : '';
        out.innerHTML = `<div class="flag red"><b>HTTP ${r.status}</b>${esc(body.slice(0, 600) || 'no body')}${esc(hint)}</div>`;
        btn.disabled = false; btn.textContent = 'Submit proposal'; return;
      }
      out.innerHTML = '<div class="flag amber"><b>201</b>Accepted. Reading it back…</div>';
      let tx = null;
      for (let i = 0; i < 6 && !tx; i++) {
        await sleep(1500);
        const g = await sfetch(R.readback, null, waitNote(out, 'Reading it back')).catch(() => null);
        if (g && g.ok) tx = await g.json();
      }
      out.innerHTML = tx
        ? (() => {
            // Queue Service: proposedVia/proposedBy (trusted is gone); Transaction Service: proposedByDelegate/trusted
            const via = tx.proposedVia || (tx.proposedByDelegate ? 'DELEGATE' : '?');
            const by = tx.proposedBy || tx.proposedByDelegate || 'none';
            const good = via === 'DELEGATE' && String(by).toLowerCase() === String(R.proposer).toLowerCase();
            return `<div class="rq-verdict ${good ? 'good' : 'warn'}"><b>In A's queue</b><div>via <b>${esc(via)}</b> · signed by <span class="num">${esc(by)}</span> · credited to <span class="num">${esc(tx.proposer || '')}</span> · nonce ${esc(String(tx.nonce))}${tx.trusted !== undefined ? ` · trusted ${esc(String(tx.trusted))}` : ''}</div></div>`;
          })()
        : '<div class="flag amber"><b>201</b>Accepted, but it did not read back yet: check A\'s queue in Safe{Wallet}.</div>';
      btn.textContent = 'Submitted';
    } catch (e) {
      out.innerHTML = `<div class="flag red"><b>Error</b>${esc(String(e.message || e))}</div>`;
      btn.disabled = false; btn.textContent = 'Submit proposal';
    }
  }

  /* ------------------------------------------------------------------ from a JSON payload */
  // the wallet (Rabby or any injected one) is an owner of P: it signs P's message for A's SafeTx, nothing else
  let W = null, B = null;
  // wallets announce themselves (EIP-6963); the one picked next to Connect is used, else whoever took window.ethereum
  const WALLETS = [];
  window.addEventListener('eip6963:announceProvider', e => {
    const d = e.detail; if (!d || !d.provider || WALLETS.some(w => w.info.uuid === d.info.uuid)) return;
    WALLETS.push(d);
    const sel = $('#ppWalletPick'); if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = WALLETS.map((w, i) => `<option value="${i}">${String(w.info.name || 'wallet').replace(/[&<>"]/g, '')}</option>`).join('');
    sel.hidden = WALLETS.length < 2;
    if (cur) sel.value = cur;
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const eth = () => { const s = $('#ppWalletPick'); const i = s && s.value; return (i !== '' && i != null && WALLETS[+i]) ? WALLETS[+i].provider : window.ethereum; };
  const short = a => (api().short ? api().short(a) : a);
  const hexChain = c => '0x' + Number(c).toString(16);

  function walletLine() {
    $('#ppWallet').innerHTML = W ? `wallet <span class="num">${esc(W)}</span>` : (eth() ? '' : 'No wallet found in this browser: install or unlock a wallet (Rabby, Ambire…).');
    $('#ppConnect').textContent = W ? 'Wallet connected' : 'Connect wallet';
  }

  async function connect() {
    if (!eth()) { walletLine(); throw new Error('No wallet found in this browser: install or unlock a wallet, then reload.'); }
    const acc = await eth().request({ method: 'eth_requestAccounts' });
    W = (acc && acc[0]) || null; walletLine();
    return W;
  }

  async function build() {
    if (busy) return;
    B = null; $('#ppBuilt').hidden = true; $('#ppOut').hidden = true;
    const batch = $('#ppBatch').value.trim();
    if (!batch) return msg('Paste the Safe Transaction Builder JSON for A.', 'err');
    const nonce = $('#ppNonceMode').value === 'custom' ? $('#ppNonce').value.trim() : '';
    if ($('#ppNonceMode').value === 'custom' && (!/^(0|[1-9]\d*)$/.test(nonce) || !Number.isSafeInteger(Number(nonce)))) return msg('Enter a non-negative whole number for the Safe nonce.', 'err');
    const revision = buildRevision;
    busy = true; $('#ppBuild').disabled = true;
    try {
      if (!W) { msg('Connect your wallet (an owner of P)…', 'busy'); await connect(); }
      msg('Reading A, P and the queue, and simulating on Tenderly…', 'busy');
      const spec = { batch, owner: W, proposer: $('#ppP').value.trim(), safe: $('#ppA').value.trim(), nonce };
      const r = await fetch('proposer/check', { method: 'POST', headers: api().authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ input: JSON.stringify({ build: spec }) }) });
      if (r.status === 401) return api().gate('The token is no longer accepted.');
      const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status }));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      if (revision !== buildRevision) throw new Error('The proposal inputs changed while building. Build again.');
      if (nonce !== '' && j.nonce != null && String(j.nonce) !== nonce) throw new Error('The built transaction nonce does not match your selection. Nothing was signed.');
      B = j; $('#ppOut').hidden = true; drawBuilt(); msg('');
    } catch (e) { msg(String(e.message || e), 'err'); $('#ppBuilt').hidden = true; }
    finally { busy = false; $('#ppBuild').disabled = false; }
  }

  function simBlock(s) {
    if (!s) return '';
    const cls = s.ok ? 'good' : 'bad';
    const moves = (s.moves || []).filter(m => m.asset);
    return `<div class="pp-sim"><div class="rq-verdict ${cls}"><b>${s.ok ? 'Simulation: it executes' : 'Simulation: it would fail now'}</b>`
      + `<div>${esc(s.engine || '')}${s.gas ? ` · gas ${Number(s.gas).toLocaleString()}` : ''}${s.error ? ` · ${esc(s.error)}` : ''}</div>${!s.ok && s.why ? `<div>${esc(s.why)}</div>` : ''}</div>`
      + `<div class="fine">${esc(s.how || '')}${s.tried ? ` · ${esc(s.tried)}` : ''}</div>`
      + (s.url ? `<p><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">Open the simulation on Tenderly</a>${s.shared ? '' : ' <span class="fine">(needs a Tenderly login)</span>'}</p>` : '')
      + (moves.length ? `<table>${moves.slice(0, 30).map(m => `<tr><td>${esc(m.kind || '')}</td><td><b>${esc(m.amount || m.raw || '')} ${esc(m.asset)}</b>${m.usd ? ` <span class="fine">$${Number(m.usd).toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>` : ''}</td><td class="num">${esc(short(m.frm || ''))} → ${esc(short(m.to || ''))}</td></tr>`).join('')}</table>`
        : (s.engine === 'Tenderly' ? '<div class="fine">No asset changes.</div>' : ''))
      + '</div>';
  }
  function drawBuilt() {
    const box = $('#ppBuilt'); box.hidden = false;
    const failed = B.checks.some(c => c.status === 'fail');
    const m = B.message || {};
    const head = B.already ? ['muted', 'Already in A\'s queue: nothing to sign']
      : failed ? ['bad', 'Not ready: a check failed']
      : m.complete ? ['good', 'P\'s message is signed: continue to the proposal']
      : ['good', 'Built and simulated: sign it in your wallet'];
    const h = [`<div class="rq-verdict ${head[0]}"><b>${esc(head[1])}</b></div>`];
    const facts = [];
    facts.push(['Target Safe (A)', `<span class="num">${esc(B.target)}</span> · ${esc(B.chain_name)}`]);
    if (B.proposer) facts.push(['Proposer Safe (P)', `<span class="num">${esc(B.proposer)}</span>${B.threshold ? ` · ${B.threshold} signature${B.threshold === 1 ? '' : 's'} needed` : ''}`]);
    facts.push(['Your wallet', `<span class="num">${esc(W || B.owner)}</span>${isOwner(W) ? ' · an owner of P' : W ? ' · <b>not an owner of P</b>' : ''}`]);
    facts.push(['Batch', `${B.calls} call${B.calls === 1 ? '' : 's'}${B.batch_name ? ` · ${esc(B.batch_name)}` : ''}${B.nonce != null ? ` · nonce ${esc(String(B.nonce))}` : ''}`]);
    if (B.safeTxHash) facts.push(['safeTxHash (A)', `<span class="num">${esc(B.safeTxHash)}</span>`]);
    if (B.messageHash) facts.push(['P\'s message', `<span class="num">${esc(B.messageHash)}</span>${m.exists ? ` · <a href="${esc(m.link)}" target="_blank" rel="noopener noreferrer">open in Safe{Wallet}</a>` : ''}`]);
    h.push(`<dl class="rq-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`);
    h.push(`<ol class="pp-checks">${B.checks.map(c => `<li class="pp-${c.status}"><span class="pp-ic">${ICON[c.status] || ''}</span><div><b>${esc(c.name)}</b><div class="fine">${esc(c.detail)}</div></div></li>`).join('')}</ol>`);
    h.push(simBlock(B.simulation));
    const simFail = B.simulation && !B.simulation.ok;
    const hardFail = B.checks.some(c => c.status === 'fail' && c.id !== 6);
    if (B.toSign && !B.already && !hardFail) {
      if (m.complete) {
        h.push(`<div class="pp-sign"><button class="btn" id="ppNext" type="button">Continue to the proposal</button><span class="fine">P has its ${B.threshold} signature${B.threshold === 1 ? '' : 's'}. Runs the checks on P's signed message and shows <b>Submit proposal</b>.</span></div>`);
      } else {
        // P's message collects one signature per owner until P's threshold: this wallet, other accounts in the same
        // wallet (switch account), or the other owners on their own machines (this page or Safe{Wallet})
        const signed = (m.signed || []).map(x => x.toLowerCase());
        const need = Math.max(0, (B.threshold || 1) - signed.length);
        const me = (W || '').toLowerCase();
        const owners = B.owners_p || [];
        h.push(`<div class="pp-prog"><b>P's signatures: ${signed.length} of ${B.threshold || 1}</b>${need ? ` <span class="fine">· ${need} more needed</span>` : ''}<ul>`
          + owners.map(o => `<li class="${signed.includes(o.toLowerCase()) ? 'ok' : ''}"><span class="pp-ic">${signed.includes(o.toLowerCase()) ? '✓' : '·'}</span><span class="num">${esc(o)}</span>${o.toLowerCase() === me ? ' <span class="badge muted">this wallet</span>' : ''}${signed.includes(o.toLowerCase()) ? ' <span class="fine">signed</span>' : ''}</li>`).join('')
          + '</ul></div>');
        if (isOwner(W) && !signed.includes(me)) {
          h.push(`<div class="pp-sign"><button class="btn" id="ppSign" type="button" ${simFail ? 'disabled' : ''}>${m.exists ? 'Add this wallet\'s signature' : 'Sign in your wallet and send to P'}</button>`
            + (simFail ? '<label class="fine"><input type="checkbox" id="ppAnyway"> the simulation fails; sign anyway</label>' : '')
            + `<span class="fine">Your wallet signs P's message for this transaction (EIP-712, nothing is executed). The page sends it to P's Messages on the Safe Queue Service.</span></div>`);
        } else {
          h.push(`<div class="pp-sign"><button class="btn ghost" id="ppSwitch" type="button">Use another account</button><span class="fine">${signed.includes(me) ? 'This wallet has signed.' : 'This wallet is not an owner of P.'} Switch the wallet to another owner of P (the wallet asks which account), then sign here.</span></div>`);
        }
        if (m.exists) h.push(`<div class="pp-sign"><button class="btn ghost sm" id="ppCopy" type="button">Copy the link for the other owners</button><a href="${esc(m.link)}" target="_blank" rel="noopener noreferrer">P's message in Safe{Wallet}</a><span class="fine">Owners on other machines can sign it there (Messages tab of P). This page checks P every 15 seconds and moves on once it has ${B.threshold} signatures.</span></div>`);
      }
    }
    if (B.safeTx) h.push(`<details><summary class="fine">The SafeTx for A (what P's message is about)</summary><pre class="pp-json">${esc(JSON.stringify(B.safeTx, null, 2))}</pre></details>`);
    h.push('<div id="ppSigned"></div>');
    box.innerHTML = h.join('');
    const any = $('#ppAnyway'); if (any) any.onchange = () => { $('#ppSign').disabled = !any.checked; };
    if ($('#ppSign')) $('#ppSign').onclick = sign;
    if ($('#ppNext')) $('#ppNext').onclick = toProposal;
    if ($('#ppRe')) $('#ppRe').onclick = () => readBack(1);
    if ($('#ppSwitch')) $('#ppSwitch').onclick = switchAccount;
    if ($('#ppCopy')) $('#ppCopy').onclick = async () => {
      try { await navigator.clipboard.writeText(m.link); $('#ppCopy').textContent = 'Link copied'; } catch { prompt('Copy the link', m.link); }
    };
    poll();
  }

  function isOwner(a) { return !!a && (B && B.owners_p || []).some(o => o.toLowerCase() === a.toLowerCase()); }

  // while P's message waits for signatures, read it every 15 seconds; the page moves on by itself once it is complete
  // One timer at most: every call clears the previous one first (drawBuilt calls poll on each redraw). A tick is
  // skipped while a signature is being sent or another read is running, and while the tab is in the background.
  let pollTimer = null, signing = false, reading = false;
  function poll() {
    clearTimeout(pollTimer); pollTimer = null;
    const m = (B && B.message) || {};
    if (!B || !m.exists || m.complete || B.already || $('#ppBuilt').hidden) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (signing || reading || document.hidden) return poll();
      readBack(1, true).finally(() => { if (!pollTimer) poll(); });
    }, 15000);
  }

  async function switchAccount() {
    try {
      // asks the wallet to pick an account again (Rabby and MetaMask show their account list)
      await eth().request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }).catch(() => null);
      await connect();
      drawBuilt();
      if (!isOwner(W)) msg(`${W} is not an owner of P: pick one of P's owners in the wallet.`, 'err'); else msg('');
    } catch (e) { msg(String(e.message || e), 'err'); }
  }

  function toProposal() {
    $('#ppIn').value = B.messageInput;
    $('#ppOut').hidden = false;
    check().then(() => { const o = $('#ppOut'); if (!o.hidden) o.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  }

  async function readBack(tries, quiet) {
    const out = $('#ppSigned');
    const before = JSON.stringify(((B.message || {}).signed || []).map(x => x.toLowerCase()).sort());
    let j = null;
    reading = true;
    try {
      for (let i = 0; i < tries; i++) {
        if (i) await sleep(2000);
        const g = await sfetch(B.messageReadback, null, quiet ? null : waitNote(out, 'Reading P\'s message')).catch(() => null);
        if (g && g.ok) { j = await g.json(); if (j.preparedSignature && (j.confirmations || []).length >= (B.threshold || 1)) break; }
      }
    } finally { reading = false; }
    if (!j) { if (!quiet) out.innerHTML = '<div class="flag amber"><b>Sent</b>It did not read back yet: open P\'s Messages in Safe{Wallet}, or click Read it again.</div>'; return; }
    const signed = (j.confirmations || []).map(c => c.owner);
    const complete = !!j.preparedSignature && signed.length >= (B.threshold || 1);
    if (quiet && JSON.stringify(signed.map(x => x.toLowerCase()).sort()) === before && !complete) return;
    B.message = Object.assign({}, B.message, { exists: true, signed, mine: signed.some(o => o.toLowerCase() === (W || B.owner).toLowerCase()), complete });
    drawBuilt();
    if (complete) toProposal();
  }

  async function sign() {
    if (!B || !B.toSign) return;
    const btn = $('#ppSign'); btn.disabled = true; btn.textContent = 'Waiting for the wallet…';
    const out = $('#ppSigned');
    signing = true; ['#ppNonceMode', '#ppNonce', '#ppBatch', '#ppP', '#ppA', '#ppFile'].forEach(id => $(id).disabled = true); clearTimeout(pollTimer); pollTimer = null;
    try {
      const acc = await connect();
      if (!isOwner(acc)) throw new Error(`The wallet is now ${acc}, which is not an owner of P. Switch to one of P's owners.`);
      const cur = await eth().request({ method: 'eth_chainId' });
      if (parseInt(cur, 16) !== Number(B.chain)) {
        await eth().request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexChain(B.chain) }] });
      }
      const sig = await eth().request({ method: 'eth_signTypedData_v4', params: [acc, JSON.stringify(B.toSign)] });
      btn.textContent = 'Sending to P…';
      // to the Queue Service through POST /safe. Only a 404 means P has no message yet: any other
      // failure (a 429 above all) must not be taken as "first signature", which would POST to the wrong endpoint.
      const now = await sfetch(B.messageReadback, null, waitNote(out, 'Checking P\'s message'));
      let first;
      if (now.status === 404) first = true;
      else if (now.ok) {
        first = false;
        const j = await now.json();
        if ((j.confirmations || []).some(c => c.owner.toLowerCase() === acc.toLowerCase())) { signing = false; await readBack(1); return; }
      } else {
        const t = await now.text().catch(() => '');
        out.innerHTML = `<div class="flag red"><b>HTTP ${now.status}</b>Could not read P's message before sending, so nothing was sent. ${esc(t.slice(0, 400))}</div>`;
        btn.disabled = false; btn.textContent = 'Try again'; return;
      }
      btn.textContent = 'Sending to P…';
      // Queue Service bodies: create {chainId, message, signatures: [sig]}; add {signatures: [sig]}
      const post = (isFirst) => sfetch(isFirst ? B.messageEndpoint : B.signatureEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isFirst ? { chainId: Number(B.chain), message: B.safeTx, signatures: [sig], originName: 'roles-tx-review' } : { signatures: [sig] }) }, waitNote(out, 'Sending this wallet\'s signature'));
      let r = await post(first);
      // 409 on create: someone created P's message meanwhile, so add the signature to it; 409 on add: already signed
      if (r.status === 409 && first) r = await post(false);
      if (r.status === 409) { signing = false; await readBack(1); return; }
      const body = await r.text();
      if (r.status !== 201 && r.status !== 200) {
        out.innerHTML = `<div class="flag red"><b>HTTP ${r.status}</b>${esc(body.slice(0, 600) || 'no body')}${r.status === 429 ? ' The service kept refusing after several waits: wait a minute, then click Try again (your wallet signs again; nothing was sent).' : ''}</div>`;
        btn.disabled = false; btn.textContent = 'Try again'; return;
      }
      out.innerHTML = '<div class="flag amber"><b>Signed</b>Sent to P. Reading it back…</div>';
      signing = false;
      await readBack(6);
    } catch (e) {
      out.innerHTML = `<div class="flag red"><b>${e && e.code ? 'Wallet' : 'Error'}</b>${esc(String((e && (e.message || e.reason)) || e))}</div>`;
      btn.disabled = false; btn.textContent = B.message.exists ? 'Add this wallet\'s signature' : 'Sign in your wallet and send to P';
    } finally {
      signing = false; ['#ppNonceMode', '#ppNonce', '#ppBatch', '#ppP', '#ppA', '#ppFile'].forEach(id => $(id).disabled = false); if (!pollTimer) poll();
    }
  }

  function mode(m) {
    $$('[data-ppmode]').forEach(b => b.classList.toggle('on', b.dataset.ppmode === m));
    $('#ppJsonBox').hidden = m !== 'json'; $('#ppLinkBox').hidden = m !== 'link';
    $('#ppOut').hidden = true;
    $('#ppBuilt').hidden = m !== 'json' || !B;
    (m === 'json' ? $('#ppBatch') : $('#ppIn')).focus();
  }

  function init() {
    $$('[data-tab]').forEach(b => b.addEventListener('click', () => {
      $$('[data-tab]').forEach(x => x.classList.toggle('on', x === b));
      if (b.dataset.tab === 'proposer') { $('#inCard').hidden = true; $('#reqCard').hidden = true; }
      show(b.dataset.tab === 'proposer');
    }));
    function nonceChanged() {
      buildRevision++;
      const custom = $('#ppNonceMode').value === 'custom';
      $('#ppNonce').hidden = !custom;
      $('#ppNonceHint').textContent = custom ? 'An existing proposal at this nonce will compete with the new one. Changing the nonce requires new signatures.' : 'The next free nonce follows the existing queue.';
      if (B) { clearTimeout(pollTimer); pollTimer = null; B = null; $('#ppBuilt').hidden = true; $('#ppOut').hidden = true; msg('Nonce changed. Build and simulate again before signing.', 'err'); }
    }
    function payloadChanged() {
      buildRevision++;
      if (B) { clearTimeout(pollTimer); pollTimer = null; B = null; }
      $('#ppBuilt').hidden = true; $('#ppOut').hidden = true;
    }
    ['#ppBatch', '#ppP', '#ppA'].forEach(id => $(id).addEventListener('input', payloadChanged));
    $('#ppNonceMode').addEventListener('change', nonceChanged);
    $('#ppNonce').addEventListener('input', nonceChanged);
    $('#ppGo').onclick = check;
    $('#ppBuild').onclick = build;
    // a Transaction Builder file (e.g. the Permissions builder's download) fills the box; dropping it on the box works too
    // read a file two ways (File.text, then FileReader), and say what happened at every step: a read that fails
    // (an online-only OneDrive file, a file the browser blocks) used to fail silently
    const readFile = (f) => (f.text ? f.text() : Promise.reject(new Error('no File.text'))).catch(() => new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || ''));
      r.onerror = () => rej(r.error || new Error('the browser could not read the file'));
      r.readAsText(f);
    }));
    const load = async (f) => {
      if (!f) { msg('No file was chosen.', 'err'); return; }
      $('#ppFileName').textContent = `Reading ${f.name}…`;
      try {
        if (f.size > 5 * 1024 * 1024) throw new Error(`${f.name} is ${(f.size / 1048576).toFixed(1)} MB; the limit is 5 MB`);
        const text = await readFile(f);
        if (!text.trim()) throw new Error(`${f.name} is empty${f.size ? ' or could not be read (if it lives in OneDrive, make it available offline first)' : ''}`);
        let j;
        try { j = JSON.parse(text); } catch (e) { throw new Error(`${f.name} is not valid JSON (${e.message})`); }
        $('#ppBatch').value = text; payloadChanged();
        const n = Array.isArray(j.transactions) ? ` · ${j.transactions.length} call${j.transactions.length === 1 ? '' : 's'}` : ' · no "transactions" list: is this a Transaction Builder file?';
        $('#ppFileName').textContent = `${f.name}${n}`;
        msg('');
      } catch (e) {
        $('#ppFileName').textContent = `Could not load the file: ${e.message || e}`;   // next to the button, where the eye is
        msg(`Could not load the file: ${e.message || e}`, 'err');
        console.error('proposer upload', e);
      }
    };
    $('#ppFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; load(f).finally(() => { e.target.value = ''; }); });
    $('#ppBatch').addEventListener('dragover', (e) => e.preventDefault());
    $('#ppBatch').addEventListener('drop', (e) => { e.preventDefault(); load(e.dataTransfer.files[0]); });
    $('#ppConnect').onclick = () => connect().catch(e => msg(String(e.message || e), 'err'));
    $$('[data-ppmode]').forEach(b => b.onclick = () => mode(b.dataset.ppmode));
    if (eth() && eth().on) eth().on('accountsChanged', a => { W = (a && a[0]) || null; walletLine(); if (B && !$('#ppBuilt').hidden) drawBuilt(); });
    walletLine();
    $('#ppIn').addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
    $('#ppHelpBtn').onclick = () => { $('#ppHelp').hidden = !$('#ppHelp').hidden; };
    $$('#propCard button.i').forEach(b => b.onclick = e => { e.stopPropagation(); tip(b); });
    document.addEventListener('click', e => { const t = $('#ppTip'); if (t && !e.target.closest('#ppTip')) t.hidden = true; });
    const q = new URLSearchParams(location.hash.slice(1));
    if (q.get('prop')) { $('[data-tab=proposer]').click(); mode('link'); $('#ppIn').value = q.get('prop'); check(); }
  }

  // after the token gate opens the page (window.RTR exists once app.js has run)
  const wait = setInterval(() => { if (window.RTR && window.RTR.auth && window.RTR.auth()) { clearInterval(wait); init(); } }, 200);
})();
