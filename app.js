// =============================================================================
// TokenCompare – Vue 3 Composition API (Einseitige Anwendung)
// Datenquelle: OpenRouter API (GET /api/v1/models)
// =============================================================================
const APP_VERSION = '1.1.0';
const { createApp, ref, computed, watch, onMounted, onBeforeUnmount } = Vue;

createApp({
  setup() {
    // =========================================================================
    // Hilfsfunktionen für localStorage (robust gegen deaktivierten Speicher)
    // =========================================================================
    function readJson(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (raw == null) return fallback;
        return JSON.parse(raw);
      } catch (_) {
        return fallback;
      }
    }

    function writeJson(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
    }

    function readFavs() {
      const value = readJson('tc_fav', []);
      return Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
    }

    function readString(key, allowed, fallback) {
      try {
        const val = localStorage.getItem(key);
        return allowed.includes(val) ? val : fallback;
      } catch (_) {
        return fallback;
      }
    }

    function readCompareIdsFromHash() {
      try {
        const m = window.location.hash.match(/^#compare=(.+)$/);
        if (!m) return [];
        return m[1].split(',').map(decodeURIComponent).filter(Boolean).slice(0, 5);
      } catch (_) {
        return [];
      }
    }

    function readCompareIds() {
      const fromHash = readCompareIdsFromHash();
      if (fromHash.length) return fromHash;
      const saved = readJson('tc_cmp', []);
      return Array.isArray(saved) ? saved.filter(id => typeof id === 'string').slice(0, 5) : [];
    }

    // =========================================================================
    // Zustand: Daten & UI
    // =========================================================================
    const items = ref([]);            // Rohdaten (alle Modelle von der API)
    const busy = ref(false);          // Ladezustand (während API-Aufruf)
    const err = ref(null);            // Fehlermeldung bei API-Fehler
    const q = ref('');                // Suchtext für Filterung
    const sk = ref('name');           // Sortierschlüssel (Standard: Name)
    const up = ref(true);             // Sortierrichtung: true = aufsteigend
    const favf = ref(false);          // Nur Favoriten anzeigen
    const pricedf = ref(false);       // Nur Modelle mit Input-Preis anzeigen
    const freef = ref(false);         // Nur kostenlose Modelle ($0 Input)
    const benchf = ref(false);        // Nur Modelle mit Coding-Benchmark
    const cachef = ref(false);        // Nur Modelle mit Cache-Read-Preis
    const provf = ref('');            // Filter: Anbieter
    const modf = ref('');             // Filter: Modalität
    const det = ref(null);            // Detail-Modal: ausgewähltes Modell
    const cl = ref([]);               // Compare-Liste (maximal 5 Modelle)
    const savedCompareIds = ref(readCompareIds());
    const sc = ref(false);            // Compare-Modal sichtbar
    const copied = ref(false);        // Kurzzeitiges Feedback für „Link teilen“
    const favs = ref(readFavs());     // Favoriten-IDs aus localStorage
    const updated = ref('');          // Zeitstempel der letzten API-Aktualisierung
    const searchInput = ref(null);    // Template-Ref für Shortcut „/“

    // =========================================================================
    // Zustand: Einstellungen & Rechner
    // =========================================================================
    const cur = ref(readString('tc_cur', ['USD', 'EUR'], 'USD'));
    const rate = ref(null);           // EUR/USD-Wechselkurs (von open.er-api.com)
    const rateLoading = ref(false);
    const mix = ref(readString('tc_mix', ['chat', 'cached', 'custom'], 'chat'));
    const showCalc = ref(false);
    const calcIn = ref(1);            // Mio Input-Tokens / Monat
    const calcOut = ref(0.3);         // Mio Output-Tokens / Monat
    const calcCache = ref(0);         // Mio Cache-Read-Tokens / Monat

    watch(favs, v => writeJson('tc_fav', v), { deep: true });
    watch(cur, v => { try { localStorage.setItem('tc_cur', v); } catch (_) {} });
    watch(mix, v => { try { localStorage.setItem('tc_mix', v); } catch (_) {} });
    watch(cl, v => {
      const ids = v.map(m => m.id);
      savedCompareIds.value = ids;
      writeJson('tc_cmp', ids);
    }, { deep: true });

    const calcTotal = computed(() => {
      const a = Math.max(0, Number(calcIn.value) || 0);
      const b = Math.max(0, Number(calcOut.value) || 0);
      const c = Math.max(0, Number(calcCache.value) || 0);
      return a + b + c;
    });

    const mixLabel = computed(() => {
      if (mix.value === 'chat') return '70/30';
      if (mix.value === 'cached') return '60/25/15';
      const total = calcTotal.value;
      if (!total) return 'Eigen';
      return `${Math.round((Math.max(0, Number(calcIn.value) || 0) / total) * 100)}/${Math.round((Math.max(0, Number(calcOut.value) || 0) / total) * 100)}/${Math.round((Math.max(0, Number(calcCache.value) || 0) / total) * 100)}`;
    });

    const mixName = computed(() => {
      if (mix.value === 'chat') return 'Chat 70/30 (Input/Output)';
      if (mix.value === 'cached') return 'Cache-Read 60/25/15 (Input/Output/Cache)';
      return `Eigener Monatsmix (${fmtNum(calcIn.value)}M In / ${fmtNum(calcOut.value)}M Out / ${fmtNum(calcCache.value)}M Cache)`;
    });

    const curTitle = computed(() => {
      if (cur.value === 'EUR') return 'Auf USD umschalten';
      if (rateLoading.value) return 'Wechselkurs wird geladen…';
      if (rate.value == null) return 'Wechselkurs nicht verfügbar – klicken zum erneuten Laden';
      return `Auf EUR umschalten (1 USD ≈ ${fmtNum(rate.value)} EUR)`;
    });

    // =========================================================================
    // Abgeleitete Werte
    // =========================================================================
    const cs = computed(() => new Set(cl.value.map(m => m.id)));
    const sorts = [
      { k: 'name', l: 'Name' },
      { k: 'fav', l: 'Favoriten' },
      { k: 'code', l: 'Coding', t: 'Benchmarks stehen vor Metadaten-Hinweisen; unbekannte Werte bleiben am Ende' },
      { k: 'input', l: 'Input' },
      { k: 'output', l: 'Output' },
      { k: 'cached', l: 'Cache Read' },
      { k: 'eff', l: 'Effektiv' },
      { k: 'ctx', l: 'Kontext' },
      { k: 'prov', l: 'Anbieter' }
    ];

    const providers = computed(() => {
      const set = new Set(items.value.map(m => prov(m)).filter(p => p && p !== '—'));
      return [...set].sort((a, b) => a.localeCompare(b, 'de'));
    });

    const activeFavCount = computed(() => {
      if (!items.value.length) return favs.value.length;
      const present = new Set(items.value.map(m => m.id));
      return favs.value.filter(id => present.has(id)).length;
    });

    const staleFavCount = computed(() => Math.max(0, favs.value.length - activeFavCount.value));

    const favCountTitle = computed(() => {
      const base = favf.value ? 'Favoriten-Filter deaktivieren' : 'Nur Favoriten anzeigen';
      return staleFavCount.value > 0
        ? `${base} (${staleFavCount.value} gespeicherte Favoriten nicht mehr im API-Katalog)`
        : base;
    });

    const hasActiveFilters = computed(() => Boolean(
      q.value || favf.value || pricedf.value || freef.value || benchf.value || cachef.value || provf.value || modf.value
    ));

    // Domain-Mapping: API-Slug → Domain für Google Favicon Service
    const domMap = {
      openai:'openai.com',anthropic:'anthropic.com',google:'ai.google.dev',meta:'llama.meta.com',
      mistralai:'mistral.ai',microsoft:'microsoft.com',cohere:'cohere.com',deepseek:'deepseek.com',
      perplexity:'perplexity.ai',together:'together.ai',nvidia:'nvidia.com',
      '01-ai':'01.ai',huggingface:'huggingface.co',databricks:'databricks.com',
      writer:'writer.com',stabilityai:'stability.ai',ai21:'ai21.com',
      xai:'x.ai',inflection:'inflection.ai',liquid:'liquid.ai',
      amazon:'amazon.com',qwen:'qwen.alibaba.com',alibaba:'alibaba.com',
      deepinfra:'deepinfra.com',fireworks:'fireworks.ai',modal:'modal.com',
      lepton:'lepton.ai',replicate:'replicate.com',
    };

    // =========================================================================
    // Daten-Transformation
    // =========================================================================
    function prov(m) {
      const name = String(m?.name || m?.id || '');
      const i = name.indexOf(':');
      return i > 0 ? name.slice(0, i).trim() : m?.id?.split('/')[0] || '—';
    }

    function provIcon(m) {
      const slug = (m.id || '').split('/')[0];
      const d = domMap[slug];
      return d ? 'https://www.google.com/s2/favicons?domain=' + d + '&sz=16' : null;
    }

    function pr(m, t) {
      if (!m?.pricing) return null;
      const field = t === 'cached' ? 'input_cache_read' : t === 'cacheWrite' ? 'input_cache_write' : t;
      const raw = m.pricing[field];
      if (raw == null || raw === '') return null;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 ? value * 1e6 : null;
    }

    function icn(m) {
      const i = m.architecture?.input_modalities || [];
      if (i.includes('audio')) return '🎤';
      if (i.includes('video')) return '🎬';
      if (i.includes('image')) return '🖼️';
      return '📝';
    }

    function tags(m) {
      const i = m.architecture?.input_modalities || [];
      const mod = m.architecture?.modality || '';
      const t = [];
      if (i.length > 1 || mod.includes('+')) t.push('Multimodal');
      else if (i.includes('image') || mod.includes('image')) t.push('Vision');
      else if (i.includes('audio')) t.push('Audio');
      else if (i.includes('video')) t.push('Video');
      else t.push('Text');
      return t;
    }

    function pc(p) {
      const c = ['#818cf8', '#34d399', '#fb7185', '#fbbf24', '#22d3ee', '#a78bfa', '#f472b6', '#a3e635'];
      let h = 0;
      for (let i = 0; i < p.length; i++) h = ((h << 5) - h) + p.charCodeAt(i);
      return c[Math.abs(h) % c.length];
    }

    // =========================================================================
    // UI-Formatierung
    // =========================================================================
    function conv(v) {
      if (v == null) return null;
      if (cur.value !== 'EUR') return v;
      return rate.value != null ? v * rate.value : v;
    }

    // Farbklassen immer auf USD-Basis berechnen, damit EUR-Umschaltung keine Farben verändert.
    function cls(v) {
      if (v == null || !Number.isFinite(v)) return '';
      if (v < 0.5) return 'p1';
      if (v < 2) return 'p2';
      if (v < 10) return 'p3';
      return 'p4';
    }

    function activeCurrencySymbol() {
      return cur.value === 'EUR' && rate.value != null ? '€' : '$';
    }

    function fm(v) {
      if (v == null || !Number.isFinite(v)) return '—';
      const amount = conv(v);
      if (amount == null || !Number.isFinite(amount)) return '—';
      const formatted = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 8 }).format(amount);
      return activeCurrencySymbol() + formatted;
    }

    function fmtNum(v) {
      const num = Number(v);
      if (!Number.isFinite(num)) return '0';
      return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(num);
    }

    function n(nn) {
      if (!nn && nn !== 0) return '—';
      return nn.toLocaleString('de-DE');
    }

    function raw(m) {
      try { return JSON.stringify(m, null, 2) || 'Keine API-Daten'; }
      catch (_) { return 'API-Daten konnten nicht dargestellt werden.'; }
    }

    // =========================================================================
    // Favoriten & Detail-Modal
    // =========================================================================
    function has(m) { return favs.value.includes(m.id); }

    function fav(m) {
      const i = favs.value.indexOf(m.id);
      if (i >= 0) favs.value.splice(i, 1);
      else favs.value.push(m.id);
    }

    function openDetail(m) { det.value = m; }

    // =========================================================================
    // Effektiver Mischpreis / Monatskosten
    // =========================================================================
    function eff(m) {
      const inp = pr(m, 'prompt');
      const out = pr(m, 'completion');
      const cached = pr(m, 'cached');
      if (mix.value === 'chat') {
        if (inp == null || out == null) return null;
        return inp * 0.7 + out * 0.3;
      }
      if (mix.value === 'cached') {
        if (inp == null || out == null || cached == null) return null;
        return inp * 0.6 + out * 0.25 + cached * 0.15;
      }
      const inM = Math.max(0, Number(calcIn.value) || 0);
      const outM = Math.max(0, Number(calcOut.value) || 0);
      const cacheM = Math.max(0, Number(calcCache.value) || 0);
      if (inM + outM + cacheM === 0) return null;
      if ((inM > 0 && inp == null) || (outM > 0 && out == null) || (cacheM > 0 && cached == null)) return null;
      return (inp || 0) * inM + (out || 0) * outM + (cached || 0) * cacheM;
    }

    function effPer1M(m) {
      const total = calcTotal.value;
      const val = eff(m);
      if (val == null || !total) return null;
      return val / total;
    }

    // =========================================================================
    // Event-Handler
    // =========================================================================
    function toggleMix() {
      if (mix.value === 'chat') mix.value = 'cached';
      else if (mix.value === 'cached') mix.value = showCalc.value ? 'custom' : 'chat';
      else mix.value = 'chat';
    }

    function activateCustomMix() {
      mix.value = 'custom';
    }

    async function toggleCur() {
      if (cur.value === 'EUR') {
        cur.value = 'USD';
        return;
      }
      if (rate.value == null) {
        await fetchRate();
        if (rate.value == null) {
          err.value = 'EUR-Wechselkurs konnte nicht geladen werden – Preise bleiben in USD.';
          return;
        }
      }
      cur.value = 'EUR';
    }

    async function fetchRate() {
      rateLoading.value = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const r = await window.fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-cache', signal: controller.signal });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        const eur = Number(d.rates?.EUR);
        if (d.result === 'success' && Number.isFinite(eur) && eur > 0) rate.value = eur;
      } catch (_) {
        // USD bleibt nutzbar, falls der Wechselkursdienst nicht erreichbar ist.
      } finally {
        clearTimeout(timeout);
        rateLoading.value = false;
      }
    }

    function srt(k) {
      if (sk.value === k) up.value = !up.value;
      else {
        sk.value = k;
        up.value = k === 'name' || k === 'prov';
      }
    }

    function ariaSort(k) {
      if (sk.value !== k) return 'none';
      return up.value ? 'ascending' : 'descending';
    }

    function resetFilters() {
      q.value = '';
      favf.value = false;
      pricedf.value = false;
      freef.value = false;
      benchf.value = false;
      cachef.value = false;
      provf.value = '';
      modf.value = '';
    }

    // Tastaturkürzel: Escape schließt Modals, "/" fokussiert die Suche.
    function onKeydown(e) {
      if (e.key === 'Escape') {
        if (det.value) { det.value = null; return; }
        if (sc.value) { sc.value = false; return; }
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target?.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && searchInput.value) {
          e.preventDefault();
          searchInput.value.focus();
        }
      }
    }

    // =========================================================================
    // Gefilterte & sortierte Liste
    // =========================================================================
    const show = computed(() => {
      let l = items.value;
      if (q.value) {
        const s = q.value.trim().toLowerCase();
        if (s) {
          l = l.filter(m =>
            String(m.name || '').toLowerCase().includes(s) ||
            m.id.toLowerCase().includes(s) ||
            String(m.description || '').toLowerCase().includes(s) ||
            prov(m).toLowerCase().includes(s)
          );
        }
      }
      if (favf.value) l = l.filter(m => favs.value.includes(m.id));
      if (pricedf.value) l = l.filter(m => pr(m, 'prompt') != null);
      if (freef.value) l = l.filter(m => pr(m, 'prompt') === 0);
      if (benchf.value) l = l.filter(m => coding(m).kind === 'benchmark');
      if (cachef.value) l = l.filter(m => pr(m, 'cached') != null);
      if (provf.value) l = l.filter(m => prov(m) === provf.value);
      if (modf.value) l = l.filter(m => tags(m).includes(modf.value));
      return l;
    });

    const rows = computed(() => {
      const l = [...show.value];
      const f = new Set(favs.value);
      l.sort((a, b) => {
        if (sk.value === 'name') {
          const af = f.has(a.id) ? 0 : 1;
          const bf = f.has(b.id) ? 0 : 1;
          if (af !== bf) return af - bf;
        }
        let c = 0;
        switch (sk.value) {
          case 'name': c = (a.name || '').localeCompare(b.name || '', 'de'); break;
          case 'prov': c = prov(a).localeCompare(prov(b), 'de'); break;
          case 'fav': {
            const af = f.has(a.id) ? 1 : 0;
            const bf = f.has(b.id) ? 1 : 0;
            if (af !== bf) return up.value ? bf - af : af - bf;
            return (a.name || '').localeCompare(b.name || '', 'de');
          }
          case 'input': return compareNullable(pr(a, 'prompt'), pr(b, 'prompt'), up.value);
          case 'output': return compareNullable(pr(a, 'completion'), pr(b, 'completion'), up.value);
          case 'cached': return compareNullable(pr(a, 'cached'), pr(b, 'cached'), up.value);
          case 'eff': return compareNullable(eff(a), eff(b), up.value);
          case 'code': return compareCoding(a, b, up.value);
          case 'ctx': return compareNullable(a.context_length, b.context_length, up.value);
        }
        return up.value ? c : -c;
      });
      return l;
    });

    function compareNullable(a, b, ascending = true) {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return ascending ? a - b : b - a;
    }

    function compareCoding(a, b, ascending = true) {
      const ra = coding(a), rb = coding(b);
      const rank = { unknown: 0, estimate: 1, benchmark: 2 };
      if (ra.kind === 'unknown' || rb.kind === 'unknown') {
        if (ra.kind === rb.kind) return 0;
        return ra.kind === 'unknown' ? 1 : -1;
      }
      if (ra.kind !== rb.kind) return rank[rb.kind] - rank[ra.kind];
      return compareNullable(ra.score, rb.score, ascending);
    }

    // =========================================================================
    // Compare-Modal: Tabellenzeilen & Bestwerte (mit Gleichstand-Erkennung)
    // =========================================================================
    const cr = computed(() => {
      if (!cl.value.length) return [];
      const r = [
        { k: 'prov', i: '🏢', l: 'Anbieter', c: cl.value.map(m => prov(m)) },
        { k: 'code', i: '💻', l: 'Coding-Einschätzung', c: cl.value.map(m => coding(m).label) },
        { k: 'input', i: '📥', l: 'Input / 1M', c: cl.value.map(m => fm(pr(m, 'prompt'))) },
        { k: 'output', i: '📤', l: 'Output / 1M', c: cl.value.map(m => fm(pr(m, 'completion'))) },
      ];
      if (cl.value.some(m => pr(m, 'cached') != null)) {
        r.push({ k: 'cached', i: '💾', l: 'Cache Read / 1M', c: cl.value.map(m => pr(m, 'cached') != null ? fm(pr(m, 'cached')) : '—') });
      }
      if (cl.value.some(m => pr(m, 'cacheWrite') != null)) {
        r.push({ k: 'cacheWrite', i: '📝', l: 'Cache Write / 1M', c: cl.value.map(m => pr(m, 'cacheWrite') != null ? fm(pr(m, 'cacheWrite')) : '—') });
      }
      r.push({ k: 'eff', i: '💰', l: mix.value === 'custom' ? 'Kosten / Monat' : 'Effektiv / 1M', c: cl.value.map(m => fm(eff(m))) });
      r.push({ k: 'ctx', i: '📐', l: 'Kontext', c: cl.value.map(m => m.context_length ? n(m.context_length) + ' T' : '—') });
      r.push({ k: 'out', i: '📏', l: 'Max Output', c: cl.value.map(m => m.top_provider?.max_completion_tokens ? n(m.top_provider.max_completion_tokens) + ' T' : '—') });
      r.push({ k: 'arch', i: '🏗️', l: 'Architektur', c: cl.value.map(m => m.architecture?.modality || m.architecture?.model_type || '—') });
      if (cl.value.some(m => m.architecture?.tokenizer)) {
        r.push({ k: 'tok', i: '🔤', l: 'Tokenizer', c: cl.value.map(m => m.architecture?.tokenizer || '—') });
      }
      return r;
    });

    function bestValues(rk) {
      if (rk === 'eff') return cl.value.map(m => eff(m));
      if (rk === 'input') return cl.value.map(m => pr(m, 'prompt'));
      if (rk === 'output') return cl.value.map(m => pr(m, 'completion'));
      if (rk === 'cached') return cl.value.map(m => pr(m, 'cached'));
      if (rk === 'cacheWrite') return cl.value.map(m => pr(m, 'cacheWrite'));
      if (rk === 'ctx') return cl.value.map(m => Number.isFinite(m.context_length) ? m.context_length : null);
      if (rk === 'out') return cl.value.map(m => Number.isFinite(m.top_provider?.max_completion_tokens) ? m.top_provider.max_completion_tokens : null);
      return null;
    }

    function best(rk, ci) {
      const vals = bestValues(rk);
      if (!vals) return false;
      const valid = vals.filter(x => x != null && Number.isFinite(x));
      if (!valid.length || vals[ci] == null) return false;
      const target = (rk === 'ctx' || rk === 'out') ? Math.max(...valid) : Math.min(...valid);
      return vals[ci] === target;
    }

    function bestLabel(rk) {
      return (rk === 'ctx' || rk === 'out') ? 'Größter' : 'Günstigster';
    }

    // =========================================================================
    // Coding-Einschätzung
    // =========================================================================
    function coding(m) {
      const raw = m?.benchmarks?.artificial_analysis?.coding_index;
      const index = raw == null || raw === '' ? NaN : Number(raw);
      if (Number.isFinite(index) && index >= 0) {
        const score = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(index);
        return {
          kind: 'benchmark',
          score: index,
          label: 'AA ' + score,
          title: 'OpenRouter-Metadaten: Artificial Analysis Coding Index ' + score + ' (unveränderter Indexwert, kein 5-Sterne-Rating)'
        };
      }

      const text = ((m?.name || '') + ' ' + (m?.id || '') + ' ' + (m?.description || '')).toLowerCase();
      const dedicated = /codestral|wizardcoder|codeqwen|starcoder|deepseek[- ]coder|codegemma|devstral|qwen\w*[- ]coder/i.test(text);
      const coderName = /\bcoder\b|code[-_ ]?gen/i.test(text);
      const codingDescription = /\bcoding\b|code generation|\bprogramming\b|software engineer|software development|coding assistant/i.test(text);
      if (!dedicated && !coderName && !codingDescription) {
        return {
          kind: 'unknown',
          score: null,
          label: 'Keine Daten',
          title: 'Keine Coding-Benchmarkdaten oder eindeutigen Coding-Hinweise gefunden'
        };
      }

      const estimate = dedicated ? 3 : (coderName ? 2 : 1);
      const reason = dedicated ? 'spezialisierter Coding-Modellname' : (coderName ? 'Coding-Hinweis im Modellnamen' : 'Coding-Angabe in der Beschreibung');
      return {
        kind: 'estimate',
        score: estimate,
        label: dedicated ? 'Coding-Fokus' : (coderName ? 'Name-Hinweis' : 'Text-Hinweis'),
        title: 'Metadaten-Hinweis (' + reason + '); keine benchmark-basierte Aussage über die tatsächliche Coding-Leistung'
      };
    }

    // =========================================================================
    // Compare-Liste verwalten (maximal 5 Modelle)
    // =========================================================================
    function compareBtnTitle(m) {
      if (cs.value.has(m.id)) return 'Vom Vergleich entfernen';
      if (cl.value.length >= 5) return 'Maximal 5 Modelle im Vergleich';
      return 'Zum Vergleich hinzufügen';
    }

    function cmp(m) {
      if (cs.value.has(m.id)) {
        cl.value = cl.value.filter(x => x.id !== m.id);
        if (cl.value.length < 2) sc.value = false;
        return;
      }
      if (cl.value.length >= 5) return;
      cl.value.push(m);
      if (cl.value.length >= 2) sc.value = true;
    }

    function rc(m) {
      cl.value = cl.value.filter(x => x.id !== m.id);
      if (cl.value.length < 2) sc.value = false;
    }

    function clearCompare() {
      cl.value = [];
      sc.value = false;
      if (window.location.hash.startsWith('#compare=')) {
        try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (_) {}
      }
    }

    async function copyCompareLink() {
      if (!cl.value.length) return;
      const hash = '#compare=' + cl.value.map(m => encodeURIComponent(m.id)).join(',');
      const url = window.location.origin + window.location.pathname + window.location.search + hash;
      try { window.history.replaceState(null, '', hash); } catch (_) {}
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
        copied.value = true;
        setTimeout(() => { copied.value = false; }, 1800);
      } catch (_) {
        err.value = 'Link konnte nicht automatisch kopiert werden. Er steht jetzt in der Adresszeile.';
      }
    }

    // =========================================================================
    // API-Aufrufe
    // =========================================================================
    async function load() {
      busy.value = true;
      err.value = null;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const r = await window.fetch('https://openrouter.ai/api/v1/models', { cache: 'no-cache', signal: controller.signal });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        if (!Array.isArray(d.data)) throw new Error('Unerwartetes API-Antwortformat');
        const refreshed = d.data.filter(m => m && typeof m === 'object' && typeof m.id === 'string');
        const byId = new Map(refreshed.map(m => [m.id, m]));
        items.value = refreshed;

        const targetIds = cl.value.length ? cl.value.map(m => m.id) : savedCompareIds.value;
        cl.value = targetIds.map(id => byId.get(id)).filter(Boolean).slice(0, 5);
        if (readCompareIdsFromHash().length >= 2 && cl.value.length >= 2) sc.value = true;

        if (det.value) det.value = byId.get(det.value.id) || null;
        if (cl.value.length < 2) sc.value = false;
        updated.value = new Date().toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' });
      } catch (e) {
        err.value = e.name === 'AbortError' ? 'Zeitüberschreitung beim Laden der Modelle.' : 'Fehler: ' + e.message;
      } finally {
        clearTimeout(timeout);
        busy.value = false;
      }
    }

    function refreshAll() {
      load();
      fetchRate();
    }

    onMounted(() => {
      window.addEventListener('keydown', onKeydown);
      refreshAll();
    });

    onBeforeUnmount(() => {
      window.removeEventListener('keydown', onKeydown);
    });

    return {
      appVersion: APP_VERSION,
      items, busy, err, q, sk, up,
      favf, pricedf, freef, benchf, cachef, provf, modf,
      det, cl, sc, copied, favs, updated, searchInput,
      cur, rate, showCalc, calcIn, calcOut, calcCache, calcTotal,
      mix, mixLabel, mixName, curTitle,
      cs, sorts, providers, activeFavCount, favCountTitle, hasActiveFilters,
      prov, provIcon, pr, icn, tags, pc, cls, fm, fmtNum, n, raw,
      has, fav, openDetail, srt, ariaSort, resetFilters,
      show, rows, cr, best, bestLabel, coding,
      compareBtnTitle, cmp, rc, clearCompare, copyCompareLink,
      refreshAll, eff, effPer1M, toggleMix, activateCustomMix, toggleCur
    };
  }
}).mount('#app');
