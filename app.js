'use strict';
// Cliente do Cidade Dorme RPG. Todo texto vindo do servidor é inserido com
// textContent (nunca innerHTML), então nada que um jogador escreva vira código.
(() => {
  const {url, publishableKey} = window.CIDADE;
  const preview = !url && ['localhost','127.0.0.1'].includes(location.hostname);
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) && /^sb_publishable_/.test(publishableKey);
  const endpoint = preview ? new URL('./api',location.href) : url+'/functions/v1/cidade';
  const client = configured && window.supabase ? window.supabase.createClient(url,publishableKey,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
  }) : null;
  const prefix = 'cidade:'+new URL('./',location.href).pathname+':'+url+':';
  const S = {
    token: sessionStorage.getItem(prefix+'cd_token'),
    view: null, rules: null, tab: null, form: {},
    refresh: null, status: 'offline', ctl: null,
    phaseKey: '', seenMsgs: Number(sessionStorage.getItem(prefix+'cd_seen') || 0), busy: false,
  };

  // ------------------------------------------------------------ utilidades
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    let value;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') el.style.cssText = v; // via CSSOM: permitido pela CSP sem 'unsafe-inline'
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value') value = v;
        else if (k === 'checked') el.checked = !!v;
        else if (k === 'disabled') el.disabled = true;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of kids.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    if (value !== undefined) el.value = value;
    return el;
  }
  function toast(msg, kind = 'ok') {
    const t = h('div', { class: `toast ${kind === 'err' ? 'err' : ''}` }, msg);
    const notices=document.getElementById('toasts');
    if(kind!=='err') notices.querySelectorAll('.toast:not(.err)').forEach(el=>el.remove());
    notices.append(t);
    setTimeout(() => t.remove(), kind === 'err' ? 5000 : 3000);
  }
  // Janela de confirmação própria: confirm()/prompt() nativos são bloqueados em
  // alguns navegadores embutidos e em apps (WebView).
  function dialog(msg, withInput, def) {
    return new Promise((resolve) => {
      const input = withInput ? h('input', { type: 'text', value: def || '', maxlength: 200 }) : null;
      const close = (v) => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      const ok = () => close(withInput ? input.value : true);
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(withInput ? null : false); } else if (e.key === 'Enter') { e.preventDefault(); ok(); } };
      const ov = h('div', { class: 'overlay', onclick: (e) => { if (e.target === ov) close(withInput ? null : false); } },
        h('div', { class: 'dialog card hl', role: 'dialog', 'aria-modal': 'true' },
          h('p', { class: 'pre' }, msg), input,
          h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px' },
            h('button', { class: 'ghost', onclick: () => close(withInput ? null : false) }, 'Cancelar'),
            h('button', { class: 'primary', onclick: ok }, 'Confirmar'))));
      document.body.append(ov);
      document.addEventListener('keydown', onKey, true);
      (input || ov.querySelector('button.primary')).focus();
    });
  }
  const ask = (msg) => dialog(msg, false);
  const askText = (msg, def) => dialog(msg, true, def);
  function fmtTime(ts) { return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }

  async function request(payload,signal) {
    if (!configured && !preview) throw new Error('Configure o Supabase em docs/config.js antes de jogar.');
    const headers = {'Content-Type':'application/json'};
    if (configured) headers.apikey=publishableKey;
    const timeout = AbortSignal.timeout(18000);
    let response;
    try {
      response = await fetch(endpoint,{method:'POST',headers,body:JSON.stringify(payload),
        signal:signal ? AbortSignal.any([timeout,signal]) : timeout,cache:'no-store'});
    } catch { throw new Error('Falha de conexão. Confira sua internet e o endereço do servidor.'); }
    let data;
    try { data=await response.json(); } catch { throw new Error('Servidor do jogo não encontrado.'); }
    if (!response.ok) {
      if (response.status===401 && data.error && payload.token===S.token && !signal?.aborted) logout(data.error);
      throw new Error(data.error || 'Confira a configuração da função cidade.');
    }
    return data;
  }

  async function api(op,body) {
    const data = await request({op,body,token:op==='action' ? S.token : undefined});
    if (op==='action' && body.type!=='m_close_room') S.refresh?.();
    return data;
  }

  async function act(payload, okMsg) {
    if (S.busy) return false;
    S.busy = true;
    try { await api('action', payload); if (okMsg) toast(okMsg); return true; }
    catch (e) { toast(e.message, 'err'); return false; }
    finally { S.busy = false; }
  }

  // ------------------------------------------------------------ campos de formulário (mantêm o que foi digitado entre atualizações)
  function ensure(key, def) { if (!(key in S.form)) S.form[key] = def ?? ''; return S.form[key]; }
  function inp(key, o = {}) {
    ensure(key, o.def);
    return h('input', {
      type: 'text', 'data-key': key, value: S.form[key], maxlength: o.max || 200, placeholder: o.placeholder || '',
      class: o.cls, autocomplete: 'off', spellcheck: o.spell === false ? 'false' : null,
      oninput: (e) => { S.form[key] = e.target.value; if (o.oninput) o.oninput(e); },
      onchange: o.onchange ? (e) => o.onchange(e.target.value) : null,
      onkeydown: o.onenter ? (e) => { if (e.key === 'Enter') { e.preventDefault(); o.onenter(); } } : null,
    });
  }
  function area(key, o = {}) {
    ensure(key, o.def);
    return h('textarea', {
      'data-key': key, value: S.form[key], maxlength: o.max || 300, placeholder: o.placeholder || '', rows: o.rows || 3,
      oninput: (e) => { S.form[key] = e.target.value; },
      onchange: o.onchange ? (e) => o.onchange(e.target.value) : null,
    });
  }
  function sel(key, options, o = {}) {
    let cur = ensure(key, o.def ?? (options[0] && options[0][0]));
    if (!options.some(([v]) => v === cur) && options.length) { cur = options[0][0]; S.form[key] = cur; }
    return h('select', {
      'data-key': key, value: cur,
      onchange: (e) => { S.form[key] = e.target.value; if (o.onchange) o.onchange(e.target.value); else render(); },
    }, options.map(([v, l]) => h('option', { value: v }, l)));
  }
  function chk(key, labelText, def) {
    ensure(key, !!def);
    return h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-key': key, checked: S.form[key], onchange: (e) => { S.form[key] = e.target.checked; render(); } }), labelText);
  }
  const label = (t) => h('label', null, t);

  // ------------------------------------------------------------ conexão em tempo real
  function saveToken(t, code) {
    S.token = t;
    sessionStorage.setItem(prefix+'cd_token', t);
    try { localStorage.setItem(prefix+'cd_last', JSON.stringify({ t, code })); } catch { /* ignore */ }
  }
  function logout(msg) {
    if (S.ctl) S.ctl.abort();
    S.token = null; S.view = null; S.tab = null; S.form = {}; S.status = 'offline';
    sessionStorage.removeItem(prefix+'cd_token'); sessionStorage.removeItem(prefix+'cd_seen');
    try { localStorage.removeItem(prefix+'cd_last'); } catch { /* ignore */ }
    S.seenMsgs = 0;
    if (msg) toast(msg, 'err');
    render();
  }
  function connect() {
    if (!S.token) return;
    S.ctl?.abort();
    const ctl = S.ctl = new AbortController();
    const {signal} = ctl;
    const token = S.token;
    let stamp='', timer, channel, realtime=false, busy=false, pending=false, delay=1000;
    S.status='conectando';
    renderSoon();
    function refresh() {
      if (signal.aborted) return;
      if (busy) { pending=true; return; }
      clearTimeout(timer);
      timer=setTimeout(sync,100);
    }
    S.refresh=refresh;
    signal.addEventListener('abort',()=>{
      clearTimeout(timer);
      S.refresh=null;
      if (channel) client.removeChannel(channel);
    });
    window.addEventListener('online',refresh,{signal});
    window.addEventListener('focus',refresh,{signal});
    async function sync() {
      busy=true;
      let wait;
      try {
        const data = await request({op:'poll',token,stamp,rules:!S.rules},signal);
        if (signal.aborted) return;
        if (data.rules) S.rules=data.rules;
        if (S.status!=='online') { S.status='online'; renderSoon(); }
        if (data.view) onState(data.view);
        stamp=data.stamp;
        if (client && !channel) {
          channel=client.channel('cd-'+data.topic);
          channel.on('broadcast',{event:'refresh'},refresh).subscribe(status=>{
            realtime=status==='SUBSCRIBED';
            refresh();
          });
        }
        delay=1000;
        wait=preview ? 1200 : realtime ? 25000 : 5000;
      } catch (error) {
        if (signal.aborted) return;
        if (S.status!=='reconectando') { S.status='reconectando'; toast(error.message,'err'); renderSoon(); }
        wait=delay;
        delay=Math.min(delay*2,20000);
      } finally {
        busy=false;
        if (!signal.aborted) timer=setTimeout(sync,pending ? 160 : wait);
        pending=false;
      }
    }
    sync();
  }

  function onState(v) {
    const prev = S.view;
    if (prev && v.room.draftsGen !== prev.room.draftsGen && v.me.isMestre) {
      for (const k of Object.keys(S.form)) if (/^(sc|cfg|edit|d)\./.test(k)) delete S.form[k];
    }
    if(prev && prev.room.phase!==v.room.phase) document.querySelector('.artDialog')?.close();
    if (prev && prev.room.phase !== 'lobby' && v.room.phase === 'lobby') {
      S.form = {};
      S.seenMsgs = 0;
      sessionStorage.removeItem(prefix+'cd_seen');
      S.tab = null;
      window.scrollTo(0,0);
    }
    if (prev && v.room.phase === 'fim' && prev.room.phase !== 'fim') {
      S.tab = null;
      window.scrollTo(0,0);
    }
    S.view = v;
    const key = `${v.room.phase}:${v.room.day}`;
    if (key !== S.phaseKey) {
      for (const k of Object.keys(S.form)) if (k.startsWith('a.')) delete S.form[k];
      if (S.phaseKey && prev) {
        if(!['exploracao','julgamento','noite'].includes(v.room.phase)) toast(`Nova fase: ${PHASES[v.room.phase] || v.room.phase}${v.room.day ? ` — dia ${v.room.day}` : ''}`);
        if (!v.me.isMestre && S.tab!=='mapa' && ['exploracao', 'julgamento', 'noite'].includes(v.room.phase)) S.tab = 'acao';
      }
      S.phaseKey = key;
    }
    if (!v.me.isMestre && prev && prev.room.phase===v.room.phase && v.me.msgs.length > prev.me.msgs.length && S.tab !== 'msgs') toast('Você tem uma nova mensagem secreta.');

    renderSoon();
  }

  // ------------------------------------------------------------ render
  let raf = 0;
  // setTimeout (e não requestAnimationFrame): abas em segundo plano também se atualizam.
  function renderSoon() { if (!raf) raf = setTimeout(() => { raf = 0; render(); }, 16); }
  function render() {
    const ae = document.activeElement;
    const key = ae && ae.dataset ? ae.dataset.key : null;
    let selr = null;
    if (key && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) { try { selr = [ae.selectionStart, ae.selectionEnd]; } catch { /* ignore */ } }
    const scrolls = {};
    document.querySelectorAll('[data-scroll]').forEach((e) => { scrolls[e.dataset.scroll] = { top: e.scrollTop, left: e.scrollLeft, atBottom: e.scrollHeight - e.scrollTop - e.clientHeight < 40 }; });
    let y = window.scrollY;
    const root = document.getElementById('app');
    const view=screen();
    if (syncScene(S.token && S.view,root)) y=0;
    if (root.firstChild?.matches('.landing') && view.matches('.landing')) {
      view.querySelector('.fireflies').replaceWith(root.querySelector('.fireflies'));
      document.body.classList.remove('arrival');
    }
    root.replaceChildren(view);
    const activeTab=root.querySelector('.tabs .on');
    if(activeTab) activeTab.parentElement.scrollLeft=activeTab.offsetLeft-activeTab.parentElement.offsetLeft-32;
    if (key) {
      const el = root.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (el) { el.focus({ preventScroll: true }); if (selr && el.setSelectionRange && el.type !== 'checkbox') { try { el.setSelectionRange(selr[0], selr[1]); } catch { /* ignore */ } } }
    }
    document.querySelectorAll('[data-scroll]').forEach((e) => {
      const s = scrolls[e.dataset.scroll];
      if (e.dataset.stick === 'bottom' && (!s || s.atBottom)) e.scrollTop = e.scrollHeight;
      else if (s) { e.scrollTop = s.top; e.scrollLeft = s.left; }
    });
    window.scrollTo(0, y);
  }
  function screen() {
    if (!S.token) return homeScreen();
    if (!S.view) return h('div', { class: 'wrap narrow' }, hero(), h('div', { class: 'card' }, h('p', null, S.status === 'reconectando' ? 'Reconectando ao servidor...' : 'Conectando...'), h('button', { class: 'small ghost', onclick: () => logout() }, 'Cancelar')));
    return roomScreen();
  }

  const PHASES = { lobby: 'Sala de espera', exploracao: 'Exploração', julgamento: 'Julgamento', noite: 'Noite', fim: 'Fim de jogo' };

  function hero() {
    return h('div', { class: 'hero' }, h('div', { class: 'moon' }),
      h('div', { class: 'title' }, 'CIDADE', h('br'), 'DORME', h('span', { class: 'rpg' }, 'RPG')),
      h('p', { class: 'tagline' }, 'A vila dorme. Alguém não.'), h('div', { class: 'city' }));
  }

  // ------------------------------------------------------------ tela inicial
  function glyph(name) {
    const paths = {
      player:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0Z',
      master:'M3 6l5 5 4-8 4 8 5-5-2 11H5ZM6 21h12',
      pause:'M8 5v14M16 5v14', play:'M7 4l12 8-12 8Z',
      copy:'M9 8h11v13H9zM15 5V3H4v13h2',
      check:'M4 13l5 5L20 6'
    };
    return sv('svg',{width:20,height:20,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
      'aria-hidden':true,'stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round'},sv('path',{d:paths[name]}));
  }

  function motionToggle() {
    const button=h('button',{class:'motion',onclick:()=>{
      document.body.classList.toggle('still');
      localStorage.setItem(prefix+'motion',document.body.classList.contains('still')?'off':'on');
      update();
    }});
    function update(){
      const paused=document.body.classList.contains('still');
      const text=paused?'Ativar animações':'Pausar animações';
      button.setAttribute('aria-label',text);
      button.title=text;
      button.replaceChildren(glyph(paused?'play':'pause'),text);
    }
    update();
    return button;
  }

  function homeScreen() {
    const hashCode = (location.hash || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    ensure('j.code', hashCode);
    let last = null;
    try { last = JSON.parse(localStorage.getItem(prefix+'cd_last') || 'null'); } catch { /* ignore */ }
    const roles = (key) => h('div',{class:'roles',role:'group','aria-label':'Seu papel'},
      [['player','Jogador'],['master','Mestre']].map(([id,title]) =>
        h('button',{'aria-pressed':String(S.form[key] === id),'data-key':'role.'+id,onclick:()=>{ S.form[key]=id; render(); }},glyph(id),title)));
    const choose = !!S.form.choose;
    const asMestre = choose && S.form.joinRole === 'master';
    const enter = async (creating) => {
      if (S.busy) return;
      const code = S.form['j.code'].trim();
      const name = (S.form[creating ? 'c.name' : 'j.name'] || '').trim();
      if (!creating && code.length !== 6) return toast('Digite o código da sala.','err');
      if (!name) return toast('Digite seu nome.','err');
      S.busy = true;
      try {
        const r = creating
          ? await api('create',{name,role:S.form.createRole})
          : await api('join',{code,name,role:choose ? S.form.joinRole : 'auto'});
        if (r.chooseRole) {
          S.form.choose = true;
          S.form.joinRole = 'player';
          render();
          return;
        }
        saveToken(r.token,r.code);
        S.form = {};
        connect();
        render();
      } catch (e) { toast(e.message,'err'); }
      finally { S.busy = false; }
    };
    const join = () => enter(false);
    const create = () => enter(true);
    ensure('createRole','master');
    const mode = ensure('mode',hashCode ? 'join' : 'create');
    const tab = (value,title) => h('button',{ 'aria-pressed': String(mode === value),
      'data-key':'mode.'+value,onclick: () => { S.form.mode = value; render(); } },title);
    const nameField = (key,fn) => h('label',null,'Seu nome', inp(key,{max:24,placeholder:'Como te chamam?',onenter:fn}));
    return h('main',{class:'landing'},
      h('div',{class:'fireflies','aria-hidden':'true'},Array.from({length:12},(_,i)=>
        h('i',{style:'--x:'+(4+i*17%50)+'%;--y:'+(18+i*23%78)+'%;--delay:'+(-i*1.79)+'s'}))),
      motionToggle(),
      h('div',{class:'portal'},
        h('header',{class:'mast'},
          h('div',{class:'kicker'},'RPG DE MISTÉRIO'),
          h('h1',null,'Cidade ',h('em',null,'Dorme')),
          h('p',null,'A vila dorme. Alguém não.')),
        h('section',{class:'gate'},
      last && last.t ? h('div', { class: 'card hl row between' }, h('div', null, 'Voltar para a sala ', h('b', null, last.code || ''), '?'),
        h('div', { class: 'row' }, h('button', { class: 'primary small', onclick: () => { saveToken(last.t, last.code); connect(); render(); } }, 'Voltar'),
          h('button', { class: 'small ghost', onclick: () => { localStorage.removeItem(prefix+'cd_last'); render(); } }, 'Esquecer'))) : null,

          h('div',{class:'modes'},tab('create','Criar sala'),tab('join','Entrar na sala')),
          !configured && !preview ? h('p',{class:'banner'},'Prévia da interface. Configure o Supabase em docs/config.js para ativar as salas.') : null,
          mode === 'create' ? [
            nameField('c.name',create),
            h('label',null,'Seu papel'),roles('createRole'),
            h('p',{class:'rolehint','aria-live':'polite'},S.form.createRole==='master'?'Você conduz a partida e distribui as fichas.':'Você investiga. Outra pessoa assume como mestre.'),
            h('button',{class:'primary block',onclick:create},'Criar sala  →')
          ] : [
            choose ? h('div',{class:'row between'},h('b',null,'Sala '+S.form['j.code'].toUpperCase()),
              h('button',{class:'small ghost',onclick:()=>{ S.form.choose=false; render(); }},'Trocar sala'))
              : h('label',null,'Código da sala',inp('j.code',{max:6,cls:'code',placeholder:'ABC123',spell:false,onenter:join})),
            nameField('j.name',join),
            choose ? [h('label',null,'Seu papel'),roles('joinRole')] : null,
            h('button',{class:'primary block',onclick:join},asMestre ? 'Entrar como mestre  →' : 'Entrar  →')
          ]),
        h('div',{class:'count'},'3 a 16 jogadores  ·  1 mestre')));
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); toast('Copiado!'); } catch { toast('Não consegui copiar; selecione e copie manualmente.', 'err'); }
  }
  function tabsFor(v) {
    const lobby = v.room.phase === 'lobby';
    if (v.me.isMestre) return lobby ? [['prep', 'Preparação'], ['regras', 'Regras']] : [['controle', 'Controle'], ['mapa', 'Mapa'], ['jogadores', 'Jogadores'], ['vila', 'Vila e chat'], ['regras', 'Regras']];
    if (lobby) return [['sala', 'Sala'], ['regras', 'Regras']];
    const unread = Math.max(0, v.me.msgs.length - S.seenMsgs);
    return [['acao', 'Ação'], ['mapa', 'Mapa'], ['ficha', 'Ficha'], ['vila', 'Vila e chat'], ['msgs', h('span', null, 'Segredos', unread ? h('span', { class: 'badge' }, unread) : null)], ['regras', 'Regras']];
  }
  const artKey = r => ['vila','escola','fabrica'].includes(r.scenarioKey) ? r.scenarioKey : 'vila';
  const art = (key,night) => './'+key+(night?'-noite':'-dia')+'.webp';
  function previewArt(r) {
    return h('div',{class:'previewArt'}, h('img',{src:art(artKey(r),false),alt:''}),h('strong',null,r.scenario.name));
  }

  // O panorama persiste fora da árvore recriada pelo polling, inclusive durante a troca de luz.
  let panorama, phaseTimer;
  function syncScene(v,root) {
    const r=v && v.room;
    const playing=!!r && r.phase!=='lobby';
    document.body.classList.toggle('playing',playing);
    if (!playing) {
      document.body.classList.remove('night');
      panorama?.remove();
      panorama=null;
      clearTimeout(phaseTimer);
      return false;
    }
    const key=artKey(r);
    const fresh=!panorama || panorama.dataset.art!==key || panorama.dataset.room!==r.code;
    const previous=fresh ? null : panorama.dataset.phase;
    const dark=r.phase==='noite' || (r.phase==='fim' && !fresh && document.body.classList.contains('night'));
    const changed=previous!==r.phase;
    if (fresh) {
      panorama?.remove();
      clearTimeout(phaseTimer);
      panorama=h('section',{class:'scene','data-art':key,'data-room':r.code,'aria-label':'Cenário da partida'},
        h('img',{class:'sunlit',alt:'',src:art(key,false)}),
        h('img',{class:'moonlit',alt:'',src:art(key,true)}),
        h('div',{class:'haze'}),h('div',{class:'sceneLabel','aria-live':'polite'}),
        motionToggle());
      root.before(panorama);
    }
    if (changed) {
      const shift=previous==='julgamento' && dark ? 'dusk' : previous==='noite' && r.phase==='exploracao' ? 'dawn' : '';
      panorama.classList.remove('dawn','dusk');
      clearTimeout(phaseTimer);
      const title=panorama.querySelector('.sceneLabel');
      title.replaceChildren(h('span',null,r.phase==='fim'?'Fim da partida':(dark?'Noite '+r.day+' · Ações secretas':'Dia '+r.day+' · '+PHASES[r.phase])),
        h('h1',{class:r.scenario.name.length>12?'longName':null},r.scenario.name));
      if (shift && !document.body.classList.contains('still') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        panorama.classList.add(shift);
        title.append(h('em',null, dark?'A cidade dorme…':'A cidade desperta…'));
        phaseTimer=setTimeout(()=>{
          panorama?.classList.remove('dawn','dusk');
          panorama?.querySelector('.sceneLabel em')?.remove();
        },3100);
      }
      panorama.dataset.phase=r.phase;
      document.body.classList.toggle('night',dark);
    }
    return changed && (fresh || S.tab==='acao' || S.tab==='controle');
  }

  function phaseProgress(r) {
    const [value,label]=({exploracao:[r.progress.exp,'Ações'],julgamento:[r.progress.votes,'Votos'],noite:[r.progress.night,'Decisões']})[r.phase] || [];
    if (!label) return null;
    return h('div',{class:'phaseProgress'},h('span',null,label),h('b',null,value+' / '+r.progress.alive),
      h('progress',{max:Math.max(1,r.progress.alive),value,'aria-label':label}));
  }

  function roomScreen() {
    const v = S.view; const r = v.room;
    const tabs = tabsFor(v);
    if (!tabs.some(([k]) => k === S.tab)) S.tab = tabs[0][0];
    if (S.tab === 'msgs') { S.seenMsgs = v.me.msgs.length; sessionStorage.setItem(prefix+'cd_seen', String(S.seenMsgs)); }
    const me = v.me;
    const top = h('div', { class: 'top' }, h('div', { class: 'wrap' },
      h('div', { class: 'row between' },
        h('div', { class: 'row' }, h('span', { class: 'brand' }, 'CIDADE DORME ', h('b', null, 'RPG')), h('span', { class: 'pill gold' }, `Sala ${r.code}`),
          h('span', { class: 'pill' }, h('span', { class: `dot ${S.status === 'online' ? 'on' : ''}` }), S.status === 'online' ? 'online' : S.status)),
        h('div', { class: 'row' },
          h('span', { class: 'muted hide-sm' }, me.isMestre ? `${me.name} · mestre` : (me.sheet ? `${me.sheet.charName} (${me.name})` : me.name)),
          me.isMestre
            ? h('button', { class: 'small danger', onclick: async () => { if (await ask('Encerrar a sala? Todos serão desconectados e a partida será apagada.')) { await act({ type: 'm_close_room' }); logout(); } } }, 'Encerrar sala')
            : h('button', { class: 'small ghost', onclick: async () => { if (await ask('Sair desta aba? Você pode voltar pela tela inicial enquanto a sala existir.')) { if (S.ctl) S.ctl.abort(); S.token = null; S.view = null; sessionStorage.removeItem(prefix+'cd_token'); render(); } } }, 'Sair'))),
      r.phase !== 'lobby' ? h('div', { class: 'phasebar', style: 'margin-top:8px' },
        h('span', { class: 'pill' }, r.phase === 'fim' ? 'Fim' : (r.phase==='noite'?'Noite ':'Dia ')+r.day),
        ['exploracao', 'julgamento', 'noite'].map((p) => h('span', { class: `phase ${r.phase === p ? 'on' : ''}`, 'aria-current':r.phase===p?'step':null }, PHASES[p])),
        r.phase === 'fim' ? h('span', { class: 'phase on' }, PHASES.fim) : null,
        !me.isMestre && me.sheet && !me.alive ? h('span', { class: 'pill red' }, 'Você é assistente (morto)') : null) : null,
      h('div', { class: 'tabs' }, tabs.map(([k, l]) => h('button', { class: `tab ${S.tab === k ? 'on' : ''}`, onclick: () => { S.tab = k; render(); window.scrollTo(0, 0); } }, l)))));
    let body;
    switch (S.tab) {
      case 'prep': body = mestreLobby(v); break;
      case 'sala': body = playerLobby(v); break;
      case 'controle': body = mestreControl(v); break;
      case 'jogadores': body = mestrePlayers(v); break;
      case 'acao': body = playerAction(v); break;
      case 'mapa': body = me.isMestre ? mestreMap(v) : playerMap(v); break;
      case 'ficha': body = sheetView(me.sheet, { me, room: r, own: true }); break;
      case 'vila': body = villageView(v); break;
      case 'msgs': body = messagesView(v); break;
      default: body = rulesView(); break;
    }
    return h('div', null, top, h('div', { class: 'wrap' }, r.phase === 'fim' ? h('section',{class:'card hl row between'},
        h('div',null,h('h2',null,'Fim de jogo'),r.result),
        me.isMestre ? h('div',{class:'row'},seedTools(r,false),
          h('button',{class:'primary',onclick:async () => {
            if (await ask('Voltar com todos à preparação? As fichas serão mantidas e o histórico será apagado.')) await act({type:'m_replay'});
          }},'Jogar novamente')) : h('span',{class:'muted'},'Aguarde o mestre para jogar novamente nesta sala.')) : null, !r.mestreOnline && !me.isMestre && r.mestreClaimed ? h('div', { class: 'banner info' }, 'O mestre está desconectado no momento.') : null, body));
  }

  // ------------------------------------------------------------ helpers de exibição
  const R = () => S.rules || { ABILITIES: {}, PASSIVES: {}, ZONES: {}, VISIBLE_ZONES: [1, 3, 4], MARK_TYPES: {}, SCENARIOS: {} };
  const getPl = (id) => S.view.room.players.find((p) => p.id === id);
  const cname = (p) => (p ? (p.charName ? `${p.charName} (${p.name})` : p.name) : '?');
  function locLabel(loc) {
    const r = S.view.room;
    if (typeof loc !== 'string') return '?';
    if (/^L\d$/.test(loc)) return r.scenario.locations[Number(loc.slice(1))] || '?';
    if (loc && loc.startsWith('R:')) {
      const id = loc.slice(2); const p = getPl(id);
      if (!p) return '?';
      if (!S.view.me.isMestre && id === S.view.me.id) return `Meu refúgio (${p.refuge})`;
      return `Refúgio de ${p.charName} (${p.refuge})${p.death && p.death.body ? ' — corpo' : ''}`;
    }
    return loc === 'stay' ? 'Próprio refúgio' : '?';
  }
  function markChip(m, showVis) {
    const rules = R(); const vis = rules.VISIBLE_ZONES.includes(m.zone);
    return h('span', { class: `mk ${vis ? '' : 'hid'}`, title: rules.MARK_TYPES[m.type] }, `${m.type} · ${rules.ZONES[m.zone]}${showVis && !vis ? ' (oculta)' : ''}`);
  }
  function marksRow(marks, showVis) {
    if (!marks || !marks.length) return h('span', { class: 'muted' }, 'sem marcas visíveis');
    return h('div', { class: 'marks' }, marks.map((m) => markChip(m, showVis)));
  }
  function bodyDiagram(marks) {
    const rules = R();
    const z = (n) => {
      const ms = (marks || []).filter((m) => m.zone === n).map((m) => m.type).join(' ');
      return h('div', { class: `zone z${n} ${rules.VISIBLE_ZONES.includes(n) ? 'v' : 'h'}` }, h('span', { class: 'n' }, n), h('span', null, rules.ZONES[n]), h('span', { class: 'l' }, ms));
    };
    return h('div', { class: 'body' }, z(1), z(3), z(2), z(4), h('div', { class: 'legs' }, z(5), z(6)));
  }
  function pips(cur, max) { return h('div', { class: 'stamina', title: `${cur}/${max}` }, Array.from({ length: max }, (_, i) => h('span', { class: `pip ${i < cur ? 'full' : ''}` }))); }
  function statusPill(s) {
    if (s === 'ferido') return h('span', { class: 'pill gold' }, 'Ferido');
    if (s === 'morto') return h('span', { class: 'pill red' }, 'Morto');
    return h('span', { class: 'pill green' }, 'Saudável');
  }
  function playerItem(p, extra) {
    return h('div', { class: `pitem ${p.alive ? '' : 'dead'}` },
      h('span', { class: `dot ${p.connected ? 'on' : ''}`, title: p.connected ? 'online' : 'offline', style: 'margin-top:6px' }),
      h('div', { class: 'who' },
        h('div', { class: 'row' }, h('span', { class: 'nm' }, p.charName || p.name), p.charName ? h('span', { class: 'muted' }, p.name) : null,
          p.death ? h('span', { class: 'pill red' }, `${p.death.how} (dia ${p.death.day})`) : null),
        p.refuge ? h('div', { class: 'muted' }, [p.concept, `Refúgio: ${p.refuge}`].filter(Boolean).join(' · ')) : null,
        p.visibleMarks ? marksRow(p.visibleMarks) : null,
        extra || null));
  }

  // ------------------------------------------------------------ mapa (SVG criado com createElementNS; textos só via createTextNode)
  const SVGNS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, String(v));
      }
    }
    for (const c of kids.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const TOKEN_COLORS = ['#e0525f', '#f2c35b', '#6fbf8a', '#7fa8d9', '#c98be0', '#f08c4a', '#5fcfc4', '#e98bb3', '#a8c95a', '#9b8cf0', '#d9a77f', '#4fa3e0', '#e0d35f', '#c0b8b0', '#ff8f8f', '#7ae0a0'];
  function playerColor(pid) {
    const i = S.view.room.players.findIndex((p) => p.id === pid);
    return TOKEN_COLORS[(i < 0 ? 0 : i) % TOKEN_COLORS.length];
  }
  function initials(p) {
    const words = String((p && (p.charName || p.name)) || '?').trim().split(/\s+/).filter(Boolean);
    const s = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] || '?').slice(0, 2);
    return s.toLocaleUpperCase('pt-BR');
  }
  const clip = (t, n) => { t = String(t || ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
  // Valida o mapa recebido; devolve null se não der para desenhar (sala antiga, back sem mapa...).
  function getMap() {
    const m = S.view && S.view.room && S.view.room.map;
    if (!m || !Array.isArray(m.nodes) || !m.nodes.length) return null;
    const w = Number(m.w) > 0 ? Number(m.w) : 1000; const hh = Number(m.h) > 0 ? Number(m.h) : 700;
    const nodes = m.nodes.filter((n) => n && typeof n.id === 'string' && Number.isFinite(Number(n.x)) && Number.isFinite(Number(n.y)))
      .map((n) => ({ id: n.id, kind: n.kind === 'refugio' ? 'refugio' : 'local', name: String(n.name || ''), owner: n.owner, x: Number(n.x), y: Number(n.y) }));
    if (!nodes.length) return null;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges = (Array.isArray(m.edges) ? m.edges : []).filter((e) => Array.isArray(e) && byId.has(e[0]) && byId.has(e[1]));
    return { w, h: hh, nodes, edges, byId };
  }
  function nodeLabel(id) {
    const l = locLabel(id);
    if (l !== '?') return l;
    const m = getMap(); const n = m && m.byId.get(id);
    return n ? n.name || id : '?';
  }
  // Cada cenário usa uma prancha de 3 × 3. Os 7 locais seguem a ordem do modelo.
  function atlasIndex(n) {
    if (n.kind!=='local') return 7;
    const model=R().SCENARIOS[artKey(S.view.room)];
    const index=model?.locations.indexOf(n.name) ?? -1;
    return index>=0 ? index : Math.min(6, Number(n.id.slice(1)) || 0);
  }
  function atlasURL(){return './locais-'+artKey(S.view.room)+'.webp';}
  function frameFor(n) {
    const i=atlasIndex(n), key=artKey(S.view.room);
    const extra=key==='vila' && i===7 ? 3 : i===6 ? {escola:0,fabrica:1,vila:2}[key] : null;
    const num=extra ?? (i===7?7:i+1);
    const cols=extra===null?3:2;
    return {url:extra===null?atlasURL():'./locais-extra.webp',col:num%cols,row:Math.floor(num/cols),cols};
  }
  function placeArt(n,cls=''){
    const f=frameFor(n);
    const size=f.cols*104;
    const pos=v=>(2+104*v)*100/(size-100);
    return h('span',{class:'placeArt '+cls,'aria-hidden':'true',style:'background-image:url('+f.url+');background-size:'+size+'% '+size+'%;background-position:'+pos(f.col)+'% '+pos(f.row)+'%'});
  }
  function inspectPlace(n) {
    const dlg=h('dialog',{class:'artDialog','aria-label':nodeLabel(n.id)},
      placeArt(n),h('div',{class:'row between'},h('strong',null,nodeLabel(n.id)),
        h('button',{onclick:()=>dlg.close()},'Fechar')));
    dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
    dlg.addEventListener('close',()=>dlg.remove(),{once:true});
    document.body.append(dlg);dlg.showModal();
  }
  function mapName(n) {
    if(n.kind==='local')return n.name;
    if(n.owner===S.view.me.id)return 'Meu refúgio';
    return getPl(n.owner)?.charName || n.name;
  }
  function mapArt(n,r) {
    const frame=frameFor(n);
    const x=frame.col*100+5,y=frame.row*100+5;
    const id='art-'+(++artSerial);
    const pattern=sv('pattern',{id,patternUnits:'userSpaceOnUse',x:n.x-r,y:n.y-r,width:r*2,height:r*2,viewBox:[x,y,90,90].join(' ')},
        sv('image',{href:frame.url,width:frame.cols*100,height:frame.cols*100,preserveAspectRatio:'none'}));
    const attrs={fill:'url(#'+id+')'};
    const tile=n.kind==='local'?sv('circle',{cx:n.x,cy:n.y,r:r-1,...attrs})
      :sv('rect',{x:n.x-r,y:n.y-r,width:r*2,height:r*2,rx:9,...attrs});
    return sv('g',{class:'tileArt'},sv('defs',null,pattern),tile);
  }
  let artSerial=0;
  function mapPanel(o,m,allowed,markers,svg) {
    const key='atlas.'+o.scope;
    const gallery=!!S.form[key+'.grid'];
    const zoom=!!S.form[key+'.zoom'];
    const selected=m.byId.get(o.selected);
    const choices=m.nodes.filter(n=>!allowed||allowed.has(n.id));
    const display=(value,text)=>h('button',{class:'small','data-key':key+'.mode'+value,
      'aria-pressed':String(gallery===value),onclick:()=>{S.form[key+'.grid']=value;render();}},text);
    const controls=h('div',{class:'mapTools'},
      h('div',{class:'switchView'},display(false,'Mapa'),display(true,'Cartões')),
      !gallery?h('button',{class:'small zoomControl','data-key':key+'.zoom','aria-pressed':String(zoom),onclick:()=>{
        S.form[key+'.zoom']=!zoom;render();
        const panel=document.querySelector('[data-scroll="map.'+o.scope+'"]');
        if(panel)panel.scrollLeft=!zoom ? (panel.scrollWidth-panel.clientWidth)/2 : 0;
      }},zoom?'Ver mapa inteiro':'Ampliar mapa'):null);
    const view=gallery ? h('div',{class:'placeGrid','data-scroll':key+'.list'},choices.map(n=>{
      const mk=markers[n.id];
      return h('button',{class:'placeCard','data-key':key+'.'+n.id,'aria-label':nodeLabel(n.id),'aria-pressed':String(o.selected===n.id),
        onclick:()=>o.onNode(n.id)},placeArt(n),h('span',null,mapName(n)),
        n.kind!=='local'?h('small',null,n.name):null,
        mk||o.position===n.id?h('small',null,[o.position===n.id?'Você':'',mk?.corpo?'Corpo':'',mk?.pista?'Pista':''].filter(Boolean).join(' · ')):null);
    })) : h('div',{class:'mapwrap'+(zoom?' zoom':''),'data-scroll':'map.'+o.scope},svg);
    const info=selected ? h('button',{class:'locationDetail','aria-label':'Ver imagem de '+nodeLabel(selected.id),onclick:()=>inspectPlace(selected)},
      placeArt(selected),h('span',{class:'detailText','aria-live':'polite'},h('small',null,o.caption||'Local selecionado'),h('strong',null,nodeLabel(selected.id))),
      h('span',{class:'expandArt','aria-hidden':'true'},'⤢')) : null;
    return h('div',{class:'mapCanvas atlas '+artKey(S.view.room),'data-mode':o.scope},controls,view,info);
  }
  // Desenha o mapa. o = { scope, allowed?: string[], selected?, position?, tokens?: {node: [{pid,label,color,dead,title}]},
  //   markers?: [{node,kind,count}], onNode?(id) }
  function mapView(o) {
    const m = getMap();
    if (!m) return h('p', { class: 'empty' }, 'Mapa indisponível.');
    if(!o.onNode){
      const key='inspect.'+o.scope;
      o={...o,selected:S.form[key],onNode:id=>{S.form[key]=id;render();}};
    }
    const allowed = o.allowed ? new Set(o.allowed) : null;
    const markers = {};
    for (const mk of (o.markers || [])) {
      if (!mk || !m.byId.has(mk.node)) continue;
      const k = mk.kind === 'corpo' ? 'corpo' : 'pista';
      (markers[mk.node] = markers[mk.node] || {})[k] = Math.max(1, Number(mk.count) || 1);
    }
    const tokens = o.tokens || {};
    const meId = S.view.me.id; const isM = S.view.me.isMestre;
    const svg = sv('svg', { viewBox: `-28 -28 ${m.w+56} ${m.h+56}`, class: 'mapsvg', role: 'group', 'aria-label': 'Mapa da cidade', preserveAspectRatio: 'xMidYMid meet' });
    svg.append(sv('rect', { x: 0, y: 0, width: m.w, height: m.h, rx: 18, class: 'mbg' }));
    svg.append(sv('svg',{x:-28,y:-28,width:m.w+56,height:m.h+56,viewBox:'201 216 98 68',preserveAspectRatio:'none',overflow:'hidden',class:'terrain'},
      sv('image',{href:atlasURL(),width:300,height:300,preserveAspectRatio:'none'})));
    const gEdges = sv('g', null);
    for (const [a, b] of m.edges) { const na = m.byId.get(a); const nb = m.byId.get(b); gEdges.append(sv('line', { x1: na.x, y1: na.y, x2: nb.x, y2: nb.y, class: 'medge'+(o.selected===a||o.selected===b?' linked':'') })); }
    svg.append(gEdges);
    const labels=[];
    const names=sv('g',{class:'placeNames'});
    const gNodes = sv('g', null); const gTop = sv('g', null);
    for (const n of m.nodes) {
      const loc = n.kind === 'local';
      const nearest=Math.min(...m.nodes.filter(v=>v!==n).map(v=>Math.hypot(v.x-n.x,v.y-n.y)));
      const r = Math.min(loc?55:35,Math.floor(nearest*.41));
      const off = allowed && !allowed.has(n.id);
      const clickable = !!o.onNode && !off;
      const low = n.y > m.h - 95; // perto da borda de baixo: rótulo em cima, fichas embaixo
      const cls = ['mnode', loc ? 'loc' : 'ref', off ? 'off' : '', clickable ? 'click' : '', allowed && !off ? 'ok' : '', o.selected === n.id ? 'sel' : '', o.position === n.id ? 'here' : ''].filter(Boolean).join(' ');
      const owner = n.owner ? getPl(n.owner) : null;
      const g = sv('g', {
        class: cls, 'data-key': clickable ? `map.${o.scope}.${n.id}` : null, tabindex: clickable ? 0 : null, role: clickable ? 'button' : null,
        'aria-label': nodeLabel(n.id),'aria-pressed': clickable ? String(n.id===o.selected) : null,
        onclick: clickable ? () => o.onNode(n.id) : null,
        onkeydown: clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.onNode(n.id); } } : null,
      }, sv('title', null, nodeLabel(n.id)));
      g.append(sv('circle', { cx: n.x, cy: n.y, r: Math.min(nearest/2,Math.max(58,r+12)), class: 'hit' }));
      if (o.position === n.id) g.append(sv('circle', { cx: n.x, cy: n.y, r: r + 12, class: 'ring-here' }));
      if (o.selected === n.id) g.append(sv('circle', { cx: n.x, cy: n.y, r: r + 7, class: 'ring-sel' }));
      g.append(loc ? sv('circle', { cx: n.x, cy: n.y, r, class: 'shape' }) : sv('rect', { x: n.x - r, y: n.y - r, width: r * 2, height: r * 2, rx: 5, class: 'shape' }));
      g.append(mapArt(n,r));
      if (o.selected===n.id) g.append(sv('g',{class:'picked'},
        sv('circle',{cx:n.x+r*.76,cy:n.y-r*.75,r:17}),
        sv('path',{d:'M-8 0l5 5 11-11',transform:'translate('+(n.x+r*.76)+' '+(n.y-r*.75)+')'})));
      const showName=loc||!off;
      if(showName){
        const name=n.owner===meId?'Meu refúgio':mapName(n);
        const short=name==='Sala dos professores'?'Professores':name==='Pátio de cargas'?'Cargas':clip(name,loc?14:11);
        const width=Math.min(274,short.length*(loc?18:16)+12);
        // Evita cobrir outros pontos e rótulos quando a seed aproxima os locais.
        const candidates=[[0,r+23],[0,-r-23],[r+width/2+6,0],[-r-width/2-6,0],[width*.28,r+20],[-width*.28,r+20]];
        const boxes=candidates.map(([dx,dy],i)=>{
          const x=Math.max(width/2,Math.min(m.w-width/2,n.x+dx));
          const y=Math.max(1,Math.min(m.h-1,n.y+dy));
          const hits=m.nodes.filter(pt=>Math.hypot(Math.max(0,Math.abs(pt.x-x)-width/2),Math.max(0,Math.abs(pt.y-y)-16)) < (pt.kind==='local'?54:34)).length;
          const clash=labels.filter(t=>Math.abs(t.y-y)<36 && Math.abs(t.x-x)<(t.width+width)/2).length;
          return {x,y,width,score:i+hits*12+clash*32};
        });
        const best=boxes.sort((a,b)=>a.score-b.score)[0];
        labels.push(best);
        names.append(sv('text',{x:best.x,y:best.y+9,class:'mlabel'+(loc?'':' small')+(off?' dim':'')+(clickable?' selectable':'')+(o.selected===n.id?' activeName':''),'text-anchor':'middle',onclick:clickable?()=>o.onNode(n.id):null},short));
      }
      gNodes.append(g);
      // marcadores: corpo (cruz vermelha, canto direito) e pista (? dourado, canto esquerdo)
      const mk = markers[n.id];
      if (mk && mk.corpo) {
        const cx = n.x + r + 2; const cy = n.y - r - 2;
        gTop.append(sv('g', { class: 'mk-corpo' }, sv('title', null, mk.corpo > 1 ? `${mk.corpo} corpos` : 'Corpo'),
          sv('circle', { cx, cy, r: 14 }), sv('line', { x1: cx - 6, y1: cy - 6, x2: cx + 6, y2: cy + 6 }), sv('line', { x1: cx + 6, y1: cy - 6, x2: cx - 6, y2: cy + 6 })));
      }
      if (mk && mk.pista) {
        const cx = n.x - r - 2; const cy = n.y - r - 2;
        gTop.append(sv('g', { class: 'mk-pista' }, sv('title', null, mk.pista > 1 ? `${mk.pista} pistas` : 'Pista'),
          sv('circle', { cx, cy, r: 14 }), sv('text', { x: cx, y: cy + 6, 'text-anchor': 'middle' }, mk.pista > 1 ? String(Math.min(mk.pista, 9)) : '?')));
      }
      const tk = tokens[n.id] || [];
      if (tk.length) {
        // Fichas do lado oposto aos vizinhos (onde há menos coisa desenhada).
        let dx = 0; let dy = 0; let cnt = 0;
        for (const [a, b] of m.edges) {
          const other = a === n.id ? b : b === n.id ? a : null;
          if (!other) continue;
          const on = m.byId.get(other); const len = Math.hypot(on.x - n.x, on.y - n.y) || 1;
          dx -= (on.x - n.x) / len; dy -= (on.y - n.y) / len; cnt++;
        }
        if (!cnt || Math.hypot(dx, dy) < 0.3) { dx = 0; dy = low ? 1 : -1; }
        const len = Math.hypot(dx, dy); dx /= len; dy /= len;
        const vertical = Math.abs(dx) > Math.abs(dy); // vizinhos dos lados: fichas em coluna
        const TR = 19; const step = TR * 2 + 4; const per = vertical ? 4 : 6;
        let cx = n.x + dx * (r + TR + 12); let cy = n.y + dy * (r + TR + 12);
        if (!vertical && dy > 0) cy += loc ? 30 : 52; // rótulo fica embaixo do nó
        tk.forEach((t, i) => {
          const line = Math.floor(i / per); const inLine = Math.min(per, tk.length - line * per);
          const along = ((i % per) - (inLine - 1) / 2) * step; const across = line * step;
          let tx = vertical ? cx + Math.sign(dx) * across : cx + along;
          let ty = vertical ? cy + along : cy + Math.sign(dy || -1) * across;
          tx = Math.min(m.w - TR - 2, Math.max(TR + 2, tx)); ty = Math.min(m.h - TR - 2, Math.max(TR + 2, ty));
          gTop.append(sv('g', { class: `mtoken ${t.dead ? 'dead' : ''}` }, sv('title', null, t.title || t.label),
            sv('circle', { cx: tx, cy: ty, r: TR, fill: t.dead ? '#5a4d52' : t.color }),
            sv('text', { x: tx, y: ty + 6, 'text-anchor': 'middle' }, t.label)));
        });
      }
    }
    svg.append(gNodes,names,gTop);
    return mapPanel(o,m,allowed,markers,svg);
  }
  function mapLegend(extra) {
    return h('div', { class: 'maplegend' },
      h('span', null, h('i', { class: 'lg loc' }), 'local'), h('span', null, h('i', { class: 'lg ref' }), 'refúgio'),
      h('span', null, h('i', { class: 'lg corpo' }), 'corpo'), h('span', null, h('i', { class: 'lg pista' }), 'pista'), extra || null);
  }
  // me.position pode vir como 'L0' ou { node: 'L0', dead? } (tolerante às duas formas).
  const posNode = (p) => (typeof p === 'string' ? p : p && typeof p.node === 'string' ? p.node : null);
  const markersOf = (v) => (Array.isArray(v.room.markers) ? v.room.markers : []);
  function cluesAt(list, node) { return (Array.isArray(list) ? list : []).filter((c) => c && c.node === node); }

  // Mestre: posições de todos, pistas e formulário para deixar pista.
  function mestreMap(v) {
    const r = v.room; const pos = r.positions || {};
    // morto no julgamento não deixa corpo (positions.dead não implica corpo)
    const deadTag = (pid) => (r.bodies && r.bodies[pid] ? ' (corpo)' : ' (morto)');
    const map = getMap();
    const tokens = {};
    for (const p of r.players) {
      const ps = pos[p.id]; if (!ps || !ps.node) continue;
      (tokens[ps.node] = tokens[ps.node] || []).push({ pid: p.id, label: initials(p), color: playerColor(p.id), dead: !!ps.dead || !p.alive, title: `${cname(p)}${ps.dead || !p.alive ? ' (morto)' : ''}` });
    }
    const selId = S.form['mapsel.m'] && map && map.byId.has(S.form['mapsel.m']) ? S.form['mapsel.m'] : null;
    const clues = Array.isArray(r.clues) ? r.clues : [];
    const legend = h('div', { class: 'plegend' }, r.players.map((p) => {
      const ps = pos[p.id];
      return h('div', { class: `plg ${ps && (ps.dead || !p.alive) ? 'dead' : ''}` },
        h('span', { class: 'chip', style: `background:${ps && (ps.dead || !p.alive) ? '#5a4d52' : playerColor(p.id)}` }, initials(p)),
        h('span', { class: 'nm' }, cname(p)),
        h('span', { class: 'muted' }, ps && ps.node ? `${nodeLabel(ps.node)}${ps.dead || !p.alive ? deadTag(p.id) : ''}` : 'posição desconhecida'));
    }));
    let panel;
    if (!selId) panel = h('p', { class: 'muted' }, 'Toque num local ou refúgio do mapa para ver quem está lá e deixar uma pista.');
    else {
      const here = r.players.filter((p) => pos[p.id] && pos[p.id].node === selId);
      const cl = cluesAt(clues, selId);
      const send = async () => {
        const t = (S.form['clue.text'] || '').trim();
        if (!t) return toast('Escreva o texto da pista.', 'err');
        if (await act({ type: 'm_clue', node: selId, text: t }, 'Pista deixada.')) { S.form['clue.text'] = ''; render(); }
      };
      panel = h('div', null,
        h('div', { class: 'row between' }, h('h3', { style: 'margin:0' }, nodeLabel(selId)), h('button', { class: 'small ghost', onclick: () => { delete S.form['mapsel.m']; render(); } }, 'Fechar')),
        h('h4', { style: 'margin-top:10px' }, 'Quem está aqui'),
        here.length ? h('div', { class: 'row' }, here.map((p) => h('span', { class: `pill ${pos[p.id].dead || !p.alive ? 'red' : ''}` }, cname(p), pos[p.id].dead || !p.alive ? deadTag(p.id) : ''))) : h('p', { class: 'empty' }, 'Ninguém.'),
        h('h4', { style: 'margin-top:10px' }, `Pistas aqui (${cl.length})`),
        cl.length ? h('div', { class: 'stack' }, cl.map((c) => clueItem(c, true))) : h('p', { class: 'empty' }, 'Nenhuma pista neste ponto.'),
        h('h4', { style: 'margin-top:10px' }, 'Deixar pista aqui'),
        area('clue.text', { max: 300, rows: 2, placeholder: 'Ex.: um botão dourado arrancado, caído perto da porta.' }),
        h('p', { class: 'muted', style: 'font-size:.8rem' }, 'Quem explorar este ponto descobre a pista em segredo. Evite citar nomes.'),
        h('button', { class: 'primary', onclick: send }, 'Deixar pista aqui'));
    }
    return h('div', null,
      h('div', { class: 'card' }, h('h2', null, 'Mapa — onde todos estão'),
        mapView({ scope: 'm', selected: selId, tokens, markers: markersOf(v), onNode: (id) => { S.form['mapsel.m'] = id; render(); } }),
        mapLegend()),
      h('div', { class: 'grid g2' },
      h('div', null,
        h('div', { class: 'card hl' }, panel),
        h('div', { class: 'card' }, h('h3', null, 'Personagens'), legend)),
      h('div', null,
        h('div', { class: 'card' }, h('h3', null, `Todas as pistas (${clues.length})`),
          clues.length ? h('div', { class: 'stack', 'data-scroll': 'clues.m' }, clues.slice().reverse().map((c) => clueItem(c, true))) : h('p', { class: 'empty' }, 'Nenhuma pista ainda. Elas surgem nas mortes noturnas ou quando você deixa uma.')))));
  }
  function clueItem(c, mestre) {
    const by = (Array.isArray(c.discoveredBy) ? c.discoveredBy : []).map((id) => getPl(id)).filter(Boolean);
    return h('div', { class: 'clue' },
      h('div', { class: 'muted', style: 'font-size:.75rem' }, [`Dia ${c.day || '?'}`, nodeLabel(c.node), mestre ? (c.source === 'mestre' ? 'deixada pelo mestre' : c.source === 'morte' ? 'da morte' : '') : ''].filter(Boolean).join(' · ')),
      h('div', { class: 'pre' }, c.text || ''),
      mestre ? h('div', { class: 'muted', style: 'font-size:.78rem;margin-top:2px' }, by.length ? `Descoberta por: ${by.map((p) => p.charName || p.name).join(', ')}` : 'Ninguém descobriu ainda.') : null);
  }

  // Jogador: o próprio mapa, posição, corpos e pistas descobertas.
  function playerMap(v) {
    const me = v.me; const map = getMap();
    const myClues = Array.isArray(me.clues) ? me.clues : [];
    const selId = S.form['mapsel.p'] && map && map.byId.has(S.form['mapsel.p']) ? S.form['mapsel.p'] : null;
    let info = null;
    const duringNight=v.room.phase==='noite';
    const choice=()=>{
      if(!me.alive||!selId)return null;
      if(v.room.phase==='exploracao' && me.explorationOptions.includes(selId))return ['a.loc',selId,'Explorar aqui'];
      if(!duringNight)return null;
      const use=S.form['a.use'] ?? me.night?.use;
      const ability=me.sheet.ability;
      const home='R:'+me.id;
      const local=selId.startsWith('L');
      const owner=local?null:getPl(selId.slice(2));
      if(use && ability==='vigiar' && (local||owner?.alive && selId!==home))return ['a.target',selId,'Vigiar aqui'];
      if(use && ['atacar','visitar','proteger'].includes(ability)){
        if(!owner?.alive)return null;
        if(ability==='proteger'){
          if(owner.id===me.sheet.flags.lastProtected || (selId===home && me.sheet.flags.selfProtectUsed))return null;
        } else if(selId===home)return null;
        return ['a.target',owner.id,'Selecionar '+owner.charName];
      }
      if(local || selId===home)return ['a.go',local?selId:'stay','Passar a noite aqui'];
      return null;
    };
    const dest=choice();
    if (selId) {
      const mk = markersOf(v).filter((x) => x && x.node === selId);
      const cl = cluesAt(myClues, selId);
      info = h('div', { class: 'card inner' },
        h('div', { class: 'row between' }, h('b', null, nodeLabel(selId)), h('button', { class: 'small ghost', onclick: () => { delete S.form['mapsel.p']; render(); } }, 'Fechar')),
        dest?h('button',{class:'primary block',onclick:()=>{
          S.form[dest[0]]=dest[1];S.form['a.pick']=dest[0]==='a.go'?'go':'target';
          S.tab='acao';render();
          document.querySelector('.actionPane .locationDetail')?.scrollIntoView({block:'center'});
        }},dest[2]+' →'):null,
        posNode(me.position) === selId ? h('p', null, 'Você está aqui.') : null,
        mk.some((x) => x.kind === 'corpo') ? h('p', null, 'Há um corpo neste lugar.') : null,
        mk.some((x) => x.kind === 'pista') && !cl.length ? h('p', null, 'Há algo aqui... explore para descobrir.') : null,
        cl.length ? h('div', { class: 'stack' }, cl.map((c) => clueItem(c, false))) : null,
        !mk.length && !cl.length && posNode(me.position) !== selId ? h('p', { class: 'muted' }, 'Nada de especial que você saiba.') : null);
    }
    return h('div', { class: 'grid g2' },
      h('div', null, h('div', { class: 'card' }, h('h2', null, v.room.scenario.name),
        mapView({ scope: 'p', selected: selId, position: posNode(me.position), markers: markersOf(v), onNode: (id) => { S.form['mapsel.p'] = id; render(); } }),
        mapLegend(h('span', null, h('i', { class: 'lg here' }), 'você está aqui')),
        info)),
      h('div', null, h('div', { class: 'card' }, h('h2', null, `Pistas que você descobriu (${myClues.length})`),
        h('p', { class: 'muted' }, 'Só você vê isto. Explore o local de uma morte para encontrar pistas. Pistas nunca dizem nomes.'),
        myClues.length ? h('div', { class: 'stack' }, myClues.slice().reverse().map((c) => clueItem(c, false))) : h('p', { class: 'empty' }, 'Nenhuma pista ainda.'))));
  }

  // ------------------------------------------------------------ sala de espera
  function shareBox(v) {
    const link=new URL('./',location.href);
    link.hash=v.room.code;
    const n=v.room.players.length;
    const min=R().MIN_PLAYERS || 3;
    const drafts=v.room.drafts || [];
    const mismatch=drafts.length && drafts.length!==n;
    const start=async()=>{
      if(!await ask(drafts.length?'Sortear as fichas preparadas e começar?':'Gerar e sortear fichas com as configurações atuais?')) return;
      if(!drafts.length && !await act({type:'m_generate'})) return;
      await act({type:'m_start'});
    };
    return h('section',{class:'card hl invitation'},h('h2',null,'Código da sala'),
      h('button',{class:'bigcode','aria-label':'Copiar código '+v.room.code,onclick:()=>copyText(v.room.code)},v.room.code,glyph('copy')),
      h('input',{type:'text',readonly:true,value:link.href,'aria-label':'Convite da sala',onclick:e=>e.target.select()}),
      h('button',{class:'block invite',onclick:()=>copyText(link.href)},'Copiar convite'),
      preview ? h('small',null,'Prévia local · apenas neste computador') : null,
      h('div',{class:'progressline',role:'status'},
        h('span',null,n===1?'1 jogador':n+' jogadores'),
        h('span',null,n<min?(min-n===1?'Falta 1':'Faltam '+(min-n)):mismatch?'Revise as fichas':'Mínimo atingido')),
      h('div',{class:'slots','aria-hidden':'true'}, Array.from({length:min},(_,i)=>h('i',{class:i<n?'filled':''}))),
      v.me.isMestre ? h('button',{class:'primary block',disabled:n<min || !!mismatch,onclick:start},drafts.length?'Começar com as fichas atuais':'Início rápido') : null);
  }

  function fold(key,title,...kids) {
    return h('details',{open:!!S.form[key],ontoggle:e=>{
      if (e.target.isConnected) S.form[key] = e.target.open;
    }},h('summary',null,title),...kids);
  }

  function seedTools(r,editable) {
    const copy = h('button',{class:'small',onclick:async () => {
      const seed = S.view.room.seed;
      try { await navigator.clipboard.writeText(seed); toast('Seed copiada!'); }
      catch { window.prompt('Copie a seed da partida',seed); }
    }},'Copiar seed');
    if (!editable) return copy;
    const load = async () => {
      const seed = (S.form.seed || '').trim();
      if (!seed) return toast('Cole uma seed para continuar.','err');
      if (r.drafts.length && !await ask('Substituir o mapa e as fichas pela configuração da seed?')) return;
      if (await act({type:'m_seed',seed},'Configuração restaurada.')) {
        delete S.form.seed;
        S.form.import = false;
        renderSoon();
      }
    };
    return h('div',{class:'card'},
      h('div',{class:'row between'},h('h2',null,'Seed da partida'),copy),
      h('p',{class:'muted'},'Salva cenário, mapa e fichas. Só para o mestre.'),
      h('input',{type:'text',readonly:true,value:r.seed,'aria-label':'Seed atual',class:'seed',onclick:e=>e.target.select()}),
      fold('import','Usar outra seed',h('div',{class:'seedrow'},inp('seed',{placeholder:'Cole a seed CD1-…',max:190000,spell:false,onenter:load}),
        h('button',{onclick:load},'Aplicar'))));
  }

  function mestreLobby(v) {
    const r = v.room; const rules = R();
    const n = r.players.length;
    const sendScenario = () => act({ type: 'm_scenario', name: S.form['sc.name'], locations: Array.from({ length: 7 }, (_, i) => S.form[`sc.l${i}`] || '') });
    const scen = h('div', { class: 'card' },
      h('h2', null, 'Cenário'), previewArt(r),
      label('Modelo'), sel('sc.preset', Object.entries(rules.SCENARIOS).map(([k, s]) => [k, s.name]), {
        def: r.scenarioKey,
        onchange: async (val) => { for (const k of Object.keys(S.form)) if (k.startsWith('sc.') && k !== 'sc.preset') delete S.form[k]; await act({ type: 'm_scenario', preset: val }); },
      }),
      fold('custom','Editar cenário',label('Nome do cenário'), inp('sc.name', { def: r.scenario.name, max: 30, onchange: sendScenario }),
      label('Locais (3 a 7)'),
      h('div', { class: 'grid g3' }, Array.from({ length: 7 }, (_, i) => inp(`sc.l${i}`, { def: r.scenario.locations[i] || '', max: 30, placeholder: `Local ${i + 1}`, onchange: sendScenario })))));

    const drafts = r.drafts || [];
    const gen = r.draftsGen;
    const dField = (i, f, el) => el;
    const draftCards = drafts.map((d, i) => {
      const k = (f) => `d.${gen}.${i}.${f}`;
      const upd = (f) => (val) => act({ type: 'm_draft', index: i, field: f, value: val });
      const ab = rules.ABILITIES[d.ability] || {};
      return h('div', { class: `card inner ${d.ability === 'atacar' ? 'hl' : ''}` },
        h('div', { class: 'row between' }, h('h3', null, `Ficha ${i + 1}`), d.ability === 'atacar' ? h('span', { class: 'pill red' }, 'Assassino') : h('span', { class: 'pill' }, ab.role || '')),
        fold('edit.'+gen+'.'+i,d.charName+' · '+d.refuge,
        h('div', { class: 'grid g2' },
          h('div', null, label('Nome do personagem'), dField(i, 'charName', inp(k('charName'), { def: d.charName, max: 30, onchange: upd('charName') }))),
          h('div', null, label('Refúgio'), inp(k('refuge'), { def: d.refuge, max: 40, onchange: upd('refuge') }))),
        label('Conceito (uma frase)'), inp(k('concept'), { def: d.concept, max: 120, onchange: upd('concept') }),
        label('Motivação secreta'), area(k('motivation'), { def: d.motivation, max: 400, rows: 2, onchange: upd('motivation') }),
        h('div', { class: 'grid g2' },
          h('div', null, label('Habilidade principal'), sel(k('ability'), Object.entries(rules.ABILITIES).map(([key, a]) => [key, `${a.name} — ${a.role} (custo ${a.cost}, stamina ${a.stamina})`]), { def: d.ability, onchange: upd('ability') })),
          h('div', null, label('Passiva'), sel(k('passive'), Object.entries(rules.PASSIVES).map(([key, a]) => [key, a.name]), { def: d.passive, onchange: upd('passive') }))),
        label('Segredo pessoal'), inp(k('secret'), { def: d.secret, max: 300, onchange: upd('secret') }),
        label('Laço (relação com outro personagem)'), inp(k('bond'), { def: d.bond, max: 200, onchange: upd('bond') }),
        label('Itens iniciais (separados por vírgula)'), inp(k('items'), { def: d.items, max: 200, onchange: upd('items') })));
    });

    return h('div', { class: 'grid g2' },
      h('div', null,
        shareBox(v),
        h('div', { class: 'card' },
          h('div', { class: 'row between' }, h('h2', null, `Jogadores (${n})`), h('span',{class:'muted'},'Até 16 pessoas')),
          n ? h('div', { class: 'plist' }, r.players.map((p) => playerItem(p, h('button', { class: 'small danger', style: 'margin-top:6px', onclick: async () => { if (await ask(`Remover ${p.name}?`)) act({ type: 'm_kick', pid: p.id }); } }, 'Remover'))))
            : h('p', { class: 'empty' }, 'Aguardando jogadores…')),
        scen,
        h('div', { class: 'card' },
          h('div', { class: 'row between' }, h('h2', { style: 'margin:0' }, 'Mapa (prévia)'),
            h('button', { class: 'small', disabled: !getMap(), onclick: () => act({ type: 'm_map_regen' }, 'Novo mapa gerado.') }, 'Gerar outro mapa')),
          h('p', { class: 'muted' }, 'Os refúgios aparecem no início da partida.'),
          mapView({ scope: 'lobby' }))),
      h('div', null,
        seedTools(r,true),
        h('div', { class: 'card' },
          h('h2', null, 'Fichas'),
          h('p', { class: 'muted' }, 'Gere as fichas e sorteie os personagens.'),
          label('Assassinos ao gerar fichas'),
          sel('cfg.assassins', [1, 2, 3, 4, 5].map((x) => [String(x), String(x)]), { def: String(r.config.assassins), onchange: (val) => act({ type: 'm_config', assassins: Number(val) }) }),
          h('div', { class: 'row', style: 'margin-top:10px' },
            h('button', { onclick: async () => { if (!drafts.length || await ask('Gerar novas fichas? As edições atuais serão perdidas.')) act({ type: 'm_generate' }, 'Fichas geradas.'); }, disabled: !n }, drafts.length ? 'Gerar de novo' : `Gerar ${n || ''} fichas`),
            h('button', { class: 'primary', disabled: drafts.length !== n || n < (rules.MIN_PLAYERS || 3), onclick: async () => { if (await ask('Sortear as fichas entre os jogadores e começar a partida?')) act({ type: 'm_start' }); } }, 'Sortear e começar')),
          drafts.length && drafts.length !== n ? h('p', { class: 'banner' }, `A configuração pede ${drafts.length} jogadores. Ajuste o grupo ou gere novas fichas.`) : null,
          null),
        draftCards));
  }

  function playerLobby(v) {
    return h('div', { class: 'wrap narrow', style: 'padding:0' },
      shareBox(v),
      previewArt(v.room),
      h('div', { class: 'card hl' }, h('h2', null, v.room.mestreClaimed
        ? `Mestre · ${v.room.mestreName}` : 'Aguardando um mestre'),
        h('p', {class:'muted'}, v.room.mestreClaimed
          ? v.room.scenario.name : 'Quem entrar agora pode escolher ser mestre.')),
      h('div', { class: 'card' }, h('h2', null, `Jogadores (${v.room.players.length})`), h('div', { class: 'plist' }, v.room.players.map((p) => playerItem(p)))),
      getMap() ? h('div', { class: 'card' }, h('h3', null, 'Mapa (prévia)'), mapView({ scope: 'lobby' })) : null,
      h('div', { class: 'card' }, h('h3', null, 'Chat da sala'), chatView(v, 'vila')));
  }

  // ------------------------------------------------------------ jogador: ações por fase
  function playerAction(v) {
    const r = v.room; const me = v.me; const s = me.sheet; const rules = R();
    if (r.phase === 'fim') return revealView(v);
    if (!me.alive) {
      return h('div', null, h('div', { class: 'card hl' }, h('h2', null, 'Você é um(a) assistente'),
        h('p', null, 'Seu personagem morreu, mas você não fica de fora: acompanhe a partida, converse com os outros mortos e o mestre no chat dos mortos e, se o mestre pedir, narre um local ou interprete um NPC.')),
      h('div',{class:'card'},mapView({scope:'observer',markers:markersOf(v)})),
      h('div', { class: 'card' }, h('h3', null, 'Chat dos mortos'), chatView(v, 'mortos')));
    }
    const ab = rules.ABILITIES[s.ability] || {};
    const status = h('div', { class: 'card inner row between identity' },
      h('div', { class: 'row' }, h('b', null, s.charName), statusPill(s.status), h('span', { class: 'muted' }, 'Stamina'), pips(s.stamina, s.maxStamina)),
      h('div', { class: 'muted' }, `${ab.name}: custo ${me.cost}${s.status === 'ferido' ? ' (+1 por estar ferido)' : ''}`));
    let main;
    if (r.phase === 'exploracao') main = explorationForm(v);
    else if (r.phase === 'julgamento') main = judgmentForm(v);
    else main = nightForm(v);
    const sent = {exploracao:me.exp,julgamento:me.vote,noite:me.night}[r.phase];
    const hint = {exploracao:'Escolha um destino',julgamento:'Registre seu voto',noite:'Decida sua ação noturna'}[r.phase];
    return h('div', {class:'actionPane'}, h('div',{class:'step '+(sent?'done':''),role:'status'},
      sent?glyph('check'):null,sent?'Ação registrada · Aguarde o mestre':hint),status,main,requestCard(v));
  }

  function explorationForm(v) {
    const r = v.room; const me = v.me; const s = me.sheet;
    const opts = me.explorationOptions.map((l) => [l, locLabel(l)]);
    const sub = me.exp;
    const defLoc = sub ? sub.location : opts[0] && opts[0][0];
    ensure('a.loc', defLoc);
    if (!opts.some(([l]) => l === S.form['a.loc']) && opts.length) S.form['a.loc'] = opts[0][0];
    const allowedIds = opts.map(([l]) => l);
    const mapBox = getMap() ? h('div', { class: 'card inner', style: 'margin-bottom:8px' },
      h('div', { class: 'muted', style: 'font-size:.85rem;margin-bottom:4px' }, 'Toque em um local iluminado para ir até lá.'),
      // Na exploração todos partem do próprio refúgio (acordaram lá); me.position já é o destino enviado.
      mapView({ scope: 'exp', caption:'Destino escolhido', allowed: allowedIds, selected: S.form['a.loc'], position: posNode(me.position), markers: markersOf(v),
        onNode: (id) => { if (allowedIds.includes(id)) { S.form['a.loc'] = id; render(); } } }),
      h('small',null,'O círculo azul marca sua posição.')) : null;
    const fields = [
      label('Para onde você vai?'), sel('a.loc', opts, { def: defLoc, onchange: () => render() }),
      label('Ação privada para o mestre'), area('a.action', { def: sub ? sub.action : '', placeholder: 'Ex.: vasculho as gavetas do balcão procurando a chave.' }),
      label('Sua versão pública para o julgamento'), area('a.disguise', { def: sub ? sub.disguise : '', placeholder: 'Ex.: fui rezar na igreja e não vi ninguém.' }),
    ];
    if (s.ability === 'analisar') {
      const targets = r.players.filter((p) => p.id !== me.id && (p.alive || (p.death && p.death.body))).map((p) => [p.id, `${p.charName}${p.alive ? '' : ' (corpo, no refúgio dele)'}`]);
      fields.push(h('hr', { class: 'sep' }), chk('a.anUse', `Usar Analisar corpo (custo ${me.cost}) — o alvo precisa estar no mesmo local; um corpo fica no refúgio da vítima`, sub ? !!sub.analyze : false));
      if (S.form['a.anUse'] && targets.length) fields.push(label('Quem analisar'), sel('a.anTarget', targets, { def: sub && sub.analyze ? sub.analyze : targets[0][0], onchange: () => {} }));
    }
    const submit = () => act({
      type: 'p_explore', location: S.form['a.loc'], action: S.form['a.action'], disguise: S.form['a.disguise'],
      analyze: s.ability === 'analisar' && S.form['a.anUse'] ? S.form['a.anTarget'] : null,
    }, 'Ação de exploração enviada ao mestre.');
    return h('div', { class: 'card hl exploreGrid' },mapBox,h('div', {class:'travel'},
      h('h2', null, 'Plano de exploração'),
      h('p', { class: 'muted' }, 'Quem for ao mesmo local participa da sua cena.'),
      fields,
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'primary', onclick: submit }, sub ? 'Atualizar ação' : 'Enviar ação'),
        sub ? h('span', { class: 'pill green' }, 'Enviada ✓') : h('span', { class: 'pill' }, 'Não enviada'),
        h('span', { class: 'muted' }, `${r.progress.exp}/${r.progress.alive} já enviaram`))));
  }

  function judgmentForm(v) {
    const r = v.room; const me = v.me; const s = me.sheet;
    const alive = r.players.filter((p) => p.alive);
    const opts = [['ninguem', 'Ninguém (abster)']].concat(alive.filter((p) => p.id !== me.id).map((p) => [p.id, p.charName]));
    const voted = me.vote;
    const parts = [
      h('h2', null, 'Depoimentos'),
      h('p', { class: 'muted' }, 'Conversem antes de votar. Em caso de empate, ninguém é eliminado.'),
      h('div', { class: 'plist' }, alive.map((p) => playerItem(p, r.declarations[p.id] ? h('div', { class: 'pre', style: 'margin-top:4px' }, h('b', null, 'Declarou: '), r.declarations[p.id]) : h('div', { class: 'muted', style: 'margin-top:4px' }, 'Não declarou nada.')))),
      h('hr', { class: 'sep' }),
      label('Seu voto'), sel('a.vote', opts, { def: voted ? voted.target : 'ninguem', onchange: () => {} }),
    ];
    if (s.passive === 'vozvila' && !s.flags.vozUsed) parts.push(h('div', { style: 'margin-top:8px' }, chk('a.voz', 'Usar Voz da vila: meu voto vale dobrado (1 vez por partida)', voted ? voted.useVoz : false)));
    parts.push(h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'primary voteAction', onclick: () => act({ type: 'p_vote', target: S.form['a.vote'], useVoz: !!S.form['a.voz'] }, 'Voto registrado.') }, voted ? 'Mudar voto' : 'Votar'),
      voted ? h('span', { class: 'pill green' }, 'Votou ✓') : h('span', { class: 'pill' }, 'Não votou'),
      h('span', { class: 'muted' }, `${r.progress.votes}/${r.progress.alive} votaram`)));
    const cards = [h('div', { class: 'card hl' }, parts)];
    if (s.passive === 'alibi' && !s.flags.alibiUsed) {
      const comp = me.companions.map((id) => getPl(id)).filter(Boolean).map((p) => [p.id, p.charName]);
      cards.push(h('div', { class: 'card' }, h('h3', null, 'Álibi (1 vez)'),
        comp.length ? [h('p', { class: 'muted' }, 'Confirme publicamente que alguém esteve com você hoje. O mestre garante que é verdade.'), sel('a.alibi', comp, { onchange: () => {} }),
          h('button', { style: 'margin-top:8px', onclick: async () => { if (await ask('Usar seu Álibi agora? Só pode uma vez.')) act({ type: 'p_alibi', target: S.form['a.alibi'] }, 'Álibi anunciado.'); } }, 'Usar Álibi')]
          : h('p', { class: 'muted' }, 'Ninguém esteve com você na exploração de hoje.')));
    }
    return h('div',{class:'trialGrid'},h('div',{class:'card'},h('h2',null,'Mapa do julgamento'), 
      mapView({scope:'trial',position:posNode(me.position),markers:markersOf(v)}),
      cluesAt(me.clues,S.form['inspect.trial']).map(c=>clueItem(c,false)),
      h('small',null,'Consulte os locais antes de votar.')),h('div',null,cards));
  }

  function nightForm(v) {
    const r = v.room; const me = v.me; const s = me.sheet; const rules = R();
    const ab = rules.ABILITIES[s.ability] || {};
    const sub = me.night;
    const parts = [h('h2', null, 'Decisão secreta'), h('p', { class: 'muted' }, 'Escolha onde passar a noite e se vai usar sua habilidade.')];
    let use = false;
    let opts=[];
    if (ab.when === 'dia') {
      parts.push(h('p', null, `${ab.name} é usada de dia. À noite você só decide onde ficar.`));
    } else {
      const can = s.stamina >= me.cost;
      parts.push(chk('a.use', `Usar ${ab.name} (custo ${me.cost}; você tem ${s.stamina})`, sub ? sub.use : false));
      if (!can) {
        const check=parts.at(-1).querySelector('input');check.disabled=true;check.checked=false;
        S.form['a.use']=false;
        parts.push(h('p', { class: 'muted' }, 'Stamina insuficiente esta noite.'));
      }
      use = !!S.form['a.use'];
      if (use) {
        const alive = r.players.filter((p) => p.alive);
        if (ab.target === 'local') opts = r.scenario.locations.map((l, i) => [`L${i}`, l]).concat(alive.filter((p) => p.id !== me.id).map((p) => [`R:${p.id}`, `Refúgio de ${p.charName}`]));
        else if (ab.target === 'vivo') opts = alive.filter((p) => !(p.id === me.id && s.flags.selfProtectUsed) && p.id !== s.flags.lastProtected).map((p) => [p.id, p.id === me.id ? `Eu mesmo(a) (1 vez por partida)` : p.charName]);
        else if (ab.target === 'outro') opts = alive.filter((p) => p.id !== me.id).map((p) => [p.id, p.charName]);
        else if (ab.target === 'morto') opts = r.players.filter((p) => !p.alive).map((p) => [p.id, p.charName]);
        if (!opts.length) parts.push(h('p', { class: 'banner' }, 'Não há alvos válidos para sua habilidade.'));
        else parts.push(label(ab.target === 'local' ? 'Local para vigiar' : 'Alvo'), sel('a.target', opts, { def: sub && sub.target ? sub.target : opts[0][0],onchange:()=>{S.form['a.pick']='target';render();} }));
        if (s.ability === 'proteger' && s.flags.lastProtected) { const lp = getPl(s.flags.lastProtected); if (lp) parts.push(h('p', { class: 'muted' }, `Você protegeu ${lp.charName} na última noite: não pode repetir.`)); }
      }
    }
    const target = opts.length ? S.form['a.target'] : null;
    const moves = use && !!target && (['vigiar', 'atacar', 'visitar'].includes(s.ability) || s.ability === 'proteger');
    if (moves) {
      const where = s.ability === 'vigiar' ? locLabel(target) : `Refúgio de ${(getPl(target) || {}).charName || '?'}`;
      parts.push(h('p', { class: 'muted' }, target===me.id?'Você se protege no próprio refúgio.':`Você passará a noite em ${where}.`));
    } else {
      parts.push(label('Onde passar a noite'), sel('a.go', [['stay', 'Ficar no meu refúgio']].concat(r.scenario.locations.map((l, i) => [`L${i}`, `Sair para: ${l}`])), { def: sub ? sub.go : 'stay', onchange: () => {S.form['a.pick']='go';render();} }));
      parts.push(h('p', { class: 'muted' }, 'Sair evita ataques no refúgio. Ficar sem usar habilidade cura ferimentos.'));
    }
    parts.push(h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'primary',disabled:use && !opts.length, onclick: () => act({ type: 'p_night', use, target: use ? S.form['a.target'] : null, go: moves ? 'stay' : S.form['a.go'] }, 'Decisão da noite registrada.') }, sub ? 'Mudar decisão' : 'Confirmar'),
      sub ? h('span', { class: 'pill green' }, 'Confirmado ✓') : h('span', { class: 'pill' }, 'Não confirmado'),
      h('span', { class: 'muted' }, `${r.progress.night}/${r.progress.alive} decidiram`)));
    const home='R:'+me.id;
    const targetNodes=new Map(opts.map(([id])=>[ab.target==='local'?id:'R:'+id,id]));
    const canTarget=use && opts.length>0;
    const picking=canTarget && (moves || S.form['a.pick']!=='go');
    const destinations=new Map([[home,'stay'],...r.scenario.locations.map((_,i)=>['L'+i,'L'+i])]);
    const choices=picking?targetNodes:destinations;
    const field=picking?'a.target':'a.go';
    const selected=Array.from(choices.keys()).find(id=>choices.get(id)===S.form[field]);
    const mode=(key,text)=>h('button',{class:'small','aria-pressed':String(picking===(key==='target')),
      onclick:()=>{ S.form['a.pick']=key;render(); }},text);
    const title=picking?(ab.target==='local'?'Onde vigiar?':'Quem é o alvo?'):'Onde passar a noite?';
    const board=h('section',{class:'nightBoard'},h('h3',null,title),
      canTarget && !moves ? h('div',{class:'switchView pair'},mode('target','Alvo'),mode('go','Destino')):null,
      h('p',{class:'muted'},picking && ab.target!=='local'?'Toque no refúgio para escolher a pessoa. A posição dela é secreta.':picking?'Escolha um local ou refúgio para vigiar.':'Toque em um local ou fique no seu refúgio.'),
      mapView({scope:'night',caption:picking?'Alvo escolhido':'Destino da noite',allowed:[...choices.keys()],
        selected,position:posNode(me.position),markers:markersOf(v),onNode:id=>{
          if(choices.has(id)){S.form[field]=choices.get(id);render();}
        }}));
    const toggle=parts.find(el=>el?.classList?.contains('check'));
    if(toggle) {parts.splice(parts.indexOf(toggle),1);board.insertBefore(toggle,board.firstChild);}
    return h('div',{class:'card hl nightGrid'},board,h('div',{class:'nightChoices'},parts));
  }

  function requestCard(v) {
    const s = v.me.sheet; const r = v.room;
    const memUsed = s.flags.memoriaDay === r.day;
    return h('div', { class: 'card' },
      h('h3', null, 'Falar em segredo com o mestre'),
      area('a.req', { max: 400, rows: 2, placeholder: 'Pergunta, pedido ou algo que você quer fazer na cena...' }),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { onclick: async () => { if (await act({ type: 'p_request', kind: 'livre', text: S.form['a.req'] }, 'Enviado ao mestre.')) { S.form['a.req'] = ''; render(); } } }, 'Enviar ao mestre'),
        s.passive === 'memoria' ? h('button', { disabled: memUsed, onclick: () => act({ type: 'p_request', kind: 'memoria', text: S.form['a.req'] }, 'Pedido de Memória fotográfica enviado.') }, memUsed ? 'Memória fotográfica usada hoje' : 'Usar Memória fotográfica') : null));
  }

  // ------------------------------------------------------------ ficha
  function sheetView(s, { me, room, own, mestre }) {
    if (!s) return h('p', { class: 'empty' }, 'Sem ficha.');
    const rules = R(); const ab = rules.ABILITIES[s.ability] || {}; const pa = rules.PASSIVES[s.passive] || {};
    const f = (k, v, cls) => h('div', { class: `field ${cls || ''}` }, h('div', { class: 'k' }, k), h('div', { class: 'v pre' }, v || '—'));
    const parts = [
      h('div', { class: 'sheet-head' }, f('Nome', s.charName), f('Conceito', s.concept), f('Refúgio', s.refuge)),
      h('div', { style: 'height:8px' }),
      f('Motivação (secreta)', s.motivation, 'secret'),
      h('div', { class: 'grid g2', style: 'margin-top:12px' },
        h('div', { class: 'card inner' }, h('h4', null, 'Corpo'), bodyDiagram(s.marks),
          h('p', { class: 'muted', style: 'font-size:.8rem' }, 'A Arranhão · C Corte · Q Queimadura · H Hematoma. Rosa = visível (todos veem no julgamento). Cinza = oculta (só Analisar corpo revela).'),
          s.marks.length ? h('div', { class: 'marks' }, s.marks.map((m) => markChip(m, true))) : h('p', { class: 'empty' }, 'Nenhuma marca.')),
        h('div', { class: 'stack' },
          h('div', { class: 'card inner' }, h('h4', null, 'Habilidade principal'), h('div', { class: 'row between' }, h('b', null, `${ab.name} — ${ab.role}`), h('span', { class: 'pill' }, `custo ${ab.cost}`)), h('p', null, ab.desc)),
          h('div', { class: 'card inner' }, h('h4', null, 'Passiva'), h('b', null, pa.name), h('p', null, pa.desc),
            usedFlags(s)),
          h('div', { class: 'card inner' }, h('h4', null, 'Stamina e estado'),
            h('div', { class: 'row' }, pips(s.stamina, s.maxStamina), h('span', null, `${s.stamina}/${s.maxStamina}`), statusPill(s.status)),
            h('p', { class: 'muted', style: 'font-size:.82rem' }, 'Recupera 1 por dia ao amanhecer. Ferido: habilidades custam +1 até passar uma noite no refúgio sem usar habilidade.')))),
      h('div', { class: 'grid g2', style: 'margin-top:12px' }, f('Segredo pessoal', s.secret, 'secret'), f('Laço (relação com outro personagem)', s.bond)),
      h('div', { class: 'grid g2', style: 'margin-top:12px' }, f('Itens', (s.items || []).join(', ')), f('Dias vividos / marcas', `${s.daysLived} dia(s) · ${s.marks.length} marca(s)`)),
    ];
    if (own && s.passive === 'ultima' && me.alive && room.phase !== 'fim') {
      parts.push(h('div', { class: 'card inner', style: 'margin-top:12px' }, h('h4', null, 'Última vontade: pista revelada se você morrer'),
        area('w.text', { def: s.will, max: 300, rows: 2 }),
        h('button', { class: 'small', style: 'margin-top:6px', onclick: () => act({ type: 'p_will', text: S.form['w.text'] }, 'Pista salva.') }, 'Salvar pista')));
    } else if (s.will && (mestre || own)) parts.push(f('Última vontade', s.will));
    if (own) {
      const nk = `cd_notes_${room.code}`;
      if (!('n.notes' in S.form)) { try { S.form['n.notes'] = localStorage.getItem(nk) || ''; } catch { S.form['n.notes'] = ''; } }
      const ta = area('n.notes', { max: 4000, rows: 5, placeholder: 'Suas anotações e pistas (ficam só neste aparelho).' });
      ta.addEventListener('input', () => { try { localStorage.setItem(nk, S.form['n.notes']); } catch { /* ignore */ } });
      parts.push(h('div', { class: 'card inner', style: 'margin-top:12px' }, h('h4', null, 'Anotações e pistas'), ta));
    }
    return h('div', { class: own ? 'card' : '' }, parts);
  }
  function usedFlags(s) {
    const fl = s.flags || {}; const out = [];
    if (s.passive === 'pele') out.push(fl.peleUsed ? 'já usada' : 'disponível');
    if (s.passive === 'sorte') out.push(fl.sorteUsed ? 'já usada' : 'disponível');
    if (s.passive === 'vozvila') out.push(fl.vozUsed ? 'já usada' : 'disponível');
    if (s.passive === 'alibi') out.push(fl.alibiUsed ? 'já usado' : 'disponível');
    if (s.ability === 'proteger') out.push(fl.selfProtectUsed ? 'autoproteção já usada' : 'autoproteção disponível');
    return out.length ? h('div', { class: 'row' }, out.map((t) => h('span', { class: 'pill' }, t))) : null;
  }

  // ------------------------------------------------------------ vila, chat, mensagens
  function logView(log) {
    if (!log.length) return h('p', { class: 'empty' }, 'Nada aconteceu ainda.');
    return h('div', { class: 'log', 'data-scroll': 'log' }, log.slice().reverse().map((e) => h('div', { class: `entry ${e.kind}` },
      h('div', { class: 'meta' }, `${e.day ? `Dia ${e.day} · ` : ''}${PHASES[e.phase] || ''} · ${fmtTime(e.ts)}`), h('div', { class: 'pre' }, e.text))));
  }
  function chatView(v, channel) {
    const msgs = (v.room.chat || []).filter((c) => c.channel === channel);
    const key = `chat.${channel}`;
    const send = async () => {
      const t = (S.form[key] || '').trim(); if (!t) return;
      if (await act({ type: 'chat', text: t, channel })) { S.form[key] = ''; render(); }
    };
    const myFrom = (c) => (v.me.isMestre ? c.mestre : (c.from === v.me.name || c.from.endsWith(`(${v.me.name})`)));
    const closed = channel === 'vila' && v.room.phase === 'noite' && !v.me.isMestre;
    return h('div', null,
      h('div', { class: 'chatbox', 'data-scroll': key, 'data-stick': 'bottom' },
        msgs.length ? msgs.map((c) => h('div', { class: `msg ${myFrom(c) ? 'me' : ''} ${c.mestre ? 'mestre' : ''}` }, h('div', { class: 'from' }, `${c.from} · ${fmtTime(c.ts)}`), h('div', { class: 'pre' }, c.text)))
          : h('p', { class: 'empty' }, 'Nenhuma mensagem.')),
      closed ? h('p', { class: 'muted' }, 'À noite a vila dorme: o chat reabre ao amanhecer.')
        : h('div', { class: 'row', style: 'margin-top:8px;flex-wrap:nowrap' }, inp(key, { max: 300, placeholder: 'Escreva uma mensagem...', onenter: send }), h('button', { onclick: send }, 'Enviar')));
  }
  function villageView(v) {
    const r = v.room; const me = v.me;
    const deadMe = !me.isMestre && !me.alive;
    return h('div', { class: 'grid g2' },
      h('div', null,
        r.phase === 'fim' && !me.isMestre ? revealView(v) : null,
        h('div', { class: 'card' }, h('h2', null, `${r.scenario.name}: personagens`), h('div', { class: 'plist' }, r.players.map((p) => playerItem(p)))),
        h('div', { class: 'card' }, h('h3', null, 'Locais'), h('div', { class: 'row' }, r.scenario.locations.map((l) => h('span', { class: 'pill' }, l))))),
      h('div', null,
        h('div', { class: 'card' }, h('h2', null, 'Diário da vila'), logView(r.log)),
        h('div', { class: 'card' }, h('h3', null, deadMe && r.phase !== 'fim' ? 'Chat dos mortos' : 'Chat da vila'), chatView(v, deadMe && r.phase !== 'fim' ? 'mortos' : 'vila')),
        me.isMestre ? h('div', { class: 'card' }, h('h3', null, 'Chat dos mortos (assistentes)'), chatView(v, 'mortos')) : null,
        deadMe && r.phase !== 'fim' ? h('div', { class: 'card' }, h('h3', null, 'Chat da vila (só leitura)'), h('div', { class: 'chatbox' }, (r.chat || []).filter((c) => c.channel === 'vila').map((c) => h('div', { class: 'msg' }, h('div', { class: 'from' }, c.from), h('div', { class: 'pre' }, c.text))))) : null));
  }
  function messagesView(v) {
    const msgs = v.me.msgs.slice().reverse();
    return h('div', { class: 'card' }, h('h2', null, 'Mensagens secretas'),
      h('p', { class: 'muted' }, 'Só você vê isto: resultados das suas habilidades, cenas, marcas novas e mensagens do mestre.'),
      msgs.length ? h('div', { class: 'stack' }, msgs.map((m) => h('div', { class: `priv ${m.from === 'mestre' ? 'mestre' : ''}` },
        h('div', { class: 'muted', style: 'font-size:.75rem' }, `${m.from === 'mestre' ? 'Mestre' : 'Sistema'} · dia ${m.day} · ${fmtTime(m.ts)}`), h('div', { class: 'pre' }, m.text))))
        : h('p', { class: 'empty' }, 'Nenhuma mensagem ainda.'));
  }
  function revealView(v) {
    const r = v.room;
    return h('div', { class: 'card hl' }, h('h2', null, 'Fim de jogo: fichas reveladas'), h('p', null, r.result),
      h('p', { class: 'muted' }, 'Cada jogador vence se cumpriu a própria motivação. Conversem e decidam quem venceu!'),
      h('div', { class: 'stack' }, r.players.map((p) => {
        const s = p.sheet; if (!s) return null; const rules = R();
        return h('div', { class: 'card inner' },
          h('div', { class: 'row between' }, h('b', null, `${s.charName} (${p.name})`), p.alive ? h('span', { class: 'pill green' }, 'Vivo') : h('span', { class: 'pill red' }, 'Morto')),
          h('div', null, h('b', null, `${(rules.ABILITIES[s.ability] || {}).name} — ${(rules.ABILITIES[s.ability] || {}).role}`), ' + ', (rules.PASSIVES[s.passive] || {}).name),
          h('div', { class: 'pre' }, h('b', null, 'Motivação: '), s.motivation),
          h('div', { class: 'pre' }, h('b', null, 'Segredo: '), s.secret),
          h('div', { class: 'pre' }, h('b', null, 'Laço: '), s.bond),
          marksRow(s.marks, true));
      })));
  }

  // ------------------------------------------------------------ mestre: controle
  function mestreControl(v) {
    const r = v.room; const rules = R();
    const alive = r.players.filter((p) => p.alive);
    const pending = (map) => alive.filter((p) => !map[p.id]).map((p) => p.charName);
    let phaseBtn = null; let subs = null;
    if (r.phase === 'exploracao') {
      const miss = pending(r.exp);
      phaseBtn = h('button', { class: 'primary', onclick: async () => { if (!miss.length || await ask(`Ainda não enviaram: ${miss.join(', ')}. Eles ficarão no próprio refúgio. Resolver mesmo assim?`)) act({ type: 'm_resolve_exploration' }); } }, 'Resolver exploração → Julgamento');
      const groups = {};
      for (const p of alive) { const e = r.exp[p.id]; if (!e) continue; (groups[e.location] = groups[e.location] || []).push([p, e]); }
      subs = h('div', null,
        h('h3', null, `Cenas (${r.progress.exp}/${alive.length} enviaram)`),
        miss.length ? h('p', { class: 'muted' }, `Faltam: ${miss.join(', ')}`) : null,
        Object.keys(groups).length ? Object.entries(groups).map(([loc, list]) => h('div', { class: 'card inner' },
          h('div', { class: 'row between' }, h('b', null, locLabel(loc)), /^L\d$/.test(loc) ? msgToLocation(loc) : null),
          list.map(([p, e]) => h('div', { style: 'margin-top:8px' }, h('b', null, cname(p)),
            h('div', { class: 'pre' }, h('span', { class: 'muted' }, 'Faz: '), e.action || '—'),
            h('div', { class: 'pre' }, h('span', { class: 'muted' }, 'Disfarce: '), e.disguise || '—'),
            e.analyze ? h('div', null, h('span', { class: 'pill blue' }, `Analisar corpo em ${(getPl(e.analyze) || {}).charName}`)) : null))))
          : h('p', { class: 'empty' }, 'Nenhuma ação enviada ainda.'));
    } else if (r.phase === 'julgamento') {
      const miss = pending(r.votes);
      phaseBtn = h('button', { class: 'primary', onclick: async () => { if (!miss.length || await ask(`Ainda não votaram: ${miss.join(', ')}. Encerrar mesmo assim?`)) act({ type: 'm_close_vote' }); } }, 'Encerrar votação → Noite');
      subs = h('div', null, h('h3', null, `Votos (${r.progress.votes}/${alive.length})`),
        h('div', { class: 'tablewrap' }, h('table', null, h('tr', null, h('th', null, 'Quem'), h('th', null, 'Vota em')),
          alive.map((p) => { const vt = r.votes[p.id]; return h('tr', null, h('td', null, cname(p)), h('td', null, vt ? (vt.target === 'ninguem' ? 'ninguém' : (getPl(vt.target) || {}).charName) + (vt.useVoz ? ' (Voz da vila ×2)' : '') : h('span', { class: 'muted' }, '—'))); }))));
    } else if (r.phase === 'noite') {
      const miss = pending(r.night);
      phaseBtn = h('button', { class: 'primary', onclick: async () => { if (!miss.length || await ask(`Ainda não decidiram: ${miss.join(', ')}. Eles ficarão no refúgio sem usar habilidade. Resolver mesmo assim?`)) act({ type: 'm_resolve_night' }); } }, 'Resolver a noite → Amanhecer');
      subs = h('div', null, h('h3', null, `Decisões da noite (${r.progress.night}/${alive.length})`),
        h('div', { class: 'tablewrap' }, h('table', null, h('tr', null, h('th', null, 'Quem'), h('th', null, 'Habilidade'), h('th', null, 'Alvo'), h('th', null, 'Onde')),
          alive.map((p) => {
            const n = r.night[p.id]; const ab = rules.ABILITIES[p.sheet.ability] || {};
            if (!n) return h('tr', null, h('td', null, cname(p)), h('td', null, ab.name), h('td', { colspan: 2, class: 'muted' }, 'não decidiu'));
            const tgt = n.use ? (n.target && (n.target.startsWith('L') || n.target.startsWith('R:')) ? locLabel(n.target) : (getPl(n.target) || {}).charName) : '—';
            return h('tr', null, h('td', null, cname(p)), h('td', null, n.use ? h('b', null, ab.name) : h('span', { class: 'muted' }, 'não usa')), h('td', null, tgt || '—'), h('td', null, n.go && n.go !== 'stay' ? locLabel(n.go) : (n.use && ['vigiar', 'atacar', 'visitar', 'proteger'].includes(p.sheet.ability) ? 'vai até o alvo' : 'refúgio')));
          }))));
    } else if (r.phase === 'fim') {
      subs = revealView(v);
    }
    const reqs = r.requests || [];
    return h('div', { class: 'grid g2 command' },
      h('div', null,
        h('div', { class: 'card hl' },
          h('h2', null, r.phase==='fim'?'Resultado':PHASES[r.phase]),
          phaseProgress(r),
          h('p',{class:'muted'},({exploracao:'Agrupe quem escolheu o mesmo local.',julgamento:'O mais votado sai. Em caso de empate, todos ficam.',noite:'Resolva as ações secretas para iniciar um novo dia.'})[r.phase]),
          h('div', { class: 'row' }, phaseBtn,
            r.phase !== 'fim' ? h('button', { class: 'small danger', onclick: async () => { const t = await askText('Encerrar a partida agora. Texto do final (opcional):', ''); if (t !== null) act({ type: 'm_end', text: t }); } }, 'Encerrar partida') : null)),
        r.phase!=='fim'?h('div',{class:'card controlMap'},h('div',{class:'row between'},h('h3',null,'Mapa da partida'),
          h('button',{class:'small',onclick:()=>{S.tab='mapa';render();window.scrollTo(0,0);}},'Posições e pistas')),
          mapView({scope:'control',markers:markersOf(v)})):null,
        h('div', { class: 'card' }, subs || h('p', { class: 'empty' }, '—')),
        h('div', { class: 'card' }, h('h3', null, `Pedidos dos jogadores (${reqs.length})`),
          reqs.length ? reqs.map((q) => h('div', { class: 'card inner' }, h('div', { class: 'muted' }, `${q.from} · dia ${q.day} · ${fmtTime(q.ts)}`), h('div', { class: 'pre' }, q.text),
            area(`rq.${q.id}`, { max: 600, rows: 2, placeholder: 'Resposta secreta (opcional)' }),
            h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'small primary', onclick: () => act({ type: 'm_answer', id: q.id, text: S.form[`rq.${q.id}`] || '' }, 'Respondido.') }, 'Responder e fechar'))))
            : h('p', { class: 'empty' }, 'Nenhum pedido pendente.'))),
      h('div', null,
        h('div', { class: 'card' }, h('h3', null, 'Narração pública'), h('p', { class: 'muted' }, 'Aparece no diário da vila para todos.'),
          area('m.narr', { max: 600, rows: 3, placeholder: 'Ao amanhecer, um grito ecoou pela praça...' }),
          h('button', { style: 'margin-top:8px', onclick: async () => { if (await act({ type: 'm_narrate', text: S.form['m.narr'] }, 'Narrado.')) { S.form['m.narr'] = ''; render(); } } }, 'Publicar')),
        h('div', { class: 'card' }, h('h3', null, 'Mensagem secreta'),
          sel('m.to', r.players.map((p) => [p.id, cname(p)]).concat(r.scenario.locations.map((l, i) => [`L${i}`, `Todos em: ${l}`])), { onchange: () => {} }),
          h('div', { style: 'height:6px' }), area('m.msg', { max: 600, rows: 3, placeholder: 'Você encontra uma carta rasgada sob o banco...' }),
          h('button', { style: 'margin-top:8px', onclick: async () => { if (await act({ type: 'm_msg', to: S.form['m.to'], text: S.form['m.msg'] }, 'Mensagem enviada.')) { S.form['m.msg'] = ''; render(); } } }, 'Enviar em segredo')),
        h('div', { class: 'card' }, h('h3', null, 'Diário da vila'), logView(r.log))));
  }
  function msgToLocation(loc) {
    return h('button', { class: 'small', onclick: () => { S.form['m.to'] = loc; toast('Destinatário selecionado em "Mensagem secreta".'); render(); } }, 'Mensagem para a cena');
  }

  // ------------------------------------------------------------ mestre: jogadores
  function mestrePlayers(v) {
    const r = v.room; const rules = R();
    return h('div', { class: 'grid g2' }, r.players.map((p) => {
      const s = p.sheet; if (!s) return null;
      const id = p.id;
      return h('div', { class: `card ${s.ability === 'atacar' ? 'hl' : ''}` },
        h('div', { class: 'row between' }, h('h2', { style: 'margin:0' }, `${s.charName}`), h('div', { class: 'row' }, h('span', { class: 'muted' }, p.name), h('span', { class: `dot ${p.connected ? 'on' : ''}` }), statusPill(s.status))),
        h('div', { class: 'muted' }, `${(rules.ABILITIES[s.ability] || {}).name} (${(rules.ABILITIES[s.ability] || {}).role}) + ${(rules.PASSIVES[s.passive] || {}).name} · Refúgio: ${s.refuge}`),
        h('details', { style: 'margin-top:8px' }, h('summary', null, 'Ver ficha completa'), sheetView(s, { me: p, room: r, mestre: true })),
        h('hr', { class: 'sep' }),
        p.alive && r.phase !== 'fim' ? h('div', { class: 'stack' },
          h('div', { class: 'row' }, h('b', null, 'Stamina'), pips(s.stamina, s.maxStamina),
            h('button', { class: 'small', disabled: s.stamina <= 0, onclick: () => act({ type: 'm_stamina', pid: id, value: s.stamina - 1 }) }, '−1'),
            h('button', { class: 'small', disabled: s.stamina >= s.maxStamina, onclick: () => act({ type: 'm_stamina', pid: id, value: s.stamina + 1 }) }, '+1'),
            h('button', { class: 'small', onclick: () => act({ type: 'm_status', pid: id, status: s.status === 'ferido' ? 'saudavel' : 'ferido' }) }, s.status === 'ferido' ? 'Curar' : 'Ferir')),
          h('div', null, h('b', null, 'Marcas: '), s.marks.length ? h('div', { class: 'marks' }, s.marks.map((m) => markChip(m, true))) : h('span', { class: 'muted' }, 'nenhuma')),
          h('div', { class: 'row' },
            h('div', { style: 'flex:1;min-width:120px' }, sel(`mk.z.${id}`, [['d6', 'Zona: rolar d6']].concat(Object.entries(rules.ZONES).map(([k, z]) => [k, `${k} ${z}`])), { onchange: () => {} })),
            h('div', { style: 'flex:1;min-width:120px' }, sel(`mk.t.${id}`, Object.entries(rules.MARK_TYPES).map(([k, t]) => [k, `${k} ${t}`]), { onchange: () => {} })),
            h('button', { class: 'small', onclick: () => { const z = S.form[`mk.z.${id}`]; act({ type: 'm_mark', pid: id, zone: z === 'd6' ? 'd6' : Number(z), markType: S.form[`mk.t.${id}`] }, 'Marca adicionada.'); } }, 'Adicionar marca')),
          h('div', { class: 'row', style: 'flex-wrap:nowrap' }, inp(`it.${id}`, { def: (s.items || []).join(', '), max: 300, placeholder: 'Itens, separados por vírgula' }),
            h('button', { class: 'small', onclick: () => act({ type: 'm_items', pid: id, items: (S.form[`it.${id}`] || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8) }, 'Itens atualizados.') }, 'Salvar itens')),
          h('div', { class: 'row', style: 'flex-wrap:nowrap' }, inp(`pm.${id}`, { max: 600, placeholder: `Mensagem secreta para ${s.charName}` }),
            h('button', { class: 'small', onclick: async () => { if (await act({ type: 'm_msg', to: id, text: S.form[`pm.${id}`] }, 'Enviado.')) { S.form[`pm.${id}`] = ''; render(); } } }, 'Enviar')),
          h('button', { class: 'small danger', onclick: async () => { const c = await askText(`Matar ${s.charName} pela história? Causa da morte:`, 'acidente'); if (c !== null) act({ type: 'm_kill', pid: id, cause: c }); } }, 'Matar pela história'))
          : h('p', { class: 'muted' }, p.alive ? '' : `Morto: ${(r.deaths[id] || {}).cause || ''}`),
        h('details', { style: 'margin-top:8px' }, h('summary', null, `Mensagens secretas enviadas a ${s.charName} (${(r.msgs[id] || []).length})`),
          h('div', { class: 'stack', style: 'margin-top:6px;max-height:260px;overflow:auto' }, (r.msgs[id] || []).slice().reverse().map((m) => h('div', { class: `priv ${m.from === 'mestre' ? 'mestre' : ''}` }, h('div', { class: 'muted', style: 'font-size:.72rem' }, `dia ${m.day} · ${fmtTime(m.ts)}`), h('div', { class: 'pre' }, m.text))))));
    }));
  }

  // ------------------------------------------------------------ regras
  function rulesView() {
    const rules = R();
    return h('div', { class: 'grid g2' },
      h('div', null,
        h('div', { class: 'card' }, h('h2', null, 'Como funciona'),
          h('p', null, 'Um mestre conta a história. Cada jogador tem uma motivação secreta, uma habilidade principal e uma passiva. Todos podem mentir. Nenhuma habilidade revela quem é o assassino: a dedução é do grupo.'),
          h('h4', null, 'Rodada'),
          h('p', null, h('b', null, '1. Exploração (dia): '), 'escolha um local, o que faz e o disfarce (o que vai dizer). Quem vai ao mesmo local forma a cena. Analisar corpo é a única habilidade de dia.'),
          h('p', null, h('b', null, '2. Julgamento (dia): '), 'todos mostram as marcas visíveis, debatem e votam. O mais votado é eliminado.'),
          h('p', null, h('b', null, '3. Noite: '), 'em segredo, use a habilidade (se tiver stamina), escolha o alvo e onde dormir.'),
          h('p', null, h('b', null, '4. Amanhecer: '), 'o mestre narra; marcas novas chegam em segredo; todos recuperam 1 de stamina.'),
          h('p', null, 'Ordem da noite: Visitar → Proteger → Atacar → mortes e marcas → informação (Vigiar, Levantamento, Voz dos mortos).'),
          h('p', null, 'Eliminados viram assistentes. Fim padrão: acabam os assassinos ou eles igualam em número os demais. Cada jogador vence cumprindo a própria motivação.')),
        h('div', { class: 'card' }, h('h2', null, 'Marcas no corpo'),
          h('p', null, 'Zonas (d6): 1 Cabeça, 3 Braço esq., 4 Braço dir. são visíveis. 2 Tronco, 5 e 6 Pernas são ocultas.'),
          h('p', null, 'Tipos: A Arranhão (luta), C Corte (lâmina), Q Queimadura (fogo/químico), H Hematoma (golpe/queda).'),
          h('p', null, 'Luta: se um ataque não mata (Pele grossa, Sorte), agressor e alvo ganham uma marca cada. Ataque fatal: a vítima tem marcas e, se reagiu (d6 de 1 a 3), o assassino também.'))),
      h('div', null,
        h('div', { class: 'card' }, h('h2', null, 'Habilidades principais'),
          Object.values(rules.ABILITIES).map((a) => h('div', { class: 'card inner' }, h('div', { class: 'row between' }, h('b', null, `${a.name} — ${a.role}`), h('span', { class: 'muted' }, `custo ${a.cost} · stamina ${a.stamina}`)), h('p', null, a.desc)))),
        h('div', { class: 'card' }, h('h2', null, 'Passivas'),
          Object.values(rules.PASSIVES).map((a) => h('p', null, h('b', null, `${a.name}: `), a.desc)))));
  }

  // ------------------------------------------------------------ início
  function boot() {
    if (localStorage.getItem(prefix+'motion')==='off') document.body.classList.add('still');
    if (!S.token) document.body.classList.add('arrival');
    setTimeout(()=>document.body.classList.remove('arrival'),1400);
    render();
    if (S.token) connect();
  }
  boot();
})();
