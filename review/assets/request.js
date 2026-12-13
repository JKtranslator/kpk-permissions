/* Permissions builder tab. Two modes:
     - change a role: new permissions on a role of an existing Roles modifier;
     - new modifier from zero: deploy a Roles modifier on a Safe, with its roles, as one batch the Safe signs.
   The person writes what the role needs; "Prepare" drafts actions (the AI, token names resolved on the server);
   each action shows as a sentence, with its raw fields behind "edit". POST /request builds, reviews and fork-tests;
   GET /request/<id> follows it; the result has its own link (#req=<id>). Read-only: nothing here signs or sends. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const api = () => window.RTR;
  const esc = s => api().esc(s);
  const short = a => api().short(a);
  let CAT = {}, CLIENTS = [], POLL = null, CUR = null, MODE = 'role';
  let ACTIONS = [];                                     // change-a-role mode
  let SUBACTS = [];                                     // sub-roles mode
  const SUB = { info: null, sub: null, chain: null };
  const SETUP = { roles: [{ name: 'MANAGER', members: '', actions: [] }], sel: 0 };
  const NAMES = {};                                     // address -> contract name (from /abi)

  const TIPS = {
    size: 'Bytes of calldata per kind of call. New permissions are sent once. A function already in the role whose condition changes is sent again whole: Roles v2 has no call to add one value to a condition, so one new spender or token re-sends every existing one. Condition nodes = the size of that condition before and after.',
    client: 'A client Roles modifier from the KPK registry. Picking one fills in the chain and the modifier address.',
    chain: 'The network the modifier lives on (and where the fork test runs).',
    role: 'The role whose permissions change. MANAGER is what the Manager Safe and the proposer bot act under. Sub-roles such as HARVESTER live on the Sub modifier.',
    modifier: 'The Zodiac Roles Modifier contract. Its owner signs the change: usually the client Safe, or the KPK Manager Safe for a Sub modifier. The result names the owner.',
    safe: 'The Safe the new modifier acts for (its avatar). The whole setup (deploy, permissions, enable) is one batch this Safe signs.',
    finalOwner: 'Who may change the modifier after the setup. Empty = the Safe itself (the usual choice for a client Main modifier). For a Sub modifier, the KPK Manager Safe. Ownership moves last.',
    roles: 'Each role is a set of permissions and the addresses allowed to use it. Pick a role to edit its permissions in step 2 and 3.',
    roleName: 'Up to 31 letters, digits, _ or -, e.g. MANAGER, HARVESTER, DISASSEMBLER.',
    roleMembers: 'Who acts under this role: put the Manager Safe address here (the Safe whose signers will run the allowed calls), or a bot. Comma separated. Not the Safe above: that one holds the funds and signs this batch. Not the Final owner: that one can change the modifier later. Empty is fine: the role is built and nobody can use it until a member is added.',
    text: 'Plain words, with token or vault names (USDC, syrupUSDT, Fluid fUSDC). "Prepare" turns it into permissions you check in step 3. Anything it cannot place (a router address it does not know) comes back as a question.',
    manual: 'Build a permission without the AI: a vault, an approval, a transfer, any function with a rule per parameter, or a defi-kit protocol action.',
    precedent: 'Copy an entry KPK already ships for another client, from karpatkey/client-configs: the same targets, functions and conditions, compiled by that repo. Entries that name another client’s own addresses are left out.',
    members: 'Addresses to add to this role (a Safe or a bot). Adding one assigns the role; nothing is removed.',
    title: 'The batch name shown in the Safe Transaction Builder, and in the recent requests list.',
    vault: 'The ERC-4626 vault, which is also its share token.',
    asset: 'The token the vault takes. It is approved to the vault only. Leave empty when that approval already exists.',
    deposit: 'Allow deposit and mint. The shares always go to the Safe.',
    withdraw: 'Allow withdraw and redeem. Assets always go back to the Safe, from the Safe.',
    token: 'The token contract.',
    spender: 'The only contract allowed to pull the token (a vault, a router, a market). Any amount.',
    to: 'The only addresses the token may be sent to. Comma separated.',
    target: 'The contract to call.',
    signature: 'The function and its parameter types, e.g. deposit(uint256,address). Use the contract\'s verified code on the explorer.',
    params: 'One rule per parameter, in order: "any", "avatar" (must be the Safe), {"eq": value}, {"oneOf": [..]}, {"gte": n}, {"lte": n}. Example: ["any", "avatar"].',
    send: 'Lets the call carry ETH. Switched on by itself when the function is payable (StakeWise or Lido deposits). Leave it alone otherwise.',
    delegatecall: 'Runs the contract\'s code inside the Safe, with full control of it. Almost never right: only signing libraries such as CoW\'s order signer need it, and the CoW action sets it itself.',
    subClient: 'The client whose Main modifier the sub-roles sit under. The page reads the setup on chain and lists every Sub modifier enabled on the Main.',
    subMain: 'The client\'s Main Roles modifier (the one enabled on the client Safe). Its MANAGER role is the ceiling: a sub-role can never do more than MANAGER.',
    subRole: 'HARVESTER claims rewards (and may sell them). EXIT unwinds positions back into the Safe: withdraw, redeem, unstake, claim queued exits, sell to the target asset. Pick Other for a new name.',
    subMembers: 'The address that sends the agent\'s transactions (its executor EOA, or the Safe it proposes into). Not the Manager Safe signers: they only sign this batch. Can be added later.',
    subPick: 'The Sub modifier that will hold the role. Usually one per client; it is owned by the KPK Manager Safe, so KPK signs, not the client.',
    circle: 'Checks the request as a whole: each CoW swap has the reverse route, each contract the role can enter also has an exit (withdraw, redeem, unstake), and each deposit has an approval that lets that contract pull the token. defi-kit protocol actions already include their exit and approval; templates and single functions may not. At build time the role\'s current permissions count too.',
    routes: 'One step: a single call returns the asset to the Safe (vault withdraw or redeem, lending withdraw, LP removal); lending exits still depend on free liquidity. Two steps: a first call starts a cooldown or queue (Umbrella and stkGHO cooldown, Lido and ether.fi queues, StakeWise exit queue, Ethena cooldown, bridge proofs) and a second call collects after the wait. An EXIT agent needs both steps and has to come back after the wait.',
    copy: 'Lists every function MANAGER has on the Main, read from the chain, sorted by what it does. Tick what the sub-role needs (Select all exits for an EXIT role) and add it: each one is copied with its exact conditions, so it is inside MANAGER by construction and needs no client signature.',
    defikit: 'A defi-kit action: KPK\'s maintained permission set for this protocol (the same one client-configs uses).',
  };

  async function get(url) {
    const r = await fetch(url, { cache: 'no-store', headers: api().authHeaders() });
    if (r.status === 401) { api().gate('The token is no longer accepted.'); throw new Error('token refused'); }
    const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status }));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    return j;
  }
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: api().authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status }));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    return j;
  }
  const msg = (t, cls) => { const m = $('#rqMsg'); m.textContent = t || ''; m.className = 'msg' + (cls ? ' ' + cls : ''); };
  const chainId = () => MODE === 'sub' ? String(SUB.chain || $('#rqChain').value) : (MODE === 'setup' ? $('#rqChainS') : $('#rqChain')).value;
  const acts = () => (MODE === 'setup' ? SETUP.roles[SETUP.sel].actions : MODE === 'sub' ? SUBACTS : ACTIONS);
  const subRole = () => $('#rqSubRole').value || $('#rqSubRoleOther').value.trim();

  /* ------------------------------------------------------------------ info popovers */
  function tipFor(btn) {
    const tip = $('#tip'), key = btn.dataset.tip;
    if (!tip.hidden && tip.dataset.for === key + btn.dataset.n) { tip.hidden = true; return; }
    tip.textContent = TIPS[key] || key;
    tip.dataset.for = key + btn.dataset.n;
    tip.hidden = false;
    const r = btn.getBoundingClientRect(), card = $('#reqCard').getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(r.left - card.left - 12, card.width - 320)) + 'px';
    tip.style.top = (r.bottom - card.top + 6) + 'px';
  }
  let tipN = 0;
  function wireTips(root = document) { $$('button.i', root).forEach(b => { if (!b.dataset.n) b.dataset.n = String(tipN++); b.onclick = e => { e.preventDefault(); e.stopPropagation(); tipFor(b); }; }); }
  document.addEventListener('click', e => { if (!e.target.closest('.tip')) { const t = $('#tip'); if (t) t.hidden = true; } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const t = $('#tip'); if (t) t.hidden = true; } });

  /* ------------------------------------------------------------------ names */
  async function nameOf(addr) {
    const a = String(addr || '').toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(a)) return null;
    if (a in NAMES) return NAMES[a];
    NAMES[a] = null;
    try {
      const j = await get(`request/name/${chainId()}/${a}`);
      const generic = /^(BeaconProxy|TransparentUpgradeableProxy|ERC1967Proxy|Proxy|InitializableImmutableAdminUpgradeabilityProxy)$/;
      NAMES[a] = j.symbol || (j.name && !generic.test(j.name) ? j.name : null);
    } catch (e) { }
    return NAMES[a];
  }
  const nm = a => { const n = NAMES[String(a || '').toLowerCase()]; return n ? `<b>${esc(n)}</b> <span class="num fine">${esc(short(a))}</span>` : `<span class="num">${esc(short(a) || a)}</span>`; };
  function addrsIn(a) { const out = new Set(); JSON.stringify(a).replace(/0x[0-9a-fA-F]{40}/g, m => out.add(m.toLowerCase())); return [...out]; }

  /* ------------------------------------------------------------------ why the batch is this size */
  const KB = b => b >= 1024 ? `${(b / 1024).toFixed(b >= 10240 ? 0 : 1)} KB` : `${b} B`;
  const SIZE_LABEL = { new: 'New permissions', resent: 'Sent again whole (condition changed)', removed: 'Removals', members: 'Members', other: 'Other' };
  // the fuzz block: variants of each requested call through Roles, what Roles allowed, what moved when run (engine/src/fuzz.mjs)
  const INVARIANT = { 1: 'Funds out', 2: 'Approval out', 3: 'Open recipient', 4: 'Control', 5: 'ETH or delegatecall' };
  function fuzzHtml(fz) {
    if (!fz) return '';
    if (fz.fatal) return `<div class="flag amber"><b>Fuzz test</b>could not run: ${esc(fz.fatal)}</div>`;
    const red = (fz.findings || []).filter(f => f.level === 'red'), amber = (fz.lint || []).filter(l => l.level === 'amber');
    const h = [`<h4 class="rq-h4">Fuzz test</h4><div class="rq-stats"><div><b>${fz.tried}</b><span>calls tried</span></div><div><b>${fz.allowed}</b><span>allowed by Roles</span></div>`
      + `<div class="${red.length ? 'bad' : ''}"><b>${red.length}</b><span>findings</span></div><div><b>${fz.effectRuns || 0}</b><span>runs traced</span></div><div><b>${(fz.functions || []).length}</b><span>functions</span></div><div><b>${fz.seconds}s</b><span>time</span></div></div>`];
    if (fz.cut) h.push(`<p class="fine">The time budget ran out before every variant was tried: the counts above are what was covered.</p>`);
    if (!red.length) h.push(`<ul class="rq-checks"><li class="ok">✓ No way found to move funds or control out of the Safe with these permissions</li></ul>`);
    red.forEach(f => h.push(`<div class="flag red"><b>${esc(INVARIANT[f.invariant] || 'Finding')}</b><code>${esc(f.function)}</code> on ${nm(f.target)}: ${esc(f.text)}<br><span class="fine">variant: ${esc(f.case)}</span>`
      + (f.cast ? `<details class="rq-cast"><summary class="fine">Reproduce with cast</summary><pre>${esc(f.cast)}</pre></details>` : '') + `</div>`));
    amber.forEach(l => h.push(`<div class="flag amber"><b>Condition</b><code>${esc(l.function)}</code> on ${nm(l.target)}: ${esc(l.text)}</div>`));
    if ((fz.open || []).length) h.push(`<p class="fine">Any address accepted (not a recipient or spender, so not a finding): ${fz.open.map(o => `<code>${esc(o.function.split('(')[0])}</code> ${esc(o.arg)}`).join(', ')}.</p>`);
    if ((fz.functions || []).length) h.push(`<details class="rq-probe"><summary><span class="fine">Per function</span></summary><table><tbody>${fz.functions.map(f => `<tr><td><code>${esc(f.function)}</code></td><td>${nm(f.target)}</td><td class="fine">${f.skipped ? esc(f.skipped) : `${f.tried} tried, ${f.allowed} allowed`}${f.cases > f.tried ? ` (of ${f.cases})` : ''}</td></tr>`).join('')}</tbody></table></details>`);
    h.push(`<p class="fine">Each requested call is varied one thing at a time (outside recipients and spenders, edge amounts, array lengths, another call shape's value, malformed calldata) and sent through the role. Every variant Roles allows is run on the fork and traced: tokens, ETH or approvals reaching an address the fuzzer put in, or changes to the Safe's owners, modules or guard, are findings. A finding means the request is not ready.</p>`);
    return h.join('');
  }

  function sizeHtml(z) {
    const order = ['new', 'resent', 'removed', 'members', 'other'].filter(k => z.groups[k]);
    const bar = order.map(k => `<span class="rq-sz-${k}" style="width:${Math.max(1, 100 * z.groups[k].bytes / z.total).toFixed(1)}%"></span>`).join('');
    const legend = order.map(k => `<li><span class="rq-sz-dot rq-sz-${k}"></span>${SIZE_LABEL[k]}: <b>${z.groups[k].calls}</b> call${z.groups[k].calls === 1 ? '' : 's'}, ${KB(z.groups[k].bytes)} (${Math.round(100 * z.groups[k].bytes / z.total)}%)</li>`).join('');
    const rs = z.resent || [];
    const table = rs.length ? `<table class="rq-sz-t"><thead><tr><th>Sent again whole</th><th>Size</th><th>Condition nodes</th></tr></thead><tbody>${rs.map(r =>
      `<tr><td><b>${esc(r.function)}</b> on ${esc(r.target_name || short(r.target))} <span class="num fine">${esc(short(r.target))}</span></td><td class="num">${KB(r.bytes)}</td><td class="num">${r.nodes_before ?? '?'} → ${r.nodes_after ?? '?'}</td></tr>`).join('')}</tbody></table>` : '';
    const why = (z.groups.resent || {}).bytes
      ? `<p class="fine">Only what changes is sent: nothing the role already holds goes again unless its function changes. But Roles has no call to add one value to a condition: changing a function (one more spender on an approval, one more token in CoW's lists) replaces its whole condition, so everything it already allows is sent again with the new part. The CoW order signer is usually the largest because its token lists grow with every PUR. Grouping list additions into fewer PURs keeps payloads smaller.</p>`
      : `<p class="fine">Only what changes is sent; no existing function had to be sent again.</p>`;
    return `<details class="rq-size"${(z.groups.resent || {}).bytes > z.total / 3 ? ' open' : ''}><summary><b>Why this size</b> <span class="fine">${z.calls} calls · ${KB(z.total)} of calldata${(z.groups.resent || {}).bytes ? ` · ${Math.round(100 * z.groups.resent.bytes / z.total)}% re-sends existing conditions` : ''}</span> <button class="i" type="button" data-tip="size">i</button></summary>`
      + `<div class="rq-sz-bar">${bar}</div><ul class="rq-sz-legend">${legend}</ul>${table}${why}</details>`;
  }

  /* ------------------------------------------------------------------ an action in words */
  const RULE = v => v == null || v === 'any' || v === '' ? 'any value' : v === 'avatar' || v?.avatar ? 'must be the Safe'
    : v.eq !== undefined ? (v.eq === 'avatar' ? 'must be the Safe' : `must be ${/^0x[0-9a-fA-F]{40}$/.test(v.eq) ? nm(v.eq) : esc(v.eq)}`)
      : v.oneOf ? `one of ${v.oneOf.map(x => x === 'avatar' ? 'the Safe' : /^0x[0-9a-fA-F]{40}$/.test(x) ? nm(x) : esc(x)).join(', ')}`
        : v.gte !== undefined ? `at least ${esc(v.gte)}` : v.lte !== undefined ? `at most ${esc(v.lte)}` : esc(JSON.stringify(v));
  const list = xs => [].concat(xs || []).map(x => x === 'ETH' ? '<b>ETH</b>' : /^0x[0-9a-fA-F]{40}$/.test(x) ? nm(x) : esc(x)).join(', ');

  // where a permission was copied from: the client roles that ship it, and the entry's code
  function precLine(s) {
    if (!s || !s.code) return '';
    const who = (s.used_by || []).slice(0, 3).join(', ') + (s.used_count > 3 ? ` and ${s.used_count - 3} more` : '');
    return `Copied from client-configs: ${esc(who)}. <details class="rq-copied"><summary>show the entry</summary><pre class="rq-code">${esc(s.code)}</pre></details>`;
  }
  function wordsOf(a) {
    const w = words(a);
    if (a.precedent && a.kind !== 'precedent') { w.lines = [...w.lines, precLine(a.precedent)]; w.badges = [...(w.badges || []), ['muted', 'client-configs']]; }
    return w;
  }
  function words(a) {
    const p = a.params || {};
    if (a.kind === 'template' && a.template === 'erc4626') {
      const what = [p.deposit !== false && 'deposit', p.withdraw !== false && 'withdraw'].filter(Boolean).join(' and ');
      return { title: `Vault ${what}`, lines: [`Vault ${nm(p.vault)}: ${p.deposit !== false ? 'deposit and mint, shares to the Safe only' : ''}${p.deposit !== false && p.withdraw !== false ? '; ' : ''}${p.withdraw !== false ? 'withdraw and redeem, back to the Safe only' : ''}.`,
        p.asset ? `Approve ${nm(p.asset)} to this vault only.` : 'No approval added (the vault\'s token is assumed approved already).'] };
    }
    if (a.kind === 'template' && a.template === 'erc20_approve') return { title: 'Approval', lines: [`Approve ${nm(p.token)}, any amount, to ${nm(p.spender)} only.`] };
    if (a.kind === 'template' && a.template === 'erc20_transfer') return { title: 'Transfer', lines: [`Send ${nm(p.token)} only to ${list(p.to)}.`] };
    if (a.kind === 'template' && a.template === 'function') {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\((.*)\)\s*$/.exec(p.signature || '');
      const types = m ? m[2].split(',').filter(Boolean) : [];
      const rules = (p.params || []);
      const args = types.map((t, i) => `${esc(t)}: ${RULE(rules[i])}`);
      return { title: `Call ${esc(m ? m[1] : p.signature || '?')}`, lines: [`On ${nm(p.target)}: <code>${esc(p.signature || '')}</code>${args.length ? ' with ' + args.join('; ') : ''}.`],
        badges: [p.send && ['warn', 'carries ETH'], p.delegatecall && ['bad', 'delegatecall']].filter(Boolean) };
    }
    if (a.kind === 'precedent') {
      const s = a.precedent || {};
      return { title: esc(s.comment || 'Copied from client-configs'), lines: [`${s.functions || '?'} function${s.functions === 1 ? '' : 's'} on ${s.targets || '?'} contract${s.targets === 1 ? '' : 's'}, exactly as KPK ships it (targets, functions and conditions compiled from client-configs).`, precLine(s)],
        badges: [['muted', 'client-configs']] };
    }
    if (a.kind === 'copy') {
      const items = a.items || [];
      const byKind = {}; items.forEach(x => byKind[x.kind] = (byKind[x.kind] || 0) + 1);
      const contracts = new Set(items.map(x => x.target)).size;
      return { title: `Copied from ${esc(a.from || 'MANAGER')}: ${items.length} function${items.length === 1 ? '' : 's'} on ${contracts} contract${contracts === 1 ? '' : 's'}`,
        lines: [Object.entries(byKind).map(([k, n]) => `${n} ${esc(k)}`).join(' · ') + ', with the same conditions as on the Main.',
          (() => { const one = items.filter(x => x.route === 'atomic').length, two = items.filter(x => x.route && x.route !== 'atomic').length;
            return one || two ? `Exits: <b>${one}</b> in one step, <b>${two}</b> part of a two-step route (cooldown or queue).` : ''; })(),
          `<details class="rq-copied"><summary>show the list</summary><ul>${items.map(x => `<li><code>${esc(x.function)}</code> on <b>${esc(x.target_name || short(x.target))}</b> <span class="num fine">${esc(short(x.target))}</span>${x.route ? ` <span class="badge route-${esc(x.route)}">${esc(ROUTE_WORD[x.route] || x.route)}</span>` : ''}${x.route && x.route !== 'atomic' && x.wait ? `<div class="fine rq-wait">${esc(x.wait)}</div>` : ''}${x.words && x.words.length ? `<div class="fine">${x.words.slice(0, 3).map(esc).join('; ')}</div>` : ''}</li>`).join('')}</ul></details>`],
        badges: [['muted', 'from chain']] };
    }
    if (a.kind === 'remove') {
      const what = p.protocol ? `every ${esc(p.protocol)} permission` : p.selector ? `function ${esc(p.selector)} on ${nm(p.target)}` : `every permission on ${nm(p.target)}`;
      return { title: `Remove · ${p.protocol ? esc(p.protocol) : nm(p.target)}`, lines: [`Takes away ${what} from the role.`,
        p.protocol || !p.selector ? 'Approvals to the removed contracts go too; an approval that also names other spenders keeps them.' : '',
        'The fork test checks each removed call is refused after the change.'], badges: [['bad', 'removal']] };
    }
    if (a.kind === 'defikit' && a.protocol === 'cowswap') {
      return { title: 'CoW swaps', lines: [`Sell ${list(p.sell)}`, `for ${list(p.buy || p.sell)}`, 'Orders signed through CoW\'s order signer; proceeds to the Safe.'], badges: [['muted', 'defi-kit']] };
    }
    if (a.kind === 'defikit') {
      const ls = Object.entries(p).map(([k, v]) => `${esc(k)}: ${Array.isArray(v) ? list(v) : esc(JSON.stringify(v))}`);
      return { title: `${esc(a.protocol)} · ${esc(a.action)}`, lines: ls.length ? ls : ['Defaults of this defi-kit action.'], badges: [['muted', 'defi-kit']] };
    }
    return { title: esc(a.kind), lines: [esc(JSON.stringify(a))] };
  }

  /* ------------------------------------------------------------------ catalog and editors */
  async function catalog() {
    const ch = chainId();
    if (!CAT[ch]) { try { CAT[ch] = await get('request/catalog/' + ch); } catch (e) { CAT[ch] = { protocols: {}, templates: {}, error: e.message }; } }
    const c = CAT[ch];
    const opts = [['template:erc4626', 'ERC-4626 vault (deposit and withdraw to the Safe)'], ['template:erc20_approve', 'Approve a token to one spender'], ['template:erc20_transfer', 'Transfer a token to fixed addresses'], ['template:function', 'Any function, a rule per parameter']];
    for (const [p, as] of Object.entries(c.protocols || {})) for (const a of Object.keys(as)) opts.push([`defikit:${p}:${a}`, `defi-kit · ${p} · ${a}`]);
    $('#rqAddKind').innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    return c;
  }

  function fieldsFor(a) {
    const c = CAT[chainId()] || {};
    if (a.kind === 'template') {
      const t = (c.templates || {})[a.template] || {};
      return Object.fromEntries(Object.entries(t.fields || {}).map(([k, d]) => [k, {
        type: /^bool/.test(d) ? 'bool' : /\[\]/.test(d) ? 'array' : k === 'params' ? 'json' : 'string',
        optional: ['send', 'delegatecall', 'asset'].includes(k), advanced: ['send', 'delegatecall'].includes(k),
      }]));
    }
    return ((c.protocols || {})[a.protocol] || {})[a.action] || {};
  }

  function editor(a, i) {
    const f = fieldsFor(a);
    const one = ([k, d]) => {
      const v = (a.params || {})[k], id = `rqf-${i}-${k}`;
      const hint = (d.options || (d.items && d.items.options) || []).slice(0, 400);
      const dl = hint.length ? `<datalist id="${id}-dl">${hint.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : '';
      const tip = TIPS[k] ? `<button class="i" type="button" data-tip="${esc(k)}">i</button>` : `<button class="i" type="button" data-tip="defikit">i</button>`;
      let input;
      if (d.type === 'bool') input = `<input type="checkbox" data-i="${i}" data-k="${esc(k)}" data-t="bool" ${v === true || (v === undefined && (k === 'deposit' || k === 'withdraw')) ? 'checked' : ''}>`;
      else if (d.type === 'json' || d.type === 'object') input = `<textarea rows="2" data-i="${i}" data-k="${esc(k)}" data-t="json" spellcheck="false" placeholder='["any", "avatar"]'>${v === undefined ? '' : esc(JSON.stringify(v))}</textarea>`;
      else input = `<input data-i="${i}" data-k="${esc(k)}" data-t="${d.type === 'array' ? 'array' : d.type === 'number' ? 'number' : 'string'}" ${dl ? `list="${id}-dl"` : ''} value="${esc(Array.isArray(v) ? v.join(', ') : v ?? '')}" placeholder="${d.type === 'array' ? 'comma separated' : ''}" spellcheck="false" autocomplete="off">${dl}`;
      return `<label class="lbl rq-f${d.type === 'bool' ? ' rq-chk' : ''}">${esc(k)}${d.optional ? ' <span class="fine">(optional)</span>' : ''} ${tip}${input}</label>`;
    };
    const ent = Object.entries(f);
    const main = ent.filter(([, d]) => !d.advanced).map(one).join('');
    const adv = ent.filter(([, d]) => d.advanced).map(one).join('');
    return `<div class="rq-edit" hidden>${main || '<p class="fine">No parameters.</p>'}${adv ? `<details class="rq-adv"><summary>Advanced: ETH and delegatecall</summary>${adv}</details>` : ''}</div>`;
  }

  function drawActions() {
    const box = $('#rqActions'), A = acts();
    $('#rqWhatFor').textContent = MODE === 'setup' ? `for role ${SETUP.roles[SETUP.sel].name || '…'}` : '';
    if (!A.length) { box.innerHTML = '<p class="rq-empty">Nothing yet. Describe what the role needs in step 2 and press <b>Prepare</b>, or add one by hand.</p>'; return; }
    box.innerHTML = A.map((a, i) => {
      const w = wordsOf(a);
      const badges = (w.badges || []).map(([c, t]) => `<span class="badge ${c}">${esc(t)}</span>`).join('');
      const needs = a.needs ? `<div class="rq-needs">${esc(a.needs)}</div>` : '';
      return `<div class="rq-act${a.needs ? ' warn' : ''}"><div class="rq-act-h"><span class="rq-act-n">${i + 1}</span><b>${w.title}</b>${badges}<span class="rq-act-tools">${a.kind === 'copy' || a.kind === 'remove' || a.kind === 'precedent' ? '' : `<button class="lnk" data-edit="${i}" type="button">edit</button>`}<button class="lnk" data-del="${i}" type="button">remove</button></span></div>`
        + `<ul class="rq-lines">${w.lines.filter(Boolean).map(l => `<li>${l}</li>`).join('')}</ul>${needs}${a.kind === 'copy' || a.kind === 'remove' || a.kind === 'precedent' ? '' : editor(a, i)}</div>`;
    }).join('');
    $$('[data-del]', box).forEach(b => b.onclick = () => { A.splice(+b.dataset.del, 1); drawActions(); });
    $$('[data-edit]', box).forEach(b => b.onclick = () => { const e = b.closest('.rq-act').querySelector('.rq-edit'); e.hidden = !e.hidden; b.textContent = e.hidden ? 'edit' : 'done'; if (e.hidden) drawActions(); });
    $$('[data-k]', box).forEach(el => el.onchange = el.oninput = () => readField(el));
    wireTips(box);
    explainSoon();
    // contract names arrive from /abi: draw again once, unless someone has an editor open
    const missing = A.filter(a => a.kind !== 'copy').flatMap(addrsIn).filter(a => !(a in NAMES));
    if (missing.length) Promise.all(missing.map(nameOf)).then(() => { if (!$$('.rq-edit', box).some(e => !e.hidden)) drawActions(); });
  }

  /* ------------------------------------------------------------------ what the actions grant, and the full circle */
  const GRANTS = {};                                    // action key -> grants (with names and kinds)
  let CIRCLE = null, explainTimer = null, explainKey = '';
  const akey = a => JSON.stringify({ kind: a.kind, protocol: a.protocol, action: a.action, template: a.template, params: a.params, permissions: a.permissions });
  const KIND_LABEL = { entry: 'in', exit: 'out', approve: 'approve', harvest: 'rewards', swap: 'swap', other: 'other' };
  function explainSoon() {
    clearTimeout(explainTimer);
    const A = acts().filter(a => a.kind !== 'copy' && a.kind !== 'remove');
    const k = JSON.stringify(A.map(akey)) + chainId();
    if (!A.length) { CIRCLE = null; drawCircle(); return; }
    if (k === explainKey) { paintGrants(); drawCircle(); return; }
    explainTimer = setTimeout(async () => {
      explainKey = k;
      $('#rqCircle').innerHTML = '<p class="fine">Reading what each permission grants…</p>';
      try {
        const r = await post('request/explain', { chain: chainId(), actions: A });
        r.actions.forEach((x, i) => { GRANTS[akey(A[i])] = x; });
        CIRCLE = r; paintGrants(); drawCircle();
      } catch (e) { $('#rqCircle').innerHTML = `<p class="fine">Could not list the grants: ${esc(e.message || e)}</p>`; explainKey = ''; }
    }, 500);
  }
  function grantsHtml(x) {
    if (!x) return '';
    if (x.error) return `<div class="rq-needs">${esc(x.error)}</div>`;
    const by = {};
    for (const g of x.grants || []) (by[g.target] ||= { name: g.target_name, rows: [] }).rows.push(g);
    return `<details class="rq-grants"><summary>What this grants: ${x.grants.length} function${x.grants.length === 1 ? '' : 's'} · ${[...new Set(x.grants.map(g => KIND_LABEL[g.kind] || g.kind))].join(', ')}</summary><ul>`
      + Object.entries(by).map(([t, v]) => `<li><b>${esc(v.name || short(t))}</b> <span class="num fine">${esc(short(t))}</span>: `
        + v.rows.map(g => `<span class="rq-g k-${esc(g.kind)}">${esc(g.name || g.function)}${g.kind === 'approve' && g.spender_names ? ` → ${esc(g.spender_names.join(', '))}` : ''}${g.send ? ' (ETH)' : ''}${g.delegatecall ? ' (delegatecall)' : ''}</span>`).join(' ')
        + '</li>').join('') + '</ul></details>';
  }
  function paintGrants() {
    const A = acts();
    $$('#rqActions .rq-act').forEach((el, i) => {
      const a = A[i]; if (!a || a.kind === 'copy' || a.kind === 'remove') return;
      const x = GRANTS[akey(a)];
      let slot = el.querySelector('.rq-grants-slot');
      if (!slot) { slot = document.createElement('div'); slot.className = 'rq-grants-slot'; el.querySelector('.rq-lines').after(slot); }
      slot.innerHTML = grantsHtml(x);
    });
  }
  function drawCircle() {
    const box = $('#rqCircle'); if (!box) return;
    if (!CIRCLE) { box.innerHTML = ''; return; }
    const c = CIRCLE.circle || {}, iss = CIRCLE.issues || [];
    const item = (ok, yes, no) => `<span class="rq-cc ${ok ? 'ok' : 'no'}">${ok ? '✓' : '!'} ${ok ? yes : no}</span>`;
    box.innerHTML = `<div class="rq-circle"><b>Full circle</b> <button class="i" type="button" data-tip="circle">i</button> `
      + item(c.swaps, 'every swap has its way back', 'a swap is one-way') + item(c.exits, 'every position can be exited', 'a position has no exit')
      + item(c.approvals, 'every deposit has its approval', 'a deposit has no approval')
      + (iss.length ? `<ul>${iss.map(i => `<li>${esc(i.text)}</li>`).join('')}</ul>` : '') + '</div>';
    wireTips(box);
  }

  function readField(el) {
    const a = acts()[+el.dataset.i]; a.params = a.params || {};
    const k = el.dataset.k, t = el.dataset.t;
    if (t === 'bool') a.params[k] = el.checked;
    else if (t === 'array') { const v = el.value.split(',').map(x => x.trim()).filter(Boolean); if (v.length) a.params[k] = v; else delete a.params[k]; }
    else if (t === 'number') { if (el.value.trim() === '') delete a.params[k]; else a.params[k] = Number(el.value); }
    else if (t === 'json') { try { if (el.value.trim()) a.params[k] = JSON.parse(el.value); else delete a.params[k]; el.classList.remove('bad-in'); } catch (e) { el.classList.add('bad-in'); } }
    else { if (el.value.trim()) a.params[k] = el.value.trim(); else delete a.params[k]; }
    if (!JSON.stringify(a.params).includes('$')) delete a.needs;
  }

  function addAction() {
    const v = $('#rqAddKind').value.split(':');
    const a = v[0] === 'template' ? { kind: 'template', template: v[1], params: v[1] === 'erc4626' ? { deposit: true, withdraw: true } : {} } : { kind: 'defikit', protocol: v[1], action: v[2], params: {} };
    acts().push(a); drawActions();
    const last = $$('#rqActions .rq-act').at(-1); if (last) { last.querySelector('.rq-edit').hidden = false; last.querySelector('[data-edit]').textContent = 'done'; }
  }

  /* ------------------------------------------------------------------ roles (new modifier) */
  function drawRoles() {
    $('#rqRoles').innerHTML = SETUP.roles.map((r, i) => `<div class="rq-role${i === SETUP.sel ? ' on' : ''}" data-role="${i}">
        <div class="rq-role-h"><input class="rq-role-name" data-rn="${i}" value="${esc(r.name)}" placeholder="ROLE" spellcheck="false" aria-label="Role name"> <button class="i" type="button" data-tip="roleName">i</button>
        <span class="fine">${r.actions.length} permission${r.actions.length === 1 ? '' : 's'}</span>${SETUP.roles.length > 1 ? `<button class="lnk" data-rdel="${i}" type="button">remove</button>` : ''}</div>
        <label class="lbl">Members: who acts under this role (e.g. the Manager Safe) <button class="i" type="button" data-tip="roleMembers">i</button><input data-rm="${i}" value="${esc(r.members)}" placeholder="manager Safe address, e.g. 0x…" spellcheck="false" autocomplete="off"></label>
      </div>`).join('') + `<button class="btn ghost sm" id="rqRoleAdd" type="button">Add a role</button>`;
    $$('[data-role]').forEach(el => el.onclick = e => { if (e.target.closest('input,button')) return; SETUP.sel = +el.dataset.role; drawRoles(); drawActions(); });
    $$('[data-rn]').forEach(el => { el.oninput = () => { SETUP.roles[+el.dataset.rn].name = el.value.trim(); $('#rqWhatFor').textContent = `for role ${SETUP.roles[SETUP.sel].name || '…'}`; }; el.onfocus = () => { if (SETUP.sel !== +el.dataset.rn) { SETUP.sel = +el.dataset.rn; $$('.rq-role').forEach((x, j) => x.classList.toggle('on', j === SETUP.sel)); drawActions(); } }; });
    $$('[data-rm]').forEach(el => el.oninput = () => { SETUP.roles[+el.dataset.rm].members = el.value; });
    $$('[data-rdel]').forEach(b => b.onclick = () => { SETUP.roles.splice(+b.dataset.rdel, 1); SETUP.sel = 0; drawRoles(); drawActions(); });
    $('#rqRoleAdd').onclick = () => { SETUP.roles.push({ name: '', members: '', actions: [] }); SETUP.sel = SETUP.roles.length - 1; drawRoles(); drawActions(); $$('.rq-role-name').at(-1).focus(); };
    wireTips($('#rqRoles'));
  }

  function setMode(m) {
    MODE = m;
    $$('[data-rqmode]').forEach(b => b.classList.toggle('on', b.dataset.rqmode === m));
    $('#rqWhereRole').hidden = m !== 'role'; $('#rqWhereSetup').hidden = m !== 'setup'; $('#rqWhereSub').hidden = m !== 'sub';
    $('#rqMembersBox').hidden = m !== 'role';
    $('#rqCopyBox').hidden = m !== 'sub';
    $('#rqText').placeholder = m === 'sub' ? 'e.g. exit the Aave Umbrella WETH and Morpho Steakhouse USDC positions back to the Safe, then sell to USDC on CoW' : 'e.g. buy and sell syrupUSDT against USDC and USDT on CoW, and deposit USDC into Fluid fUSDC';
    if (m === 'setup') drawRoles();
    catalog().then(drawActions);
  }

  /* ------------------------------------------------------------------ sub-roles: the setup as it stands on chain */
  async function checkSub() {
    const main = $('#rqSubMain').value.trim().toLowerCase();
    const box = $('#rqSubReady');
    if (!/^0x[0-9a-f]{40}$/.test(main)) { box.hidden = true; return; }
    box.hidden = false; box.innerHTML = '<p class="fine">Reading the Main, its Sub modifiers and their roles on chain… (the first read of a modifier replays its history and can take a minute)</p>';
    try {
      const r = await get(`request/subroles/${chainId()}/${main}`);
      SUB.info = r;
      const subs = (r.subs || []).filter(s => s.roles_modifier);
      if (!SUB.sub || !subs.some(s => s.address === SUB.sub)) SUB.sub = subs[0]?.address || null;
      const head = r.ready ? ['good', 'Ready for sub-roles'] : subs.length ? ['warn', 'Sub-roles set up, with issues to fix first'] : ['bad', 'No Sub modifier on this Main yet'];
      const checks = r.checks.map(c => `<li class="${c.ok ? 'ok' : c.level === 'amber' ? 'amb' : 'no'}">${c.ok ? '✓' : c.level === 'amber' ? '!' : '✗'} ${esc(c.name)}${c.ok ? '' : ` <span class="fine">${esc(c.detail || '')}</span>`}</li>`).join('');
      const subCards = subs.map(s => {
        const roles = Object.entries(s.roles || {}).map(([k, v]) => `<span class="badge muted">${esc(v.name)} · ${v.members.length} member${v.members.length === 1 ? '' : 's'} · ${v.functions} fn</span>`).join(' ') || '<span class="fine">no roles yet</span>';
        return `<label class="rq-subpick"><input type="radio" name="rqSub" value="${esc(s.address)}" ${s.address === SUB.sub ? 'checked' : ''}> <b>Sub</b> <span class="num">${esc(s.address)}</span> <span class="badge ${s.version === 'v2.1.1' ? 'muted' : 'warn'}">${esc(s.version)}</span><div class="fine">owner ${esc(short(s.owner))} · roles: ${roles}</div></label>`;
      }).join('');
      box.innerHTML = `<div class="rq-verdict ${head[0]}"><b>${head[1]}</b></div><ul class="rq-checks">${checks}</ul>`
        + (subs.length ? `<div class="lbl">Sub modifier <button class="i" type="button" data-tip="subPick">i</button></div>${subCards}` : '<p class="fine">A Sub modifier has to be deployed and wired first (the Main enables it, makes it a member of MANAGER with MANAGER as default role). Use "New modifier from zero" for the Sub, then the Main\'s owner wires it.</p>');
      $$('[name=rqSub]', box).forEach(r => r.onchange = () => { SUB.sub = r.value; });
      wireTips(box);
    } catch (e) { box.innerHTML = `<div class="flag red"><b>Check</b>${esc(e.message || e)}</div>`; }
  }

  /* ------------------------------------------------------------------ copy from MANAGER (sub-roles) */
  const ROUTE_WORD = { atomic: 'one step', starts: 'step 1: starts the wait', completes: 'step 2: after the wait', prepares: 'before the exit', cancels: 'cancels a request' };
  const KIND_ORDER = ['exit', 'harvest', 'swap', 'approve', 'entry', 'other'];
  const KIND_WORD = { exit: 'Exits', harvest: 'Harvests', swap: 'Swaps', approve: 'Approvals', entry: 'Entries', other: 'Other' };
  const COPY = { data: null, sel: new Set(), filter: 'exit', q: '' };

  async function openCopy() {
    const main = $('#rqSubMain').value.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(main)) return msg('Pick the client first (step 1).', 'err');
    const box = $('#rqCopy'); box.hidden = false;
    box.innerHTML = '<p class="fine">Reading MANAGER\'s permissions on the Main and naming every contract…</p>';
    try {
      COPY.data = await get(`request/permissions/${chainId()}/${main}/MANAGER`);
      COPY.sel = new Set(); COPY.filter = subRole() === 'HARVESTER' ? 'harvest' : 'exit'; COPY.q = '';
      drawCopy();
    } catch (e) { box.innerHTML = `<div class="flag red"><b>Copy</b>${esc(e.message || e)}</div>`; }
  }

  function drawCopy() {
    const d = COPY.data, box = $('#rqCopy');
    const counts = {}; d.rows.forEach(r => counts[r.kind] = (counts[r.kind] || 0) + 1);
    const q = COPY.q.toLowerCase();
    const ROUTE_F = { 'exit-1': r => r.kind === 'exit' && r.route === 'atomic', 'exit-2': r => r.kind === 'exit' && r.route && r.route !== 'atomic' };
    const shown = d.rows.map((r, i) => ({ r, i })).filter(({ r }) => (COPY.filter === 'all' || (ROUTE_F[COPY.filter] ? ROUTE_F[COPY.filter](r) : r.kind === COPY.filter))
      && (!q || `${r.function} ${r.target_name || ''} ${r.target}`.toLowerCase().includes(q)));
    const groups = {};
    shown.forEach(x => (groups[x.r.target] ||= []).push(x));
    box.innerHTML = `<div class="rq-copy-h"><b>MANAGER on the Main</b> <span class="fine">${d.rows.length} functions · read at block ${d.block}</span></div>
      <div class="rq-chips">${['all', ...KIND_ORDER].filter(k => k === 'all' || counts[k]).map(k => `<button type="button" class="chip${COPY.filter === k ? ' on' : ''}" data-f="${k}">${k === 'all' ? 'All' : KIND_WORD[k]} <span>${k === 'all' ? d.rows.length : counts[k]}</span></button>`).join('')}</div>
      <div class="rq-chips"><span class="fine">Exits by route <button class="i" type="button" data-tip="routes">i</button></span>${[['exit-1', 'One step (atomic)', d.rows.filter(r => r.kind === 'exit' && r.route === 'atomic').length], ['exit-2', 'Two steps (cooldown or queue)', d.rows.filter(r => r.kind === 'exit' && r.route && r.route !== 'atomic').length]].map(([k, l, n]) => `<button type="button" class="chip${COPY.filter === k ? ' on' : ''}" data-f="${k}">${l} <span>${n}</span></button>`).join('')}</div>
      <div class="row"><input id="rqCopyQ" placeholder="search a function or contract" value="${esc(COPY.q)}" spellcheck="false" autocomplete="off">
        <button class="btn ghost sm" id="rqCopyAll" type="button">Select all shown (${shown.length})</button><button class="btn ghost sm" id="rqCopyNone" type="button">Clear</button></div>
      <div class="rq-copy-list">${Object.values(groups).map(xs => `<div class="rq-copy-g"><div class="rq-copy-t"><b>${esc(xs[0].r.target_name || short(xs[0].r.target))}</b> <span class="num fine">${esc(xs[0].r.target)}</span></div>`
        + xs.map(({ r, i }) => `<label class="rq-copy-r"><input type="checkbox" data-ci="${i}" ${COPY.sel.has(i) ? 'checked' : ''}><code>${esc(r.function)}</code> <span class="badge muted">${esc(r.kind)}</span>${r.route ? ` <span class="badge route-${esc(r.route)}">${esc(ROUTE_WORD[r.route] || r.route)}</span>` : ''}${r.note ? ` <span class="badge bad">${esc(r.note)}</span>` : ''}${r.options & 2 ? ' <span class="badge bad">delegatecall</span>' : ''}${r.options & 1 ? ' <span class="badge warn">ETH</span>' : ''}${r.words && r.words.length ? `<div class="fine">${r.words.slice(0, 3).map(esc).join('; ')}</div>` : `<div class="fine">${esc(r.scope || '')}</div>`}${r.route && r.route !== 'atomic' ? `<div class="fine rq-wait">${r.steps && r.steps.length > 1 ? esc(r.steps.join(' → ')) + ' · ' : ''}${esc(r.wait || '')}</div>` : ''}</label>`).join('') + '</div>').join('') || '<p class="fine">Nothing of this kind.</p>'}</div>
      <div class="row"><button class="btn" id="rqCopyAdd" type="button">Add ${COPY.sel.size} selected to ${esc(subRole() || 'the sub-role')}</button><span class="fine">Exits usually also need the CoW swap or the approval that turns what comes out into the target asset: tick those under Swaps or Approvals.</span></div>`;
    $$('[data-f]', box).forEach(b => b.onclick = () => { COPY.filter = b.dataset.f; drawCopy(); });
    $$('[data-ci]', box).forEach(c => c.onchange = () => { c.checked ? COPY.sel.add(+c.dataset.ci) : COPY.sel.delete(+c.dataset.ci); $('#rqCopyAdd').textContent = `Add ${COPY.sel.size} selected to ${subRole() || 'the sub-role'}`; });
    const qi = $('#rqCopyQ'); qi.oninput = () => { COPY.q = qi.value; const pos = qi.selectionStart; drawCopy(); const n = $('#rqCopyQ'); n.focus(); n.setSelectionRange(pos, pos); };
    $('#rqCopyAll').onclick = () => { shown.forEach(({ i }) => COPY.sel.add(i)); drawCopy(); };
    $('#rqCopyNone').onclick = () => { COPY.sel.clear(); drawCopy(); };
    $('#rqCopyAdd').onclick = () => {
      if (!COPY.sel.size) return;
      const rows = [...COPY.sel].sort((a, b) => a - b).map(i => d.rows[i]);
      SUBACTS.push({ kind: 'copy', from: 'MANAGER', permissions: rows.map(r => r.permission),
        items: rows.map(r => ({ target: r.target, target_name: r.target_name, function: r.function, kind: r.kind, route: r.route, wait: r.wait, steps: r.steps, words: (r.words || []).slice(0, 3) })) });
      COPY.sel.clear(); box.hidden = true; $('#rqCopyNote').textContent = `${rows.length} added: see step 3.`;
      drawActions(); $('#rqActions').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  }

  /* ------------------------------------------------------------------ precedents (karpatkey/client-configs) */
  let PREC = [];
  function drawPrec(hits, head) {
    PREC = hits || [];
    const box = $('#rqPrec');
    box.hidden = false;
    if (!PREC.length) { box.innerHTML = `<p class="fine">${esc(head)}</p>`; return; }
    box.innerHTML = `<p class="fine">${esc(head)}</p><ul>` + PREC.map((s, i) => `<li><div class="rq-prec-h"><b>${esc(s.comment || s.protocol || 'entry')}</b>`
      + ` <span class="fine">${s.functions} function${s.functions === 1 ? '' : 's'} · ${esc(s.used_by.slice(0, 2).join(', '))}${s.used_count > 2 ? ` +${s.used_count - 2}` : ''}</span>`
      + ` <button class="btn ghost sm" data-prec="${i}" type="button">Add</button></div><details><summary class="fine">code</summary><pre class="rq-code">${esc(s.code)}</pre></details></li>`).join('') + '</ul>';
    $$('[data-prec]', box).forEach(b => b.onclick = async () => {
      const s = PREC[+b.dataset.prec]; b.disabled = true;
      try {
        const a = await get('request/precedent/' + s.id);
        const A = acts(), k = JSON.stringify([a.kind, a.id, a.protocol, a.action, a.params]);
        if (!A.some(x => JSON.stringify([x.kind, x.id, x.protocol, x.action, x.params]) === k)) A.push(a);
        b.textContent = 'Added'; drawActions();
      } catch (e) { b.disabled = false; msg(String(e.message || e), 'err'); }
    });
  }
  async function findPrec() {
    const q = $('#rqPrecQ').value.trim();
    if (!q) return;
    try {
      const j = await get(`request/precedents/${chainId()}/${encodeURIComponent(q)}`);
      if (!j.available) return drawPrec([], 'No client-configs index on this server yet.');
      drawPrec(j.hits, j.hits.length ? `${j.hits.length} entr${j.hits.length === 1 ? 'y' : 'ies'} in client-configs (${j.commit}, built ${String(j.built || '').slice(0, 10)}) on this chain:` : 'Nothing in client-configs on this chain for those words.');
    } catch (e) { drawPrec([], String(e.message || e)); }
  }

  /* ------------------------------------------------------------------ AI draft */
  async function draft() {
    const text = $('#rqText').value.trim();
    if (!text) return msg('Write what the role needs first.', 'err');
    const btn = $('#rqAi'); btn.disabled = true; btn.textContent = 'Preparing…'; $('#rqAiNote').textContent = '';
    try {
      await catalog();
      const j = await post('request/interpret', { text, chain: chainId() });
      const got = (j.actions || []).filter(a => a && (a.kind === 'defikit' || a.kind === 'template' || a.kind === 'remove' || a.kind === 'precedent')).map(a => ({ ...a, drafted: true }));
      // a new draft replaces the previous one; permissions added by hand stay
      const A = acts(), keep = A.filter(a => !a.drafted);
      A.length = 0; A.push(...keep);
      const key = a => JSON.stringify({ kind: a.kind, protocol: a.protocol, action: a.action, template: a.template, params: a.params, id: a.id });
      const seen = new Set(A.map(key));
      for (const a of got) if (!seen.has(key(a))) { seen.add(key(a)); A.push(a); }
      drawActions();
      $('#rqAiNote').innerHTML = got.length ? `${got.length} permission${got.length === 1 ? '' : 's'} drafted: read each one in step 3.` : 'Nothing drafted: add permissions by hand.'
        + '';
      if ((j.questions || []).length) $('#rqAiNote').innerHTML += `<div class="rq-q"><b>Needs your answer</b><ul>${j.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>`;
      if ((j.precedents || []).length) drawPrec(j.precedents, 'How other clients already do this (from client-configs):');
    } catch (e) {
      $('#rqAiNote').textContent = /AI model/.test(e.message) ? 'The AI is not configured on this server: add the permissions by hand below.' : String(e.message || e);
    } finally { btn.disabled = false; btn.textContent = 'Prepare the permissions'; }
  }

  /* ------------------------------------------------------------------ submit and follow */
  async function submit() {
    $$('#rqActions [data-k]').forEach(readField);
    let body;
    const title = $('#rqTitle').value.trim(), text = $('#rqText').value.trim();
    if (MODE === 'setup') {
      body = { mode: 'setup', chain: chainId(), safe: $('#rqSafe').value.trim(), final_owner: $('#rqOwner').value.trim(), title, text,
        roles: SETUP.roles.map(r => ({ name: r.name, members: r.members.split(',').map(x => x.trim()).filter(Boolean), actions: r.actions })) };
      if (!/^0x[0-9a-fA-F]{40}$/.test(body.safe)) return msg('Paste the Safe the new modifier is for (step 1).', 'err');
    } else if (MODE === 'sub') {
      if (!SUB.sub) return msg('Pick a client whose Main has a Sub modifier (step 1).', 'err');
      if (!subRole()) return msg('Name the sub-role (step 1).', 'err');
      body = { chain: chainId(), modifier: SUB.sub, role: subRole(), actions: SUBACTS, title, text,
        add_members: $('#rqSubMembers').value.split(',').map(x => x.trim()).filter(Boolean) };
    } else {
      body = { chain: chainId(), modifier: $('#rqMod').value.trim(), role: $('#rqRole').value.trim(), actions: ACTIONS, title, text,
        add_members: $('#rqMembers').value.split(',').map(x => x.trim()).filter(Boolean) };
      if (!/^0x[0-9a-fA-F]{40}$/.test(body.modifier)) return msg('Pick a client or paste the Roles modifier address (step 1).', 'err');
    }
    if (JSON.stringify(body).includes('"$')) return msg('A permission still has a $NAME where an address is needed: open it with "edit".', 'err');
    $('#rqGo').disabled = true; msg('Sending…', 'busy');
    try { const j = await post('request', body); history.replaceState(null, '', '#req=' + j.id); follow(j.id); }
    catch (e) { msg(String(e.message || e), 'err'); $('#rqGo').disabled = false; }
  }

  const STEPS_ROLE = ['reading the role on chain', 'building the permissions and the calls', 'reviewing the batch', 'testing on a fork'];
  const STEPS_SETUP = ['checking the Safe', 'building the modifier, its roles and the calls', 'reviewing the batch', 'testing on a fork'];
  function progress(rec, secs) {
    const steps = rec.request.mode === 'setup' ? STEPS_SETUP : STEPS_ROLE;
    const at = steps.findIndex(s => (rec.step || '').startsWith(s));
    $('#rqProgress').hidden = false;
    $('#rqProgress').innerHTML = steps.map((s, i) => `<span class="${i < at ? 'done' : i === at ? 'now' : ''}">${i < at ? '✓ ' : ''}${esc(s)}</span>`).join('') + `<span class="fine">${secs} s</span>`;
  }

  function follow(id) {
    clearTimeout(POLL);
    const t0 = Date.now();
    const tick = async () => {
      let rec;
      try { rec = await get('request/' + id); } catch (e) { msg(String(e.message || e), 'err'); $('#rqGo').disabled = false; return; }
      CUR = rec;
      if (rec.step !== 'done' && rec.step !== 'failed') { msg(''); progress(rec, Math.round((Date.now() - t0) / 1000)); POLL = setTimeout(tick, 2000); return; }
      $('#rqProgress').hidden = true; $('#rqGo').disabled = false;
      msg(rec.status === 'error' ? rec.error : '', rec.status === 'error' ? 'err' : '');
      showResult(rec); loadRecent();
    };
    tick();
  }

  const VERDICT = { ready: ['good', 'Ready for review: built, and every fork check passed'], check: ['warn', 'Built, but some checks need a look'], nothing: ['muted', 'Nothing to change: the role already allows all of it'], error: ['bad', 'Failed'] };

  function dl(obj, name) { const b = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

  async function showResult(rec) {
    // names for the probe list first (bounded: the result never waits more than 4 s for them)
    const want = [...new Set((rec.test?.probes || []).map(r => r.target))].filter(a => !(a in NAMES));
    if (want.length) await Promise.race([Promise.all(want.map(nameOf)), new Promise(r => setTimeout(r, 4000))]);
    const box = $('#rqResult'); box.hidden = false;
    const rq = rec.request, p = rec.plan || {}, t = rec.test || {}, cur = rec.current || {}, su = rec.setup;
    const [cls, word] = VERDICT[rec.status] || ['muted', rec.status];
    const h = [];
    h.push(`<div class="rq-verdict ${cls}"><b>${esc(word)}</b>${rec.error && rec.status !== 'nothing' ? `<div>${esc(rec.error)}</div>` : ''}</div>`);
    const facts = [];
    if (su) {
      facts.push(['New modifier', `<span class="num">${esc(su.modifier)}</span> (Roles v2.1.1, salt ${esc(su.salt)})`]);
      facts.push(['Safe (signs the batch)', `<span class="num">${esc(su.avatar)}</span>`]);
      facts.push(['Final owner', `<span class="num">${esc(su.owner)}</span>`]);
      facts.push(['Roles', (su.roles || []).map(r => { const m = ((rq.roles || []).find(x => x.name === r.role) || {}).members || []; return `${esc(r.role)} (${r.calls} calls, ${m.length ? `members ${m.map(a => `<span class="num">${esc(short(a))}</span>`).join(', ')}` : 'no members yet'})`; }).join(', ')]);
    } else {
      facts.push(['Role', `${esc(rq.role)} on <span class="num">${esc(rq.modifier)}</span>`]);
      if (cur.owner) facts.push(['Signs the batch (owner)', `<span class="num">${esc(cur.owner)}</span>`]);
      if (rec.parent) facts.push(['Checked again on the Main', `<span class="num">${esc(rec.parent.modifier)}</span> as ${esc(rec.parent.roleName)}: a sub-role can never do more than that`]);
      if (p.changes) facts.push(['Against the role on chain', `${p.changes.added.length} added, ${p.changes.changed.length} changed, ${p.changes.removed.length} removed${cur.block ? ` (read at block ${cur.block})` : ''}`]);
    }
    facts.push(['Request', `<code>${rec.id}</code> · chain ${rq.chain} · ${new Date(rec.created * 1000).toLocaleString()}`]);
    h.push(`<dl class="rq-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`);

    if (rec.safe) {
      const parts = rec.safe_parts || [];
      if (parts.length) h.push(`<div class="flag amber"><b>Gas</b>Too much for one transaction, so it is split into ${parts.length} Safe transactions to sign in order: ${parts.map((x, i) => `part ${i + 1}, ${x.transactions.length} calls, ~${(x.gas / 1e6).toFixed(1)}M gas`).join('; ')}.</div>`);
      h.push(`<div class="row rq-dl">${parts.map((x, i) => `<button class="btn" data-part="${i}" type="button">Download part ${i + 1} of ${parts.length}</button>`).join('')}`
        + `<button class="btn${parts.length ? ' ghost' : ''}" id="rqDl" type="button">${parts.length ? 'Whole batch, one file' : 'Download the Safe Transaction Builder file'} (${rec.safe.transactions.length} call${rec.safe.transactions.length === 1 ? '' : 's'})</button>`
        + `<button class="btn ghost sm" id="rqLink" type="button">Copy link</button><button class="btn ghost sm" id="rqCalls" type="button">Copy raw calls</button>`
        + (rec.review ? `<button class="btn ghost sm" id="rqClient" type="button" title="A page for the client: what the update allows, changes and removes, by protocol, with every condition in words and the fork-test results">Client page</button><button class="btn ghost sm" id="rqBundle" type="button" title="The client page as a folder for kpk-labs/external-resources (index.html + README.md). Nothing is published">For external.kpk.io</button>` : '') + `</div>`);
    }
    if (p.size && p.size.calls) h.push(sizeHtml(p.size));
    const errs = [...(p.errors || []).map(e => e.error), ...(p.integrity ? ['Condition integrity: ' + p.integrity] : [])];
    const empty = su ? (rq.roles || []).filter(r => !(r.members || []).length).map(r => r.name) : [];
    const fl = [...empty.map(n => ['amber', 'No members', `${n}: nobody can use this role yet. Add the Manager Safe (or the bot) in the role's Members field and prepare again, or add a member later.`]), ...errs.map(e => ['red', 'Build', e]), ...(p.requested || []).filter(r => r.error).map(r => ['red', `Permission ${r.index + 1}`, r.error]), ...(p.flags || []).map(f => [f.level, f.level === 'red' ? 'Risk' : 'Check', f.text])];
    if (fl.length) h.push(`<div class="flags">${fl.map(([l, b, x]) => `<div class="flag ${l}"><b>${esc(b)}</b>${esc(x)}</div>`).join('')}</div>`);

    if (t.fatal) h.push(`<div class="flag red"><b>Fork test</b>${esc(t.fatal)}</div>`);
    else if (t.probes) {
      const s = t.summary || {};
      h.push(`<h4 class="rq-h4">Fork test</h4><div class="rq-stats"><div><b>${s.passed}</b><span>passed</span></div><div class="${s.failed ? 'bad' : ''}"><b>${s.failed}</b><span>failed</span></div><div><b>${s.skipped}</b><span>not probed</span></div>`
        + `<div><b>${t.applied.filter(a => a.ok).length}/${t.applied.length}</b><span>calls applied</span></div><div><b>${(t.gas / 1e6).toFixed(2)}M</b><span>gas</span></div><div><b>${t.fork?.block ?? '?'}</b><span>block</span></div></div>`);
      if ((t.checks || []).length) h.push(`<ul class="rq-checks">${t.checks.map(c => `<li class="${c.ok ? 'ok' : 'no'}">${c.ok ? '✓' : '✗'} ${esc(c.name)}${c.ok ? '' : ` <span class="fine">${esc(c.detail || '')}</span>`}</li>`).join('')}</ul>`);
      (t.notes || []).forEach(n => h.push(`<p class="fine">${esc(n)}</p>`));
      t.applied.filter(a => !a.ok).forEach(a => h.push(`<div class="flag red"><b>Apply</b>call ${a.i + 1}${rec.labels && rec.labels[a.i] ? ` (${esc(rec.labels[a.i])})` : ''} failed${a.error ? ': ' + esc(a.error) : ''}</div>`));
      const groups = {};
      for (const r of t.probes) (groups[`${r.role || ''}|${r.target}|${r.function}`] ||= []).push(r);
      h.push(`<div class="rq-probes">${Object.values(groups).map(rs => {
        const r0 = rs[0], ok = rs.every(r => r.pass !== false), skip = rs.every(r => r.pass === null);
        return `<details class="rq-probe ${skip ? 'skip' : ok ? 'ok' : 'no'}"><summary><span class="dot"></span>${r0.role ? `<span class="badge muted">${esc(r0.role)}</span>` : ''}<code>${esc(r0.function)}</code> on ${nm(r0.target)} <span class="fine">${skip ? 'not probed' : `${rs.filter(r => r.pass).length}/${rs.filter(r => r.pass !== null).length} checks`}</span></summary>`
          + `<table><tbody>${rs.map(r => `<tr class="${r.pass === true ? 'ok' : r.pass === false ? 'no' : 'skip'}"><td>${r.pass === true ? '✓' : r.pass === false ? '✗' : '–'}</td><td>${esc(r.kind === 'allowed' ? 'the requested call' : r.kind === 'skip' ? 'not probed' : r.case)}${r.outsideParent ? ' <span class="badge bad">needs a PUR on the Main</span>' : ''}${''}</td>`
            + `<td>${r.expect ? `expected <b>${esc(r.expect)}</b>, got <b>${esc(r.got)}</b>` : ''}${r.before ? `<br><span class="fine">before the change: ${esc(r.before)}${r.beforeReason ? ' (' + esc(r.beforeReason) + ')' : ''}</span>` : ''}</td><td class="fine">${esc(r.detail || '')}</td></tr>`).join('')}</tbody></table></details>`;
      }).join('')}</div><p class="fine">Each requested call is built from its own rule with made-up amounts: "allowed" means Roles let it through (a protocol revert behind it is fine). Tampered copies change one constrained value, the caller, the ETH sent or the call type, and Roles must refuse them.</p>`);
      h.push(fuzzHtml(t.fuzz));
    }
    if (rec.review_error) h.push(`<div class="flag amber"><b>Review</b>${esc(rec.review_error)}</div>`);
    if (rec.review) h.push(`<p class="fine rq-below">Below: the review of this batch (map, every condition in words${su ? '' : ', the comparison with the role on chain'}).</p>`);
    box.innerHTML = h.join('');
    wireTips(box);
    if (rec.safe) {
      $('#rqDl').onclick = () => dl(rec.safe, `roles-request-${rec.id}.json`);
      $$('[data-part]').forEach(b => b.onclick = () => { const { gas, ...part } = rec.safe_parts[+b.dataset.part]; dl(part, `roles-request-${rec.id}-part${+b.dataset.part + 1}.json`); });
      if ($('#rqClient')) $('#rqClient').onclick = async () => {
        try { await window.RTR_SAVE_HTML(await fetch(`request/${rec.id}/client-page`, { cache: 'no-store', headers: api().authHeaders() }), `request-${rec.id}-review.html`); }
        catch (e) { msg(String(e.message || e), 'err'); }
      };
      if ($('#rqBundle')) $('#rqBundle').onclick = async () => {
        try { await window.RTR_SAVE_HTML(await fetch(`request/${rec.id}/client-bundle`, { cache: 'no-store', headers: api().authHeaders() }), `request-${rec.id}.zip`); }
        catch (e) { msg(String(e.message || e), 'err'); }
      };
      $('#rqLink').onclick = () => navigator.clipboard.writeText(location.origin + location.pathname + '#req=' + rec.id).then(() => msg('Link copied'));
      $('#rqCalls').onclick = () => navigator.clipboard.writeText(JSON.stringify(rec.safe.transactions.map(x => ({ to: x.to, value: x.value, data: x.data })), null, 1)).then(() => msg('Raw calls copied'));
    }
    if (rec.review) api().show(rec.review); else api().hide();
  }

  async function open(id) {
    tab('request'); msg('Loading…', 'busy');
    try {
      const rec = await get('request/' + id); CUR = rec;
      const rq = rec.request;
      if (rq.mode === 'setup') {
        setMode('setup');
        $('#rqChainS').value = String(rq.chain); $('#rqSafe').value = rq.safe; $('#rqOwner').value = rq.final_owner === rq.safe ? '' : rq.final_owner;
        SETUP.roles = rq.roles.map(r => ({ name: r.name, members: (r.members || []).join(', '), actions: JSON.parse(JSON.stringify(r.actions || [])) })); SETUP.sel = 0; drawRoles();
      } else if (rec.parent) {
        setMode('sub'); SUB.chain = rq.chain; SUB.sub = rq.modifier;
        $('#rqSubMain').value = rec.parent.modifier;
        if ([...$('#rqSubRole').options].some(o => o.value === rq.role)) $('#rqSubRole').value = rq.role; else { $('#rqSubRole').value = ''; $('#rqSubRoleOtherBox').hidden = false; $('#rqSubRoleOther').value = rq.role; }
        $('#rqSubMembers').value = (rq.add_members || []).join(', '); SUBACTS = JSON.parse(JSON.stringify(rq.actions || []));
        checkSub();
      } else {
        setMode('role');
        $('#rqChain').value = String(rq.chain); $('#rqMod').value = rq.modifier; $('#rqRole').value = rq.role;
        $('#rqMembers').value = (rq.add_members || []).join(', '); ACTIONS = JSON.parse(JSON.stringify(rq.actions || []));
      }
      $('#rqText').value = rq.text || ''; $('#rqTitle').value = rq.title || '';
      await catalog(); drawActions();
      if (rec.step !== 'done' && rec.step !== 'failed') return follow(id);
      msg(''); showResult(rec);
    } catch (e) { msg(String(e.message || e), 'err'); }
  }

  async function loadRecent() {
    try {
      const j = await get('request/recent');
      $('#rqRecent').innerHTML = (j.requests || []).map(r => `<li><a href="#req=${r.id}" data-req="${r.id}">${esc(r.title || (r.mode === 'setup' ? 'New modifier' : r.role + ' request'))}</a> <span class="fine">${esc(r.status)} · ${r.mode === 'setup' ? 'new modifier' : esc(r.role)} · chain ${r.chain} · ${esc(short(r.modifier))} · ${new Date(r.created * 1000).toLocaleString()}</span></li>`).join('') || '<li class="fine">None yet.</li>';
      $$('[data-req]').forEach(a => a.onclick = e => { e.preventDefault(); history.replaceState(null, '', '#req=' + a.dataset.req); open(a.dataset.req); });
    } catch (e) { }
  }

  function pickClient() {
    const c = CLIENTS[+$('#rqClient').value];
    if (!c) return;
    $('#rqChain').value = String(c.chain); $('#rqMod').value = c.modifier;
    if (c.roles && c.roles.length && !c.roles.includes($('#rqRole').value)) $('#rqRole').value = c.roles[0];
    catalog().then(drawActions);
  }

  function tab(name) {
    $$('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    $('#inCard').hidden = name !== 'review';
    $('#reqCard').hidden = name !== 'request';
    api().hide();
    if (name === 'request') { loadRecent(); if (CUR && CUR.review) api().show(CUR.review); }
  }

  function reset() {
    ACTIONS = []; SUBACTS = []; SETUP.roles = [{ name: 'MANAGER', members: '', actions: [] }]; SETUP.sel = 0; CUR = null;
    $('#rqResult').hidden = true; $('#rqProgress').hidden = true; $('#rqAiNote').textContent = ''; api().hide(); history.replaceState(null, '', '#'); msg('');
    if (MODE === 'setup') drawRoles();
    drawActions();
  }

  window.RTR_REQUEST_INIT = async () => {
    $$('[data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));
    $$('[data-rqmode]').forEach(b => b.onclick = () => setMode(b.dataset.rqmode));
    const chains = (api().auth() || {}).chains || [];
    const opts = chains.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    $('#rqChain').innerHTML = opts; $('#rqChainS').innerHTML = opts;
    $('#rqChain').onchange = $('#rqChainS').onchange = () => catalog().then(drawActions);
    $('#rqAdd').onclick = addAction;
    $('#rqPrecGo').onclick = findPrec;
    $('#rqPrecQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); findPrec(); } };
    $('#rqAi').onclick = draft;
    $('#rqGo').onclick = submit;
    $('#rqNew').onclick = reset;
    $('#rqClient').onchange = pickClient;
    $('#rqSubClient').onchange = () => { const c = CLIENTS[+$('#rqSubClient').value]; if (!c) return; SUB.chain = c.chain; SUB.sub = null; $('#rqSubMain').value = c.modifier; checkSub(); catalog().then(drawActions); };
    $('#rqSubMain').onchange = () => { SUB.sub = null; checkSub(); };
    $('#rqSubRole').onchange = () => { $('#rqSubRoleOtherBox').hidden = $('#rqSubRole').value !== ''; };
    $('#rqCopyOpen').onclick = openCopy;
    $('#rqText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) draft(); });
    wireTips($('#reqCard'));
    try {
      CLIENTS = (await get('request/clients')).clients || [];
      $('#rqClient').innerHTML = '<option value="">Other modifier (paste below)</option>' + CLIENTS.map((c, i) => `<option value="${i}">${esc(c.label || c.client)}</option>`).join('');
      $('#rqSubClient').innerHTML = '<option value="">Pick a client…</option>' + CLIENTS.map((c, i) => `<option value="${i}">${esc(c.label || c.client)}</option>`).join('');
    } catch (e) { }
    drawActions();
    const q = new URLSearchParams(location.hash.slice(1));
    if (q.get('req')) open(q.get('req')); else catalog();
  };
})();
