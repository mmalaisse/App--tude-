// Moteur commun des apps d'expression orale (français et anglais).
// La page définit window.PAROLE = { lang, texts, fillers, modes, ... } avant de charger ce fichier.
(function () {
  const C = window.PAROLE, L = C.t;
  const $ = i => document.getElementById(i);
  let sessions = {}, daily = {}, mode = C.modes[0], prompt = '', rec = null, startT = 0, lastT = 0, gaps = [], finalTxt = '', partialTxt = '', timer = null, target = '';

  // ---------- analyse ----------
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'");
  const words = s => norm(s).match(/[a-z0-9']+/g) || [];
  function analyse(text, secs, pauses) {
    const w = words(text), n = w.length, t = ' ' + w.join(' ') + ' ';
    const fil = {};
    C.fillers.forEach(f => { const re = new RegExp(' ' + norm(f).replace(/ /g, ' ') + ' ', 'g'); const k = (t.match(re) || []).length; if (k) fil[f] = k; });
    const nf = Object.values(fil).reduce((a, b) => a + b, 0);
    let rep = 0; for (let i = 1; i < n; i++) if (w[i] === w[i - 1] && w[i].length > 2) rep++;
    const content = w.filter(x => x.length > 3 && !C.stop.includes(x));
    const uniq = new Set(content).size, richesse = content.length ? uniq / content.length : 0;
    const min = Math.max(secs, 1) / 60, wpm = Math.round(n / min);
    const longP = (pauses || []).filter(p => p > 2.5).length, goodP = (pauses || []).filter(p => p >= 0.6 && p <= 2.5).length;
    const freq = {}; content.forEach(x => freq[x] = (freq[x] || 0) + 1);
    const tops = Object.entries(freq).filter(e => e[1] > 2).sort((a, b) => b[1] - a[1]).slice(0, 5).map(e => e[0]);
    const [lo, hi] = C.pace;
    let s = 100;
    s -= Math.min(45, nf / Math.max(min, .25) * 3);
    s -= wpm < lo ? Math.min(15, (lo - wpm) / 3) : wpm > hi ? Math.min(15, (wpm - hi) / 3) : 0;
    s -= Math.min(10, rep * 3) + Math.min(10, longP * 3);
    s += Math.min(8, (richesse - .55) * 30);
    if (n < 15) s -= 20;
    return { mots: n, secondes: Math.round(secs), wpm, tics: fil, nbTics: nf, ticsMin: +(nf / Math.max(min, .25)).toFixed(1), repetitions: rep, richesse: Math.round(richesse * 100), pausesLongues: longP, bonnesPauses: goodP, motsRepetes: tops, score: Math.max(0, Math.min(100, Math.round(s))), mesurePauses: !!(pauses && pauses.length) };
  }
  // comparaison texte lu / texte cible (prononciation)
  function compare(said, ref) {
    const a = words(ref), b = words(said), used = new Array(b.length).fill(false);
    let j = 0; const res = a.map(x => { for (let k = j; k < Math.min(b.length, j + 4); k++) if (!used[k] && (b[k] === x || lev(b[k], x) <= (x.length > 5 ? 1 : 0))) { used[k] = true; j = k + 1; return [x, true]; } return [x, false]; });
    return { mots: res, juste: Math.round(res.filter(r => r[1]).length / Math.max(res.length, 1) * 100) };
  }
  function lev(a, b) { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; }

  // ---------- micro ----------
  let dict = null, SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  (async () => { try { dict = await window.claude?.use?.('dictation'); } catch { } if (dict) { dict.onPartial(e => { mark(); partialTxt = e.text; live(); }); dict.onFinal(e => { mark(); finalTxt += e.text; partialTxt = ''; live(); }); dict.onState(e => { if (e.state === 'idle' && rec === 'dict') stopped(e.reason); }); } setMicLabel(); })();
  function setMicLabel() { $('micInfo').textContent = dict ? L.micDict : SR ? L.micBrowser : L.micNone; }
  function mark() { const now = performance.now(); if (lastT) { const g = (now - lastT) / 1000; if (g > .6) gaps.push(+g.toFixed(2)); } lastT = now; }
  function live() { $('live').textContent = (finalTxt + ' ' + partialTxt).trim() || L.listening; }
  let srObj = null;
  function start() {
    finalTxt = ''; partialTxt = ''; gaps = []; lastT = 0; startT = performance.now();
    $('live').textContent = L.listening; $('rec').textContent = L.stop; $('rec').classList.add('on'); $('result').innerHTML = '';
    timer = setInterval(() => { const s = (performance.now() - startT) / 1000; $('clock').textContent = Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); if (mode.secs && s >= mode.secs) stop(); }, 250);
    if (dict) { rec = 'dict'; dict.start({ language: C.lang.slice(0, 2) }).catch(e => { if (e.code === 'unavailable' || e.code === 'not_granted') { dict = null; setMicLabel(); fallbackSR(); } else stopped(e.code); }); return; }
    fallbackSR();
  }
  function fallbackSR() {
    if (!SR) { rec = null; clearInterval(timer); $('rec').textContent = L.rec; $('rec').classList.remove('on'); $('live').textContent = L.typeIt; $('typed').focus(); return; }
    rec = 'sr'; srObj = new SR(); srObj.lang = C.lang; srObj.continuous = true; srObj.interimResults = true;
    srObj.onresult = e => { mark(); let f = '', p = ''; for (const r of e.results) (r.isFinal ? (f += r[0].transcript + ' ') : (p += r[0].transcript)); finalTxt = f; partialTxt = p; live(); };
    srObj.onerror = e => { if (e.error === 'not-allowed' || e.error === 'audio-capture') { SR = null; setMicLabel(); } stopped(e.error); };
    srObj.onend = () => { if (rec === 'sr') stopped('end'); };
    try { srObj.start(); } catch (e) { stopped('err'); }
  }
  async function stop() { const r = rec; rec = r ? 'stopping' : null; if (r === 'dict') { try { await dict.stop(); } catch { } } if (r === 'sr' && srObj) try { srObj.stop(); } catch { } stopped('stopped'); }
  function stopped(reason) {
    if (rec === null && !timer) return; const secs = (performance.now() - startT) / 1000; clearInterval(timer); timer = null; const was = rec; rec = null;
    $('rec').textContent = L.rec; $('rec').classList.remove('on');
    const txt = (finalTxt + ' ' + partialTxt).trim();
    if (!txt) { $('live').textContent = reason === 'not_granted' || reason === 'not-allowed' ? L.micRefused : L.nothing; return; }
    $('typed').value = txt; finish(txt, secs, gaps.slice());
  }

  // ---------- résultat ----------
  async function finish(txt, secs, pauses) {
    const a = analyse(txt, secs, pauses);
    let cmp = null; if (mode.read && target) cmp = compare(txt, target);
    const id = Store.id(), s = { date: today(), t: Date.now(), mode: mode.id, sujet: prompt || target, texte: txt, ...a, juste: cmp ? cmp.juste : null };
    sessions[id] = s; showResult(s, cmp); renderStats(); await Store.put('sessions', id, s);
    if (C.autoFeedback !== false) feedback(id);
  }
  function showResult(s, cmp) {
    const tics = Object.entries(s.tics).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<span class="tic">${esc(k)} ×${v}</span>`).join('') || `<span class="ok">${L.noTics}</span>`;
    $('result').innerHTML = `<div class="score"><b>${cmp ? cmp.juste : s.score}</b><span>${cmp ? L.accuracy : L.score}</span></div>
      <div class="kpis">${kpi(L.pace, s.wpm + ' ' + L.wpm, C.pace[0] <= s.wpm && s.wpm <= C.pace[1])}${kpi(L.ticsMin, s.ticsMin, s.ticsMin < 2)}${kpi(L.vocab, s.richesse + ' %', s.richesse >= 60)}${s.mesurePauses ? kpi(L.pauses, s.bonnesPauses + ' / ' + s.pausesLongues + ' ' + L.tooLong, s.pausesLongues === 0) : kpi(L.pauses, '—', true)}</div>
      ${cmp ? `<p class="read">${cmp.mots.map(([w, ok]) => `<span class="${ok ? 'good' : 'miss'}" data-say="${esc(w)}">${esc(w)}</span>`).join(' ')}</p><p class="status">${L.missHint}</p>` : ''}
      <h4>${L.ticsTitle}</h4><div class="tics">${tics}</div>
      ${s.motsRepetes.length ? `<h4>${L.repeated}</h4><p>${s.motsRepetes.map(esc).join(', ')}</p>` : ''}
      <h4>${L.coach}</h4><div id="fb" class="fb">${L.coachWait}</div>`;
  }
  const kpi = (k, v, ok) => `<div class="kpi ${ok ? 'g' : 'w'}"><small>${k}</small><b>${esc(v)}</b></div>`;
  async function feedback(id) {
    const s = sessions[id];
    const r = await askClaude(C.coachPrompt(s, mode), { modelTier: 'default' });
    const el = $('fb'); if (!el) return;
    if (!r) { el.textContent = L.coachOff; return; }
    el.textContent = r; sessions[id] = { ...s, conseil: r }; await Store.put('sessions', id, sessions[id]);
  }
  document.addEventListener('click', e => { const w = e.target.closest('[data-say]'); if (w) say(w.dataset.say); });

  // ---------- voix modèle ----------
  let tts = null; (async () => { try { tts = await window.claude?.use?.('tts'); } catch { } document.querySelectorAll('.needTts').forEach(b => b.hidden = !tts && !window.speechSynthesis); })();
  async function say(text, rate) {
    if (tts) { try { await tts.speak(text, { language: C.lang.slice(0, 2), rate: rate || 1 }); return; } catch (e) { } }
    if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(text); u.lang = C.lang; u.rate = rate || 1; speechSynthesis.cancel(); speechSynthesis.speak(u); }
  }
  window.PAROLE.say = say;

  // ---------- modes et sujets ----------
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function setMode(id) {
    mode = C.modes.find(m => m.id === id) || C.modes[0];
    document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode.id));
    $('mDesc').textContent = mode.desc; $('clock').textContent = mode.secs ? Math.floor(mode.secs / 60) + ':' + String(mode.secs % 60).padStart(2, '0') : '0:00';
    newPrompt();
  }
  function newPrompt() {
    target = ''; prompt = '';
    if (mode.read) { target = pick(mode.items); $('prompt').innerHTML = `<span class="lbl">${L.readThis}</span><p class="big">${esc(target)}</p>${mode.tip ? `<p class="status">${esc(mode.tip)}</p>` : ''}`; }
    else { prompt = pick(mode.items); $('prompt').innerHTML = `<span class="lbl">${L.yourTopic}</span><p class="big">${esc(prompt)}</p>`; }
    $('listen').hidden = !mode.read;
  }
  $('modes').innerHTML = C.modes.map(m => `<button class="chip" data-mode="${m.id}">${esc(m.name)}</button>`).join('');
  document.addEventListener('click', e => { const m = e.target.closest('[data-mode]'); if (m) setMode(m.dataset.mode); });
  $('next').onclick = newPrompt;
  $('listen').onclick = () => say(target, .9);
  $('rec').onclick = () => (rec ? stop() : start());
  $('analyseTyped').onclick = () => { const t = $('typed').value.trim(); if (!t) return; const secs = +($('typedSecs').value || 0) || Math.max(20, words(t).length / 2.4); finish(t, secs, []); };
  $('aiTopic').onclick = async () => { $('prompt').innerHTML = `<p class="status">${L.thinking}</p>`; const r = await askClaude(C.topicPrompt(mode), { modelTier: 'default' }); if (!r) { newPrompt(); return; } const t = r.trim().replace(/^["«]|["»]$/g, ''); if (mode.read) { target = t; $('prompt').innerHTML = `<span class="lbl">${L.readThis}</span><p class="big">${esc(t)}</p>`; } else { prompt = t; $('prompt').innerHTML = `<span class="lbl">${L.yourTopic}</span><p class="big">${esc(t)}</p>`; } };

  // ---------- vocabulaire du jour ----------
  async function renderDaily() {
    const d = today(); let set = daily[d];
    if (!set) set = { mots: C.words.slice((new Date().getDate() * 3) % C.words.length).concat(C.words).slice(0, 3), source: 'liste' };
    $('words').innerHTML = set.mots.map(w => `<div class="word"><div class="row"><b>${esc(w.mot)}</b><button class="mini needTts" data-say="${esc(w.mot + '. ' + (w.exemple || ''))}" aria-label="${L.hear}">${L.hear}</button></div><p>${esc(w.sens)}</p><p class="ex">${esc(w.exemple || '')}</p></div>`).join('');
  }
  $('newWords').onclick = async () => {
    $('words').innerHTML = `<p class="status">${L.thinking}</p>`;
    const known = Object.values(daily).flatMap(x => x.mots.map(m => m.mot)).slice(-60);
    const r = await askClaude(C.wordsPrompt(known), { modelTier: 'default' });
    try { const j = JSON.parse(r.slice(r.indexOf('['), r.lastIndexOf(']') + 1)); if (Array.isArray(j) && j.length) { daily[today()] = { mots: j.slice(0, 3).map(x => ({ mot: String(x.mot || ''), sens: String(x.sens || ''), exemple: String(x.exemple || '') })), source: 'claude' }; await Store.put('vocabulaire', today(), daily[today()]); } } catch { }
    renderDaily();
  };

  // ---------- progression ----------
  function renderStats() {
    const l = Object.values(sessions).sort((a, b) => a.t - b.t);
    const days = new Set(l.map(s => s.date)); let streak = 0; for (let d = new Date(); days.has(today(d)); d.setDate(d.getDate() - 1)) streak++;
    const last = l.slice(-20);
    $('stats').innerHTML = `${kpi(L.sessions, l.length, true)}${kpi(L.streak, streak + ' ' + L.days, streak > 0)}${kpi(L.avgScore, last.length ? Math.round(last.reduce((a, s) => a + s.score, 0) / last.length) : '–', true)}${kpi(L.ticsMin, last.length ? (last.reduce((a, s) => a + s.ticsMin, 0) / last.length).toFixed(1) : '–', true)}`;
    const W = 100 / Math.max(last.length, 1);
    $('chart').innerHTML = last.map(s => `<i style="height:${Math.max(4, s.score)}%;width:${W}%" title="${esc(s.date)} · ${s.score}"></i>`).join('') || `<p class="status">${L.noSessions}</p>`;
    const tic = {}; l.slice(-30).forEach(s => Object.entries(s.tics || {}).forEach(([k, v]) => tic[k] = (tic[k] || 0) + v));
    $('topTics').innerHTML = Object.entries(tic).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `<span class="tic">${esc(k)} ×${v}</span>`).join('') || `<span class="status">${L.noTicsYet}</span>`;
    $('hist').innerHTML = l.slice(-8).reverse().map(s => `<details class="h"><summary><span>${esc(s.date)} · ${esc((C.modes.find(m => m.id === s.mode) || {}).name || '')}</span><b>${s.juste != null ? s.juste + ' %' : s.score}</b></summary><p class="status">${esc(s.sujet || '')}</p><p>${esc(s.texte)}</p>${s.conseil ? `<p class="fb">${esc(s.conseil)}</p>` : ''}</details>`).join('');
  }

  async function load() { [sessions, daily] = await Promise.all([Store.list('sessions'), Store.list('vocabulaire')]); renderStats(); renderDaily(); }
  setMode(C.modes[0].id); renderStats(); renderDaily(); load(); Store.onLive(load);
})();
