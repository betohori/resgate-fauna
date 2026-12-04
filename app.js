'use strict';
/* Resgate de Fauna – protótipo Etapa 1
   Lançamento offline no celular, registro único por animal, validação na hora,
   histórico de alterações e envio confirmado ao OneDrive. */

const VERSAO_APP = '0.8.0';

/* =========================================================
   Utilidades
   ========================================================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hojeISO = () => dataLocalISO(new Date());
function dataLocalISO(d) { const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }
function horaLocal(d = new Date()) { const z = n => String(n).padStart(2, '0'); return `${z(d.getHours())}:${z(d.getMinutes())}`; }
const fmtData = iso => iso ? iso.split('-').reverse().join('/') : '';
const fmtDataHora = iso => { if (!iso) return ''; const d = new Date(iso); return `${fmtData(dataLocalISO(d))} ${horaLocal(d)}`; };
const uidAleatorio = (n = 6) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 86400000);
const clone = o => JSON.parse(JSON.stringify(o));

function toast(t, ms = 2600) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => el.style.display = 'none', ms); }

/* =========================================================
   Banco de dados local (IndexedDB)
   ========================================================= */
/* Modo de teste: banco de dados separado no aparelho; nada se mistura com os registros reais */
const MODO_TESTE = (() => { try { return localStorage.getItem('resgate-modo-teste') === '1'; } catch { return false; } })();
const NOME_DB = MODO_TESTE ? 'resgate-fauna-teste' : 'resgate-fauna';
const DB = {
  db: null,
  abrir(nome = NOME_DB) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(nome, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('kv');
        const ev = db.createObjectStore('eventos', { keyPath: 'uid' });
        ev.createIndex('rid', 'rid'); ev.createIndex('dia', 'dia');
        db.createObjectStore('animais', { keyPath: 'id' });
        const f = db.createObjectStore('fotos', { keyPath: 'uid' });
        f.createIndex('rid', 'rid');
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(stores, modo, fn) {
    if (!this.db) return Promise.reject(new Error('Banco de dados fechado'));
    return new Promise((res, rej) => {
      const t = this.db.transaction(stores, modo);
      let out; const p = fn(t); if (p && p.then) p.then(v => out = v);
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Transação abortada'));
    });
  },
  req: r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }),
  async get(store, key) { return this.tx([store], 'readonly', t => this.req(t.objectStore(store).get(key))); },
  async all(store) { return this.tx([store], 'readonly', t => this.req(t.objectStore(store).getAll())); },
  async put(store, val, key) { return this.tx([store], 'readwrite', t => { key === undefined ? t.objectStore(store).put(val) : t.objectStore(store).put(val, key); }); },
  async byIndex(store, idx, val) { return this.tx([store], 'readonly', t => this.req(t.objectStore(store).index(idx).getAll(val))); },
};

/* =========================================================
   Geografia: UTM, distância, ponto em polígono, KML/KMZ
   ========================================================= */
const Geo = {
  // WGS84 / SIRGAS2000 (diferença desprezível para este uso)
  paraUTM(lat, lon) {
    const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
    const zona = Math.floor((lon + 180) / 6) + 1, lon0 = ((zona - 1) * 6 - 180 + 3) * Math.PI / 180;
    const φ = lat * Math.PI / 180, λ = lon * Math.PI / 180;
    const N = a / Math.sqrt(1 - e2 * Math.sin(φ) ** 2), T = Math.tan(φ) ** 2, C = ep2 * Math.cos(φ) ** 2, A = Math.cos(φ) * (λ - lon0);
    const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * φ - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * φ) + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * φ) - (35 * e2 ** 3 / 3072) * Math.sin(6 * φ));
    let E = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
    let Nn = k0 * (M + N * Math.tan(φ) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
    if (lat < 0) Nn += 10000000;
    const letras = 'CDEFGHJKLMNPQRSTUVWXX'; const letra = letras[Math.floor((lat + 80) / 8)] || '';
    return { zona, letra, E: Math.round(E), N: Math.round(Nn) };
  },
  deUTM(zona, sul, E, N) {
    const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const x = E - 500000, y = sul ? N - 10000000 : N;
    const M = y / k0, mu = M / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
    const φ1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
    const N1 = a / Math.sqrt(1 - e2 * Math.sin(φ1) ** 2), T1 = Math.tan(φ1) ** 2, C1 = ep2 * Math.cos(φ1) ** 2;
    const R1 = a * (1 - e2) / (1 - e2 * Math.sin(φ1) ** 2) ** 1.5, D = x / (N1 * k0);
    const lat = φ1 - (N1 * Math.tan(φ1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
    const lon0 = ((zona - 1) * 6 - 180 + 3) * Math.PI / 180;
    const lon = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(φ1);
    return { lat: lat * 180 / Math.PI, lon: lon * 180 / Math.PI };
  },
  distM(lat1, lon1, lat2, lon2) {
    const R = 6371008.8, r = Math.PI / 180;
    const dφ = (lat2 - lat1) * r, dλ = (lon2 - lon1) * r;
    const h = Math.sin(dφ / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dλ / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  },
  dentroAnel(lat, lon, anel) { // anel: [[lon,lat],...]
    let dentro = false;
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
      const [xi, yi] = anel[i], [xj, yj] = anel[j];
      if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) dentro = !dentro;
    }
    return dentro;
  },
  // distância em metros do ponto até a área (0 se estiver dentro)
  distAteArea(lat, lon, area) {
    if (!area || !area.poligonos || !area.poligonos.length) return null;
    if (area.poligonos.some(p => Geo.dentroAnel(lat, lon, p))) return 0;
    const kx = Math.cos(lat * Math.PI / 180) * 111320, ky = 110574;
    let min = Infinity;
    for (const anel of area.poligonos) for (let i = 0; i < anel.length - 1; i++) {
      const ax = (anel[i][0] - lon) * kx, ay = (anel[i][1] - lat) * ky, bx = (anel[i + 1][0] - lon) * kx, by = (anel[i + 1][1] - lat) * ky;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      min = Math.min(min, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return min;
  },
  /* Aceita Polygon e também caminhos (LineString/LinearRing) desenhados em volta da área, que no Google Earth parecem polígonos */
  lerKML(texto) {
    const doc = new DOMParser().parseFromString(texto, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('KML com erro de formato');
    const pms = [...doc.getElementsByTagNameNS('*', 'Placemark')];
    const pontos = c => c.textContent.trim().split(/\s+/).map(s => s.split(',').map(Number)).filter(p => p.length >= 2 && isFinite(p[0]) && isFinite(p[1])).map(p => [p[0], p[1]]);
    const fechar = pts => { if (pts.length >= 3 && (pts[0][0] !== pts.at(-1)[0] || pts[0][1] !== pts.at(-1)[1])) pts.push(pts[0]); return pts; };
    const out = [];
    for (const pm of pms) {
      const nome = ([...pm.children].find(e => e.localName === 'name')?.textContent || 'Sem nome').trim();
      const aneis = []; let deLinha = false;
      for (const pg of pm.getElementsByTagNameNS('*', 'Polygon')) {
        const ob = pg.getElementsByTagNameNS('*', 'outerBoundaryIs')[0] || pg;
        const c = ob.getElementsByTagNameNS('*', 'coordinates')[0]; if (!c) continue;
        const pts = fechar(pontos(c)); if (pts.length >= 4) aneis.push(pts);
      }
      if (!aneis.length) for (const tag of ['LinearRing', 'LineString']) for (const ln of pm.getElementsByTagNameNS('*', tag)) {
        if (ln.closest && ln.closest('Polygon')) continue;
        const c = ln.getElementsByTagNameNS('*', 'coordinates')[0]; if (!c) continue;
        const pts = fechar(pontos(c)); if (pts.length >= 4) { aneis.push(pts); deLinha = true; }
      }
      // atributos (vindos de shapefile convertido: ExtendedData/SchemaData/SimpleData ou Data/value)
      const atributos = {};
      for (const sd of pm.getElementsByTagNameNS('*', 'SimpleData')) atributos[sd.getAttribute('name')] = sd.textContent.trim();
      for (const d of pm.getElementsByTagNameNS('*', 'Data')) { const v = d.getElementsByTagNameNS('*', 'value')[0]; if (d.getAttribute('name') && v) atributos[d.getAttribute('name')] = v.textContent.trim(); }
      if (aneis.length) out.push({ nome, poligonos: aneis, deLinha, atributos });
    }
    return out;
  },
  async lerKMZ(buf) { // leitor mínimo de ZIP: devolve o texto de TODOS os .kml de dentro do KMZ
    const dv = new DataView(buf); const u8 = new Uint8Array(buf);
    let eocd = -1; for (let i = u8.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('KMZ inválido');
    let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true); const textos = [];
    for (let k = 0; k < n; k++) {
      const metodo = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true);
      const ln = dv.getUint16(p + 28, true), lx = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const nome = new TextDecoder().decode(u8.slice(p + 46, p + 46 + ln));
      if (/\.kml$/i.test(nome)) {
        const lln = dv.getUint16(off + 26, true), llx = dv.getUint16(off + 28, true), ini = off + 30 + lln + llx;
        const dados = u8.slice(ini, ini + tam);
        textos.push(metodo === 0 ? new TextDecoder().decode(dados) : await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
      }
      p += 46 + ln + lx + lc;
    }
    if (!textos.length) throw new Error('Nenhum .kml dentro do KMZ');
    return textos;
  }
};

/* =========================================================
   Cadastros padrão (exemplos – substituir pelos reais)
   ========================================================= */
const PERFIS = { campo: 'Biólogo/auxiliar de campo', vet: 'Veterinário', coordCampo: 'Coordenador de campo', coordTec: 'Coordenador técnico' };
const TIPOS_AREA = { supressao: 'Frente de supressão', soltura: 'Área de soltura', fitofisionomia: 'Fitofisionomia (mapa de vegetação)', cetas: 'CETAS', rodovia: 'Trecho monitorado (rodovia)' };
const DESTINOS = {
  aberto: 'Em aberto (aguardando destino)',
  atendimento: 'Em atendimento no CETAS',
  soltura: 'Soltura',
  obito: 'Óbito',
  eutanasia: 'Eutanásia',
  encaminhamento: 'Encaminhamento a outra instituição'
};
const DESTINOS_FINAIS = ['soltura', 'obito', 'eutanasia', 'encaminhamento'];

// Espécies e status copiados da planilha "DADOS BRUTOS PADRÃO IAT.xlsx" (Etapa 1). Conferir antes de usar.
const ESPECIES_ETAPA1 = [["Akodon sp.","Rato-do-mato","Mamíferos","NA","NA","NA"],["Amphisbaena sp.","Cobra-cega","Répteis","NA","NA","NA"],["Aplastodiscus albosignatus","Perereca-flautinha","Anfíbios","NC","LC","LC"],["Boana bischoffi","Perereca-de-inverno","Anfíbios","NC","LC","LC"],["Boana faber","Sapo-martelo","Anfíbios","NC","LC","LC"],["Bokermannohyla circumdata","Perereca-da-mata","Anfíbios","NC","LC","LC"],["Bothrops jararaca","Jararaca","Répteis","NC","LC","LC"],["Chironius bicarinatus","Cobra-cipó","Répteis","NC","LC","LC"],["Cricetidae","Rato-do-mato","Mamíferos","NA","NA","NA"],["Dipsas alternans","Dormideira","Répteis","NC","LC","LC"],["Dryophylax sp.","Cobra-espada","Répteis","NA","NA","NA"],["Enyalius iheringii","Camaleãozinho","Répteis","NC","LC","LC"],["Haddadus binotatus","Rã-do-folhiço","Anfíbios","NC","LC","LC"],["Ischnocnema henselii","Rã-da-floresta","Anfíbios","NC","LC","LC"],["Oxyrhopus clathratus","Falsa-coral","Répteis","NC","LC","LC"],["Physalaemus lateristriga","Rã-bugio","Anfíbios","NC","LC","LC"],["Placosoma glabellum","Lagarto","Répteis","NC","LC","LC"],["Proceratophrys boiei","Sapo-de-chifres","Anfíbios","NC","LC","LC"],["Rhinella ornata","Sapo-da-floresta","Anfíbios","NC","LC","LC"],["Rhinella sp.","-","Anfíbios","NA","NA","NA"],["Rodentia","-","Mamíferos","NA","NA","NA"],["Salvator merianae","Lagarto-teiú","Répteis","NC","LC","LC"],["Scinax perereca","Perereca","Anfíbios","NC","LC","LC"],["Urostrophus grilli","Papa-vento-do-rabo-rajado","Répteis","NC","LC","LC"],["Urostrophus vautieri","Iguaninha-rajada","Répteis","NC","LC","LC"],
  ["Rhinella icterica","Sapo-cururu","Anfíbios","","",""],["Didelphis aurita","Gambá-de-orelha-preta","Mamíferos","","",""],["Dipsas neuwiedi","Dormideira","Répteis","","",""],["Coendou spinosus","Ouriço-cacheiro","Mamíferos","","",""]];
// Solturas da Etapa 1 (planilha "DADOS BRUTOS PADRÃO IAT.xlsx", colunas de soltura, UTM 22S SIRGAS 2000): [ID, data, espécie, E, N]
const SOLTURAS_ETAPA1 = [["ID 001","2026-08-17","Boana faber",659958,7217285],["ID 002","2026-08-17","Bothrops jararaca",659869,7217286],["ID 003","2026-08-17","Enyalius iheringii",659833,7217224],["ID 004","2026-08-17","Bothrops jararaca",659872,7217290],["ID 005","2026-08-18","Enyalius iheringii",659777,7217179],["ID 006","2026-08-18","Enyalius iheringii",659791,7217212],["ID 007","2026-08-18","Enyalius iheringii",659852,7217281],["ID 009","2026-08-18","Bothrops jararaca",659872,7217290],["ID 015","2026-08-20","Urostrophus grilli",659865,7217244],["ID 017","2026-08-20","Enyalius iheringii",659926,7217286],["ID 018","2026-08-20","Haddadus binotatus",659897,7217256],["ID 020","2026-08-21","Enyalius iheringii",659869,7217248],["ID 021","2026-08-21","Aplastodiscus albosignatus",659856,7217248],["ID 022","2026-08-25","Bothrops jararaca",659778,7217171],["ID 023","2026-08-25","Enyalius iheringii",659672,7217166],["ID 024","2026-08-26","Enyalius iheringii",659728,7217165],["ID 025","2026-08-26","Enyalius iheringii",659756,7217165],["ID 026","2026-08-28","Enyalius iheringii",659532,7217168],["ID 027","2026-08-28","Bothrops jararaca",659616,7217136],["ID 028","2026-08-28","Enyalius iheringii",659336,7217170],["ID 029","2026-08-28","Enyalius iheringii",659588,7217167],["ID 030","2026-09-03","Enyalius iheringii",659784,7217134],["ID 032","2026-09-08","Enyalius iheringii",659851,7217217],["ID 033","2026-09-08","Urostrophus vautieri",659616,7217105],["ID 038","2026-09-14","Haddadus binotatus",659882,7217282],["ID 039","2026-09-15","Enyalius iheringii",659777,7217261],["ID 040","2026-09-15","Ischnocnema henselii",659882,7217282],["ID 041","2026-09-15","Ischnocnema henselii",659540,7217010],["ID 042","2026-09-15","Enyalius iheringii",659771,7217234],["ID 043","2026-09-15","Ischnocnema henselii",659507,7217005],["ID 044","2026-09-15","Rhinella ornata",659882,7217282],["ID 045","2026-09-15","Enyalius iheringii",659780,7217252],["ID 046","2026-09-15","Enyalius iheringii",659768,7217244],["ID 047","2026-09-15","Enyalius iheringii",659819,7217262],["ID 048","2026-09-15","Urostrophus vautieri",659594,7217028],["ID 049","2026-09-15","Enyalius iheringii",659594,7217028],["ID 050","2026-09-15","Enyalius iheringii",659510,7217010],["ID 051","2026-09-16","Ischnocnema henselii",659594,7217027],["ID 052","2026-09-16","Rhinella ornata",659594,7217028],["ID 053","2026-09-16","Enyalius iheringii",659540,7217010],["ID 054","2026-09-16","Enyalius iheringii",659539,7217011],["ID 055","2026-09-16","Enyalius iheringii",659904,7217277],["ID 056","2026-09-16","Enyalius iheringii",659823,7217170],["ID 057","2026-09-16","Enyalius iheringii",659828,7217174],["ID 058","2026-09-16","Enyalius iheringii",659782,7217142],["ID 059","2026-09-17","Enyalius iheringii",659781,7217143],["ID 060","2026-09-17","Bokermannohyla circumdata",659904,7217277],["ID 061","2026-09-17","Ischnocnema henselii",659399,7216988],["ID 062","2026-09-18","Urostrophus grilli",659396,7216986],["ID 063","2026-09-21","Ischnocnema henselii",659726,7217094],["ID 064","2026-09-21","Haddadus binotatus",659728,7217093],["ID 065","2026-09-23","Ischnocnema henselii",659916,7217274],["ID 066","2026-09-23","Urostrophus vautieri",659913,7217275],["ID 067","2026-09-23","Urostrophus vautieri",659913,7217275],["ID 069","2026-09-24","Ischnocnema henselii",659382,7216984],["ID 070","2026-09-24","Urostrophus vautieri",659162,7217234],["ID 071","2026-09-24","Ischnocnema henselii",659163,7217232],["ID 072","2026-09-24","Proceratophrys boiei",659170,7217247],["ID 073","2026-09-25","Physalaemus lateristriga",659163,7217232],["ID 074","2026-09-25","Rhinella ornata",659165,7217229],["ID 075","2026-09-25","Boana faber",659173,7217223],["ID 076","2026-09-25","Urostrophus vautieri",659141,7217355],["ID 077","2026-09-25","Urostrophus vautieri",659150,7217320],["ID 078","2026-09-25","Urostrophus vautieri",659355,7217010],["ID 079","2026-09-25","Urostrophus vautieri",659381,7216994],["ID 080","2026-09-28","Urostrophus vautieri",659371,7216995],["ID 081","2026-09-28","Urostrophus vautieri",659354,7217009],["ID 082","2026-09-28","Urostrophus vautieri",659355,7217009],["ID 083","2026-09-28","Haddadus binotatus",659125,7217172],["ID 084","2026-09-28","Ischnocnema henselii",659125,7217172],["ID 085","2026-09-28","Enyalius iheringii",659125,7217173],["ID 087","2026-09-29","Urostrophus vautieri",659125,7217172],["ID 088","2026-09-29","Boana bischoffi",659125,7217172],["ID 089","2026-09-29","Urostrophus vautieri",659554,7217018],["ID 090","2026-09-29","Enyalius iheringii",659545,7217015],["ID 091","2026-09-29","Ischnocnema henselii",659545,7217015],["ID 092","2026-09-30","Urostrophus grilli",659544,7217013],["ID 093","2026-09-30","Haddadus binotatus",659890,7217266],["ID 094","2026-10-02","Ischnocnema henselii",659897,7217271],["ID 095","2026-10-02","Rhinella ornata",659898,7217273],["ID 096","2026-10-02","Rhinella ornata",659895,7217253],["ID 097","2026-10-05","Ischnocnema henselii",659084,7217170],["ID 098","2026-10-05","Haddadus binotatus",659093,7217157],["ID 099","2026-10-05","Urostrophus vautieri",659084,7217141],["ID 100","2026-10-05","Urostrophus vautieri",659078,7217197],["ID 102","2026-10-05","Haddadus binotatus",659260,7217058],["ID 103","2026-10-07","Rhinella ornata",659131,7217098],["ID 104","2026-10-07","Haddadus binotatus",659151,7217081],["ID 105","2026-10-07","Enyalius iheringii",659159,7217285],["ID 106","2026-10-07","Haddadus binotatus",659148,7217358],["ID 107","2026-10-08","Enyalius iheringii",659139,7217398],["ID 108","2026-10-08","Haddadus binotatus",659141,7217330],["ID 110","2026-10-08","Urostrophus vautieri",659120,7217414],["ID 111","2026-10-08","Enyalius iheringii",659141,7217361],["ID 112","2026-10-08","Haddadus binotatus",659155,7217288],["ID 113","2026-10-08","Enyalius iheringii",659155,7217287],["ID 114","2026-10-08","Urostrophus vautieri",659765,7217154],["ID 115","2026-10-09","Ischnocnema henselii",659751,7217141],["ID 116","2026-10-09","Urostrophus grilli",659738,7217138],["ID 117","2026-10-09","Enyalius iheringii",659759,7217135],["ID 118","2026-10-09","Ischnocnema henselii",659760,7217134],["ID 119","2026-10-13","Ischnocnema henselii",659882,7217287],["ID 120","2026-10-13","Urostrophus grilli",659881,7217289],["ID 123","2026-10-13","Urostrophus grilli",659485,7216993],["ID 126","2026-10-14","Urostrophus vautieri",659506,7217007],["ID 127","2026-10-15","Ischnocnema henselii",659052,7217124],["ID 128","2026-10-15","Urostrophus grilli",659063,7217114],["ID 129","2026-10-15","Ischnocnema henselii",659063,7217122],["ID 130","2026-10-15","Urostrophus vautieri",659063,7217119],["ID 131","2026-10-15","Urostrophus grilli",659146,7217077],["ID 132","2026-10-19","Urostrophus vautieri",659174,7217075],["ID 133","2026-10-19","Rhinella ornata",659132,7217158],["ID 134","2026-10-19","Haddadus binotatus",659147,7217077],["ID 135","2026-10-19","Urostrophus vautieri",659174,7217075],["ID 136","2026-10-19","Bokermannohyla circumdata",659098,7217158],["ID 137","2026-10-19","Bokermannohyla circumdata",659084,7217140],["ID 138","2026-10-20","Boana faber",659145,7217160],["ID 139","2026-10-20","Enyalius iheringii",659114,7217168],["ID 140","2026-10-20","Urostrophus grilli",659130,7217186],["ID 141","2026-10-20","Urostrophus grilli",659094,7217165],["ID 142","2026-10-20","Urostrophus vautieri",659129,7217184],["ID 143","2026-10-20","Ischnocnema henselii",659495,7216988],["ID 144","2026-10-20","Haddadus binotatus",659482,7216991],["ID 145","2026-10-20","Urostrophus vautieri",659472,7216983],["ID 146","2026-10-21","Boana bischoffi",659494,7216987],["ID 147","2026-10-21","Haddadus binotatus",659462,7216988],["ID 149","2026-10-21","Urostrophus vautieri",659483,7216993],["ID 150","2026-10-22","Enyalius iheringii",659075,7217165],["ID 151","2026-10-22","Haddadus binotatus",659071,7217162],["ID 152","2026-10-22","Physalaemus lateristriga",659075,7217165],["ID 153","2026-10-22","Enyalius iheringii",659060,7217097],["ID 154","2026-10-22","Urostrophus vautieri",659056,7217094],["ID 155","2026-10-26","Enyalius iheringii",659180,7217164],["ID 156","2026-10-26","Bokermannohyla circumdata",659181,7217192],["ID 157","2026-10-27","Proceratophrys boiei",659764,7217149],["ID 158","2026-10-27","Enyalius iheringii",659411,7216972],["ID 160","2026-10-27","Enyalius iheringii",659409,7216972],["ID 161","2026-10-27","Enyalius iheringii",659756,7217149],["ID 162","2026-10-27","Urostrophus vautieri",659192,7217073],["ID 163","2026-10-27","Enyalius iheringii",659131,7217096],["ID 164","2026-10-28","Enyalius iheringii",659194,7217077],["ID 165","2026-10-28","Boana faber",659131,7217099],["ID 166","2026-10-28","Boana bischoffi",659910,7217277],["ID 168","2026-10-30","Boana bischoffi",659062,7217126],["ID 169","2026-10-30","Rhinella sp.",659915,7217243],["ID 170","2026-10-30","Ischnocnema henselii",659913,7217275],["ID 171","2026-11-03","Haddadus binotatus",659074,7217134],["ID 172","2026-11-04","Boana bischoffi",659074,7217132],["ID 175","2026-11-04","Urostrophus vautieri",659909,7217276],["ID 176","2026-11-04","Boana bischoffi",659913,7217274],["ID 177","2026-11-06","Ischnocnema henselii",659911,7217277],["ID 178","2026-11-06","Enyalius iheringii",659909,7217276],["ID 179","2026-11-06","Urostrophus vautieri",659071,7217126],["ID 180","2026-11-11","Boana faber",659906,7217283],["ID 181","2026-11-11","Boana bischoffi",659918,7217282],["ID 182","2026-11-12","Rhinella ornata",659149,7217206],["ID 183","2026-11-12","Urostrophus grilli",659146,7217196],["ID 186","2026-11-13","Chironius bicarinatus",659179,7217171],["ID 187","2026-11-13","Salvator merianae",659877,7217296],["ID 188","2026-11-13","Rhinella ornata",659149,7217206],["ID 190","2026-11-17","Haddadus binotatus",659068,7217542],["ID 191","2026-11-17","Enyalius iheringii",659049,7217512],["ID 193","2026-11-17","Ischnocnema henselii",659044,7217590],["ID 194","2026-11-18","Enyalius iheringii",658907,7217552],["ID 195","2026-11-18","Enyalius iheringii",658972,7217363],["ID 196","2026-11-18","Urostrophus grilli",658899,7217573],["ID 197","2026-11-19","Enyalius iheringii",659005,7217260],["ID 199","2026-11-23","Urostrophus vautieri",659120,7217410],["ID 200","2026-11-23","Bothrops jararaca",659128,7217194],["ID 201","2026-11-23","Boana bischoffi",659120,7217410],["ID 203","2026-11-25","Enyalius iheringii",659018,7217199],["ID 204","2026-11-25","Enyalius iheringii",659019,7217174],["ID 205","2026-11-26","Enyalius iheringii",659013,7217214],["ID 206","2026-11-26","Urostrophus grilli",659023,7217166],["ID 208","2026-11-26","Enyalius iheringii",659007,7217234]];
const GRUPOS = ['Anfíbios', 'Répteis', 'Aves', 'Mamíferos', 'Peixes', 'Invertebrados'];
/* "Massa (g)*" -> { nome: 'Massa (g)', obrig: true, sn: false } */
function medidasDoGrupo(grupo) {
  return (S.cad.listas.medidas?.[grupo] || []).map(t => {
    const obrig = /\*\s*$/.test(t), nome = t.replace(/\*\s*$/, '').replace(/\./g, '').trim();
    return { nome, obrig, sn: /\(s\/n\)/i.test(nome) };
  }).filter(m => m.nome);
}
function todasMedidas() { const v = []; for (const g of GRUPOS) for (const m of medidasDoGrupo(g)) if (!v.includes(m.nome)) v.push(m.nome); return v; }

function cadastrosPadrao() {
  return {
    versao: 1, atualizadoEm: new Date().toISOString(), atualizadoPor: 'modelo inicial',
    equipe: [
      { id: 'P1', nome: 'EXEMPLO – Coordenação Técnica', sigla: 'CT', funcao: 'Biólogo(a)', conselho: 'CRBio', registro: '', ctfValidade: '2027-12-31', artValidade: '2027-12-31', naAA: true, perfil: 'coordTec', ativo: true },
      { id: 'P2', nome: 'EXEMPLO – Bióloga de Campo', sigla: 'BC', funcao: 'Biólogo(a)', conselho: 'CRBio', registro: '', ctfValidade: '2027-12-31', artValidade: '2027-12-31', naAA: true, perfil: 'campo', ativo: true },
      { id: 'P3', nome: 'EXEMPLO – Médico Veterinário', sigla: 'MV', funcao: 'Médico(a) veterinário(a)', conselho: 'CRMV', registro: '', ctfValidade: '2027-12-31', artValidade: '2027-12-31', naAA: true, perfil: 'vet', ativo: true },
    ],
    especies: ESPECIES_ETAPA1.map(([c, p, g, b, r, i], k) => ({ id: 'E' + (k + 1), cientifico: c, popular: p, grupo: g, origem: 'Nativa', ameacaBR: b, ameacaPR: r, iucn: i })),
    areas: [],
    listas: {
      campanhas: ['Supressão', 'Limpeza'],
      metodologias: ['Busca ativa', 'Captura manual', 'Armadilha de interceptação e queda', 'Armadilha de contenção (live trap)', 'Rede de neblina', 'Entrega por terceiros', 'Encontro ocasional'],
      fitofisionomias: ['FOM', 'FOM – estágio inicial', 'FOM – estágio médio', 'FOM – estágio avançado', 'Reflorestamento (eucalipto/pinus)', 'Campo / pastagem', 'Área antropizada', 'Área úmida / várzea'],
      condicoes: ['Saudável', 'Ferido', 'Debilitado', 'Morto na captura', 'Não avaliado'],
      marcacoes: ['Sem marcação', 'Microchip', 'Anilha', 'Brinco', 'Corte de escamas', 'Outra'],
      instituicoes: ['MHNCI'],
      metodosEutanasia: [],
      // Medidas da biometria por grupo: "Nome (unidade)"; * no fim = obrigatória quando a biometria é feita
      medidas: {
        'Anfíbios': ['Massa (g)*', 'CRC – comprimento rostro-cloacal (mm)*'],
        'Répteis': ['Massa (g)*', 'CRC – comprimento rostro-cloacal (mm)*', 'Comprimento da cauda (mm)*', 'Cauda autotomizada/regenerada (s/n)'],
        'Aves': ['Massa (g)*', 'Asa – corda alar (mm)*', 'Cauda (mm)', 'Tarso (mm)', 'Cúlmen (mm)'],
        'Mamíferos': ['Massa (g)*', 'Comprimento cabeça-corpo (mm)*', 'Cauda (mm)*', 'Pé posterior (mm)', 'Orelha (mm)', 'Antebraço – morcegos (mm)'],
        'Peixes': ['Massa (g)*', 'Comprimento padrão (mm)*', 'Comprimento total (mm)'],
        'Invertebrados': ['Comprimento (mm)'],
      },
      // Fármacos do Plano de Resgate: "Nome | concentração em mg/mL" (1% = 10 mg/mL). Conferir e completar.
      farmacos: ['Quetamina 10% | 100', 'Xilazina 2% | 20', 'Metadona injetável |', 'Atropina 1% | 10', 'Dipirona (Algivet) |', 'Meloxicam 0,2% | 2', 'Lidocaína 1% | 10', 'Enrofloxacina 2,5% | 25', 'Enrofloxacina 10% | 100', 'Furosemida 10 mg/mL | 10', 'Epinefrina (Adren) 1 mg/mL | 1', 'Cloreto de potássio 19,1% | 191', 'Glicose 50% | 500'],
      vias: ['IM', 'IV', 'SC', 'VO', 'Intracelomática', 'Intracardíaca', 'Tópica', 'Oftálmica', 'Imersão'],
      justificativasBiometria: ['Porte reduzido – risco de lesão na contenção', 'Estresse / risco de descompensação fisiológica', 'Soltura imediata, conforme o Plano de Resgate', 'Animal em óbito ou em estado grave', 'Outra'],
    },
    parametros: {
      // Colunas fixas da planilha do IAT
      empreendimento: 'Ampliação Mina Saivá', faseLicenciamento: 'LI', tipoEstudo: 'Resgate de Fauna', bacia: 'Rio Tacaniça', municipio: 'Rio Branco do Sul',
      proximoNumCampo: 212,
      proximoNumFicha: 77,   // próxima ficha clínica (FC) – a Etapa 1 foi até FC76  // próximo "N° de campo" (ID ###) a ser atribuído na consolidação
      tolCapturaM: 0, tolSolturaM: 0, espacamentoSolturaM: 30, precisaoGpsM: 30, diasAlertaDoc: 30,
      // Sazonalidade (seca/úmida) por mês. Ago–dez copiados da planilha da Etapa 1; completar os demais.
      sazonalidade: { 1: '', 2: '', 3: '', 4: '', 5: '', 6: '', 7: '', 8: 'Seca', 9: 'Seca', 10: 'Seca', 11: 'Seca', 12: 'Seca' },
    }
  };
}
/* completa cadastros antigos com campos novos sem perder nada */
function migrarCadastros(c) {
  const p = cadastrosPadrao();
  c.listas = { ...p.listas, ...c.listas }; c.parametros = { ...p.parametros, ...c.parametros };
  c.listas.medidas = { ...p.listas.medidas, ...(c.listas.medidas || {}) };
  if (!c.listas.metodologias && c.listas.metodos) c.listas.metodologias = c.listas.metodos;
  for (const e of c.especies) e.origem ??= 'Nativa';
  for (const q of c.equipe) q.sigla ??= '';
  return c;
}

/* =========================================================
   Estado global
   ========================================================= */
const S = {
  cad: null,        // cadastros
  disp: null,       // configuração do aparelho
  od: null,         // configuração OneDrive
  animais: [],
};

/* lê os cadastros do banco real (para o modo de teste começar com a equipe, espécies e áreas de verdade) */
function lerCadastrosReais() {
  return new Promise(res => {
    const r = indexedDB.open('resgate-fauna', 1);
    r.onupgradeneeded = () => { r.transaction.abort(); };
    r.onerror = () => res(null);
    r.onsuccess = () => { try { const q = r.result.transaction('kv').objectStore('kv').get('cadastros'); q.onsuccess = () => { res(q.result || null); r.result.close(); }; q.onerror = () => res(null); } catch { res(null); } };
  });
}
async function carregarEstado() {
  if (MODO_TESTE && !(await DB.get('kv', 'cadastros'))) { const real = await lerCadastrosReais(); if (real) await DB.put('kv', clone(real), 'cadastros'); }
  S.cad = migrarCadastros((await DB.get('kv', 'cadastros')) || cadastrosPadrao());
  if (!(await DB.get('kv', 'cadastros'))) await DB.put('kv', S.cad, 'cadastros');
  S.disp = await DB.get('kv', 'dispositivo');
  if (!S.disp) {
    S.disp = { devId: uidAleatorio(4), nome: '', usuarioId: '', contadores: {}, seq: 0, criadoEm: new Date().toISOString() };
    await DB.put('kv', S.disp, 'dispositivo');
  }
  S.od = (await DB.get('kv', 'onedrive')) || { clientId: '', shareUrl: '', driveId: '', folderId: '', tokens: null, ultimoEnvio: null };
  S.animais = await DB.all('animais');
}
const salvarDisp = () => DB.put('kv', S.disp, 'dispositivo');
const salvarOD = () => DB.put('kv', S.od, 'onedrive');
async function salvarCad(motivo) {
  S.cad.versao = (S.cad.versao || 0) + 1; S.cad.atualizadoEm = new Date().toISOString(); S.cad.atualizadoPor = pessoa(S.disp.usuarioId)?.nome || '?';
  await DB.put('kv', S.cad, 'cadastros');
}

const pessoa = id => S.cad.equipe.find(p => p.id === id);
const especie = id => S.cad.especies.find(e => e.id === id);
const area = id => S.cad.areas.find(a => a.id === id);
const usuario = () => pessoa(S.disp.usuarioId);
/* Cópia dos nomes no próprio registro: o dado continua legível mesmo se um aparelho tiver cadastros desatualizados */
function refsDe(r) {
  const e = especie(r.especieId);
  return {
    especie: e ? { cientifico: e.cientifico, popular: e.popular, grupo: e.grupo, ameacaBR: e.ameacaBR, ameacaPR: e.ameacaPR, iucn: e.iucn } : r._ref?.especie,
    coletor: pessoa(r.coletorId)?.nome || r._ref?.coletor, frente: area(r.frenteId)?.nome || r._ref?.frente,
    areaSoltura: area(r.soltura?.areaId)?.nome || r._ref?.areaSoltura, respSoltura: pessoa(r.soltura?.responsavelId)?.nome || r._ref?.respSoltura,
    respEutanasia: pessoa(r.eutanasia?.responsavelId)?.nome || r._ref?.respEutanasia, cadVersao: S.cad.versao
  };
}
const espR = r => especie(r.especieId) || r._ref?.especie || {};
const nomeP = (id, alt) => pessoa(id)?.nome || alt || '';
const nomeA = (id, alt) => area(id)?.nome || alt || '';
const ehCoord = () => ['coordCampo', 'coordTec'].includes(usuario()?.perfil);
const ehCoordTec = () => usuario()?.perfil === 'coordTec';

/* Situação documental de uma pessoa em uma data */
function situacaoPessoa(p, dataISO = hojeISO()) {
  const prob = [], alerta = [];
  if (!p) return { ok: false, prob: ['pessoa não cadastrada'], alerta };
  if (!p.ativo) prob.push('inativo no cadastro');
  if (!p.naAA) prob.push('não incluído(a) na Autorização Ambiental');
  for (const [campo, nome] of [['ctfValidade', 'Certificado do CTF'], ['artValidade', 'ART']]) {
    const v = p[campo];
    if (!v) prob.push(`${nome} sem validade cadastrada`);
    else if (v < dataISO) prob.push(`${nome} vencido(a) em ${fmtData(v)}`);
    else if (diasEntre(dataISO, v) <= S.cad.parametros.diasAlertaDoc) alerta.push(`${nome} vence em ${fmtData(v)} (${diasEntre(dataISO, v)} dias)`);
  }
  return { ok: prob.length === 0, prob, alerta };
}

/* =========================================================
   Registro de eventos (nada é apagado nem sobrescrito)
   ========================================================= */
const padID = n => String(n).padStart(3, '0');
/* Nome do animal na tela: "ID 212 · PA-011226-01" depois da consolidação; só o código antes */
const rotulo = a => a ? (a.numCampo ? `ID ${padID(a.numCampo)}` : a.id) : '';
const rotuloCompleto = a => a.numCampo ? `ID ${padID(a.numCampo)} · ${a.id}` : a.id;

/* Só os campos que mudaram, com o valor real: permite juntar alterações feitas em aparelhos diferentes
   (ex.: o coordenador dá o Nº de campo e o resgatador registra a soltura) sem uma apagar a outra. */
function folhas(o, pre = '', out = {}) {
  for (const [k, v] of Object.entries(o || {})) {
    const c = pre ? `${pre}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) folhas(v, c, out); else out[c] = v;
  }
  return out;
}
function patchDe(antes, depois) {
  const a = folhas(antes), d = folhas(depois), p = {};
  for (const c of new Set([...Object.keys(a), ...Object.keys(d)])) {
    if (c === 'id' || c === 'conflito') continue;
    if (d[c] === undefined && Object.keys(d).some(k => k.startsWith(c + '.'))) continue; // virou objeto: vão os filhos
    if (JSON.stringify(a[c]) !== JSON.stringify(d[c])) p[c] = d[c] === undefined ? null : d[c];
  }
  return p;
}
function aplicarPatch(o, p) {
  for (const c of Object.keys(p).sort((x, y) => y.split('.').length - x.split('.').length)) gravarCaminho(o, c, clone(p[c] ?? null));
  return o;
}

async function registrarEvento({ tipo, rid, snap, antes = null, mud = [], motivo = '', avisos = [] }) {
  S.disp.seq = (S.disp.seq || 0) + 1;
  await salvarDisp();
  const u = usuario();
  const ev = {
    uid: `${S.disp.devId}-${String(S.disp.seq).padStart(6, '0')}`,
    dev: S.disp.devId, devNome: S.disp.nome, seq: S.disp.seq,
    ts: new Date().toISOString(), dia: hojeISO(),
    por: S.disp.usuarioId, porNome: u?.nome || '',
    tipo, rid, snap, patch: antes ? patchDe(antes, snap) : null, mud, motivo, avisos, versaoApp: VERSAO_APP, cadVersao: S.cad.versao, enviado: false
  };
  // evento e estado atual gravados na MESMA transação: ou grava os dois, ou nenhum
  await DB.tx(['eventos', 'animais'], 'readwrite', t => {
    t.objectStore('eventos').put(ev);
    t.objectStore('animais').put(snap);
  });
  const i = S.animais.findIndex(a => a.id === snap.id);
  if (i >= 0) S.animais[i] = snap; else S.animais.push(snap);
  atualizarPendentes();
  return ev;
}

/* Código individual do animal: SIGLA-DDMMAA-NN (sigla de quem lança, data da captura, sequência do dia).
   Gerado no próprio celular, sem sinal, sem depender de outros aparelhos. */
const siglaDe = p => (p?.sigla || '').toUpperCase();
function prefixoCodigo(dataISO) { const [y, m, d] = (dataISO || hojeISO()).split('-'); return `${siglaDe(usuario())}-${d}${m}${y.slice(2)}`; }
function proximoCodigo(dataISO) {
  if (!siglaDe(usuario())) return null;
  const pre = prefixoCodigo(dataISO);
  const usados = S.animais.filter(a => a.id.startsWith(pre + '-')).map(a => Number(a.id.slice(pre.length + 1)) || 0);
  const n = Math.max(S.disp.contadores?.[pre] || 0, ...usados, 0) + 1;
  return `${pre}-${String(n).padStart(2, '0')}`;
}
async function reservarCodigo(dataISO) {
  const c = proximoCodigo(dataISO);
  if (!c) throw new Error('A sua sigla não está cadastrada. Peça ao coordenador técnico (Ajustes › Equipe).');
  S.disp.contadores ??= {}; S.disp.contadores[prefixoCodigo(dataISO)] = Number(c.split('-').pop()); await salvarDisp();
  return c;
}

/* =========================================================
   Validação: impossível = bloqueia; improvável = aviso com justificativa
   ========================================================= */
function novoRegistro() {
  return {
    id: null, dataCaptura: hojeISO(), horaCaptura: horaLocal(), coletorId: S.disp.usuarioId || '', frenteId: S.disp.ultimo?.frenteId || '',
    captura: null, metodo: S.disp.ultimo?.metodo || '', fitofisionomia: S.disp.ultimo?.fitofisionomia || '', especieId: '', condicao: '', sexo: '', faixaEtaria: '',
    biometria: { realizada: '', valores: {}, justificativa: '', obs: '' }, marcacao: { tipo: '', numero: '' }, fotos: [], obs: '',
    destino: { tipo: 'aberto', data: '' },
    soltura: { areaId: '', ponto: null, responsavelId: '' },
    obito: { causa: '' },
    eutanasia: { metodo: '', motivo: '', responsavelId: '' },
    colecao: { destinado: false, tombo: '', instituicao: '', dataEntrega: '' },
    encaminhamento: { instituicao: '', motivo: '' },
    atendimento: { dataEntrada: '' },
    campanha: S.disp.ultimo?.campanha || '', metodoTipo: 'Direto', tipoRegistro: 'Primário', numCampo: null, avisos: [], anulado: false
  };
}

function validar(r) {
  const E = [], A = [], P = S.cad.parametros, hoje = hojeISO();
  const ok = v => v !== undefined && v !== null && String(v).trim() !== '';
  // --- captura
  if (!ok(r.dataCaptura)) E.push('Data da captura é obrigatória.');
  else if (r.dataCaptura > hoje) E.push('A data da captura não pode ser no futuro.');
  if (!ok(r.coletorId)) E.push('Escolha o coletor na lista da equipe.');
  else { const s = situacaoPessoa(pessoa(r.coletorId), r.dataCaptura || hoje); if (!s.ok) E.push(`Coletor irregular na data da captura: ${s.prob.join('; ')}.`); }
  if (!r.captura || !isFinite(r.captura.lat) || !isFinite(r.captura.lon)) E.push('Coordenada de captura é obrigatória (GPS ou digitada). Sem ela o registro não é salvo.');
  else if (Math.abs(r.captura.lat) > 90 || Math.abs(r.captura.lon) > 180) E.push('Coordenada de captura inválida.');
  const frentes = S.cad.areas.filter(a => a.tipo === 'supressao' && a.ativo !== false);
  if (frentes.length && !ok(r.frenteId)) E.push('Escolha a frente de supressão.');
  if (!ok(r.metodo)) E.push('Metodologia empregada é obrigatória.');
  if (!ok(r.campanha)) E.push('Informe a campanha/fase (ex.: Supressão ou Limpeza).');
  if (!ok(r.fitofisionomia)) E.push('Fitofisionomia é obrigatória.');
  if (!ok(r.especieId)) E.push('Escolha a espécie na lista.');
  if (!ok(r.condicao)) E.push('Condição na captura é obrigatória ("Não avaliado" é uma opção).');
  if (!ok(r.sexo)) E.push('Sexo é obrigatório ("Não avaliado" é uma opção).');
  if (!ok(r.faixaEtaria)) E.push('Faixa etária é obrigatória ("Não avaliado" é uma opção).');
  if (!ok(r.marcacao.tipo)) E.push('Marcação é obrigatória (escolha "Sem marcação" se for o caso).');
  else if (r.marcacao.tipo !== 'Sem marcação' && !ok(r.marcacao.numero)) E.push(`Informe o número/código da marcação (${r.marcacao.tipo}).`);
  // biometria
  const bio = r.biometria || {};
  if (!ok(bio.realizada)) E.push('Informe se a biometria foi realizada.');
  else if (bio.realizada === 'Sim') {
    const meds = medidasDoGrupo(espR(r).grupo);
    if (!meds.length && r.especieId) E.push(`Não há medidas cadastradas para o grupo ${espR(r).grupo}. O coordenador técnico define em Ajustes › Listas e limites.`);
    for (const m of meds) {
      const v = bio.valores?.[m.nome];
      if (m.sn) { if (m.obrig && !ok(v)) E.push(`Biometria: informe "${m.nome}".`); continue; }
      if (!ok(v)) { if (m.obrig) E.push(`Biometria: informe ${m.nome}.`); continue; }
      if (!(Number(v) > 0)) E.push(`Biometria: ${m.nome} precisa ser um número maior que zero.`);
    }
  } else {
    if (!ok(bio.justificativa)) E.push('Biometria não realizada: escolha a justificativa.');
    else if (bio.justificativa === 'Outra' && !ok(bio.obs)) E.push('Biometria não realizada: descreva a justificativa.');
  }

  // avisos de captura
  if (r.captura && isFinite(r.captura.lat)) {
    const fr = area(r.frenteId);
    if (fr) {
      const d = Geo.distAteArea(r.captura.lat, r.captura.lon, fr);
      if (d !== null && d > P.tolCapturaM) A.push({ cod: 'captura_fora', texto: `Captura a ${Math.round(d)} m fora do polígono "${fr.nome}" (tolerância: ${P.tolCapturaM} m).` });
    }
    if (r.captura.prec && r.captura.prec > P.precisaoGpsM) A.push({ cod: 'gps_captura', texto: `Precisão do GPS na captura de ±${Math.round(r.captura.prec)} m (limite: ${P.precisaoGpsM} m).` });
  }
  if (r.dataCaptura && r.dataCaptura < hoje && diasEntre(r.dataCaptura, hoje) > 2 && !r.id) A.push({ cod: 'lancamento_tardio', texto: `Captura de ${fmtData(r.dataCaptura)} lançada ${diasEntre(r.dataCaptura, hoje)} dias depois.` });

  // --- destino
  const t = r.destino.tipo;
  if (!DESTINOS[t]) E.push('Destino inválido.');
  if (t === 'atendimento') {
    const de = r.atendimento?.dataEntrada;
    if (!ok(de)) E.push('Informe a data de entrada no CETAS.');
    else if (r.dataCaptura && de < r.dataCaptura) E.push('A entrada no CETAS não pode ser anterior à captura.');
    else if (de > hoje) E.push('A data de entrada no CETAS não pode ser no futuro.');
  }
  if (DESTINOS_FINAIS.includes(t)) {
    if (!ok(r.destino.data)) E.push(`Informe a data do destino (${DESTINOS[t]}).`);
    else {
      if (r.dataCaptura && r.destino.data < r.dataCaptura) E.push(`A data do destino (${fmtData(r.destino.data)}) não pode ser anterior à captura (${fmtData(r.dataCaptura)}).`);
      if (r.destino.data > hoje) E.push('A data do destino não pode ser no futuro.');
    }
  }
  if (t === 'soltura') {
    const s = r.soltura;
    if (!ok(s.areaId)) E.push('Escolha a área de soltura.');
    if (!s.ponto || !isFinite(s.ponto.lat)) E.push('Coordenada de soltura é obrigatória.');
    if (!ok(s.responsavelId)) E.push('Escolha o responsável pela soltura.');
    else { const st = situacaoPessoa(pessoa(s.responsavelId), r.destino.data || hoje); if (!st.ok) E.push(`Responsável pela soltura irregular: ${st.prob.join('; ')}.`); }
    if (r.condicao === 'Morto na captura') E.push('Animal registrado como "Morto na captura" não pode ter soltura.');
    if (s.ponto && isFinite(s.ponto.lat)) {
      const ar = area(s.areaId);
      if (ar) { const d = Geo.distAteArea(s.ponto.lat, s.ponto.lon, ar); if (d !== null && d > P.tolSolturaM) A.push({ cod: 'soltura_fora', texto: `Soltura a ${Math.round(d)} m fora da área "${ar.nome}" (tolerância: ${P.tolSolturaM} m).` }); }
      const prox = solturasProximas(r);
      if (prox.length) A.push({ cod: 'soltura_proxima', texto: `Soltura a menos de ${P.espacamentoSolturaM} m de ${prox.length} soltura(s) anterior(es) da mesma espécie: ${prox.map(p => `${p.s.rot} (${Math.round(p.d)} m)`).join(', ')}.` });
      if (s.ponto.prec && s.ponto.prec > P.precisaoGpsM) A.push({ cod: 'gps_soltura', texto: `Precisão do GPS na soltura de ±${Math.round(s.ponto.prec)} m (limite: ${P.precisaoGpsM} m).` });
    }
  }
  if (t === 'obito' && !ok(r.obito.causa)) E.push('Informe a causa provável do óbito ("Indeterminada" se for o caso).');
  if (t === 'eutanasia') {
    if (!ok(r.eutanasia.metodo)) E.push('Eutanásia exige o método.');
    if (!ok(r.eutanasia.motivo)) E.push('Eutanásia exige o motivo.');
    if (!ok(r.eutanasia.responsavelId)) E.push('Eutanásia exige o veterinário responsável.');
    else if (pessoa(r.eutanasia.responsavelId)?.perfil !== 'vet') E.push('O responsável pela eutanásia precisa ser um veterinário do cadastro.');
    else { const st = situacaoPessoa(pessoa(r.eutanasia.responsavelId), r.destino.data || hoje); if (!st.ok) E.push(`Veterinário irregular: ${st.prob.join('; ')}.`); }
  }
  if (['atendimento', 'obito', 'eutanasia'].includes(t) && r.biometria?.realizada === 'Não') A.push({ cod: 'sem_biometria', texto: `Animal com destino "${DESTINOS[t]}" sem biometria. O Plano de Resgate prevê biometria para animais que passam por atendimento.` });
  if ((t === 'obito' || t === 'eutanasia') && r.condicao === 'Saudável') A.push({ cod: 'saudavel_obito', texto: `Condição na captura "Saudável" com destino ${DESTINOS[t]}.` });
  if (r.colecao.destinado || ok(r.colecao.tombo)) {
    if (!['obito', 'eutanasia'].includes(t)) E.push('Tombo de coleção só é aceito com destino Óbito ou Eutanásia.');
    if (!ok(r.colecao.instituicao)) E.push('Informe a instituição da coleção.');
  }
  if (t === 'encaminhamento') {
    if (!ok(r.encaminhamento.instituicao)) E.push('Informe a instituição de destino do encaminhamento.');
    if (!ok(r.encaminhamento.motivo)) E.push('Informe o motivo do encaminhamento.');
  }
  return { erros: E, avisos: A };
}

/* Solturas conhecidas de uma espécie: deste aparelho, da equipe (publicadas pelo coordenador) e da Etapa 1 */
const normEsp = s => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
function solturasDaEspecie(cientifico, exceto) {
  const n = normEsp(cientifico), out = [], vistos = new Set();
  if (!n) return out;
  for (const a of S.animais) {
    if (a.anulado || a.destino?.tipo !== 'soltura' || !a.soltura?.ponto || normEsp(espR(a).cientifico) !== n) continue;
    vistos.add(a.id); if (a.id === exceto) continue;
    out.push({ cod: a.id, rot: rotulo(a), data: a.destino.data, lat: a.soltura.ponto.lat, lon: a.soltura.ponto.lon, origem: 'este aparelho' });
  }
  for (const x of S.cad.solturasEquipe || []) {
    if (normEsp(x.esp) !== n || vistos.has(x.cod) || x.cod === exceto) continue;
    vistos.add(x.cod); out.push({ ...x, origem: 'equipe' });
  }
  for (const [rot, data, esp, E, N] of SOLTURAS_ETAPA1) {
    if (normEsp(esp) !== n) continue;
    const { lat, lon } = Geo.deUTM(22, true, E, N); out.push({ rot, data, lat, lon, origem: 'Etapa 1' });
  }
  return out;
}
/* Coordenador: junta as solturas consolidadas para mandar à equipe junto com os cadastros */
function atualizarSolturasEquipe() {
  S.cad.solturasEquipe = S.animais.filter(a => !a.anulado && a.destino?.tipo === 'soltura' && a.soltura?.ponto)
    .map(a => ({ cod: a.id, rot: rotulo(a), esp: espR(a).cientifico, data: a.destino.data, lat: +a.soltura.ponto.lat.toFixed(6), lon: +a.soltura.ponto.lon.toFixed(6) }));
}
const RUMOS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
function rumo(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return RUMOS[Math.round(((Math.atan2(y, x) / r + 360) % 360) / 45) % 8];
}
const fmtDist = d => d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`;
const linkMapa = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;

/* Mapa sem internet, com zoom (pinça, roda do mouse, ＋/−) e arrastar:
   áreas de soltura, solturas da espécie com o raio mínimo e a posição atual */
function mapaSolturas(cont, lista, pos) {
  const P = S.cad.parametros, areas = S.cad.areas.filter(a => a.tipo === 'soltura' && a.ativo !== false);
  const pts = [...lista.map(s => [s.lat, s.lon]), ...areas.flatMap(a => a.poligonos.flat().map(([lo, la]) => [la, lo]))];
  if (pos) pts.push([pos.lat, pos.lon]);
  if (!pts.length) { cont.innerHTML = '<p class="suave">Sem solturas nem área de soltura cadastrada para desenhar.</p>'; return; }
  const lat0 = pts.reduce((s, p) => s + p[0], 0) / pts.length, kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110574;
  const XY = (la, lo) => [lo * kx, -la * ky];
  const xs = pts.map(p => XY(...p)[0]), ys = pts.map(p => XY(...p)[1]);
  const marg = Math.max(P.espacamentoSolturaM * 1.5, (Math.max(...xs) - Math.min(...xs)) * 0.08, (Math.max(...ys) - Math.min(...ys)) * 0.08, 20);
  const B = { x0: Math.min(...xs) - marg, x1: Math.max(...xs) + marg, y0: Math.min(...ys) - marg, y1: Math.max(...ys) + marg };
  const bt = (z, t, tit) => `<button type="button" data-z="${z}" title="${tit}" style="width:40px;height:40px;border-radius:8px;border:1px solid var(--linha);background:#fff;font:600 18px system-ui;color:var(--texto)">${t}</button>`;
  cont.innerHTML = `<div style="position:relative"><svg style="width:100%;display:block;touch-action:none;user-select:none;background:#fbfaf6;border:1px solid var(--linha);border-radius:10px;cursor:grab"></svg>
    <div style="position:absolute;right:8px;top:8px;display:flex;flex-direction:column;gap:6px">${bt('+', '＋', 'Aproximar')}${bt('-', '−', 'Afastar')}${bt('fit', '⤢', 'Ver tudo')}${pos ? bt('eu', '◎', 'Centralizar em mim') : ''}</div></div>
    <div data-info class="suave" style="min-height:1.5em;margin-top:4px">Toque num ponto para ver o ID. Use dois dedos (ou a roda do mouse) para o zoom e arraste para mover.</div>
    <p class="suave" style="margin-top:2px"><span style="color:#b3261e">●</span> solturas do app · <span style="color:#7a4b00">●</span> Etapa 1 · <span style="color:#b3261e;opacity:.5">◯</span> raio mínimo de ${P.espacamentoSolturaM} m · <span style="color:#1a73e8">●</span> você · <span style="color:#2f6e52">▰</span> área de soltura</p>`;
  const svg = $('svg', cont), info = $('[data-info]', cont);
  let W = 0, H = 0, k = 1, x0 = 0, y0 = 0, kFit = 1;
  const T = (la, lo) => { const [X, Y] = XY(la, lo); return [(X - x0) * k, (Y - y0) * k]; };
  const f = n => n.toFixed(1);
  function ajustar() {
    W = svg.clientWidth || 600; H = Math.round(Math.min(520, Math.max(300, W * 0.75)));
    svg.setAttribute('height', H); svg.style.height = H + 'px';
    kFit = k = Math.min(W / (B.x1 - B.x0), H / (B.y1 - B.y0));
    x0 = (B.x0 + B.x1) / 2 - W / 2 / k; y0 = (B.y0 + B.y1) / 2 - H / 2 / k; desenhar();
  }
  function desenhar() {
    let g = '';
    for (const a of areas) for (const anel of a.poligonos) g += `<polygon points="${anel.map(([lo, la]) => T(la, lo).map(f).join(',')).join(' ')}" fill="#cfe8d6" stroke="#2f6e52" stroke-width="1.5"/>`;
    const raio = P.espacamentoSolturaM * k, rotulos = raio > 22;
    for (const s of lista) { const [x, y] = T(s.lat, s.lon); g += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(Math.max(raio, 2))}" fill="#b3261e" fill-opacity=".12" stroke="#b3261e" stroke-opacity=".35"/>`; }
    for (const s of lista) {
      const [x, y] = T(s.lat, s.lon);
      g += `<circle cx="${f(x)}" cy="${f(y)}" r="5" fill="${s.origem === 'Etapa 1' ? '#7a4b00' : '#b3261e'}" stroke="#fff" stroke-width="1.5"/>`;
      if (rotulos) g += `<text x="${f(x + 7)}" y="${f(y - 6)}" font-size="11" font-family="system-ui" fill="#1d1d1b" stroke="#fbfaf6" stroke-width="3" paint-order="stroke">${esc(s.rot)}</text>`;
    }
    if (pos) { const [x, y] = T(pos.lat, pos.lon); g += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(Math.max((pos.prec || 0) * k, 7))}" fill="#1a73e8" fill-opacity=".15"/><circle cx="${f(x)}" cy="${f(y)}" r="7" fill="#1a73e8" stroke="#fff" stroke-width="2"/>`; }
    const alvo = W / 4 / k, nice = [1, 2, 5, 10, 20, 30, 50, 100, 200, 300, 500, 1000, 2000, 5000].reduce((a, b) => Math.abs(b - alvo) < Math.abs(a - alvo) ? b : a);
    g += `<g transform="translate(12,${H - 14})"><rect x="0" y="-5" width="${f(nice * k)}" height="5" fill="#1d1d1b"/><text x="0" y="-9" font-size="12" font-family="system-ui" fill="#1d1d1b">${fmtDist(nice)}</text></g>`;
    g += `<g transform="translate(24,28)"><path d="M0,-14 L7,6 L0,1 L-7,6 Z" fill="#1d1d1b"/><text x="0" y="20" font-size="12" text-anchor="middle" font-family="system-ui" fill="#1d1d1b">N</text></g>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
  }
  function zoom(fator, sx = W / 2, sy = H / 2) {
    const X = x0 + sx / k, Y = y0 + sy / k;
    k = Math.min(Math.max(k * fator, kFit / 4), 60); x0 = X - sx / k; y0 = Y - sy / k; desenhar();
  }
  function tocar(sx, sy) {
    let melhor = null, dm = 22;
    for (const s of lista) { const [x, y] = T(s.lat, s.lon), d = Math.hypot(x - sx, y - sy); if (d < dm) { dm = d; melhor = s; } }
    info.innerHTML = melhor ? `<b>${esc(melhor.rot)}</b> · ${fmtData(melhor.data)} · ${esc(melhor.origem)}${pos ? ` · ${fmtDist(Geo.distM(pos.lat, pos.lon, melhor.lat, melhor.lon))} de você` : ''}` : info.innerHTML;
  }
  // gestos: um dedo arrasta, dois dedos fazem zoom; roda do mouse; duplo clique aproxima
  const ptrs = new Map(); let moveu = 0;
  const ponto = e => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  svg.addEventListener('pointerdown', e => { try { svg.setPointerCapture(e.pointerId); } catch { } ptrs.set(e.pointerId, ponto(e)); moveu = 0; svg.style.cursor = 'grabbing'; });
  svg.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    const ant = ptrs.get(e.pointerId), cur = ponto(e);
    if (ptrs.size === 1) { x0 -= (cur[0] - ant[0]) / k; y0 -= (cur[1] - ant[1]) / k; moveu += Math.hypot(cur[0] - ant[0], cur[1] - ant[1]); desenhar(); }
    else if (ptrs.size === 2) {
      const outro = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
      const d0 = Math.hypot(ant[0] - outro[0], ant[1] - outro[1]), d1 = Math.hypot(cur[0] - outro[0], cur[1] - outro[1]);
      if (d0 > 0) zoom(d1 / d0, (cur[0] + outro[0]) / 2, (cur[1] + outro[1]) / 2); moveu += 99;
    }
    ptrs.set(e.pointerId, cur);
  });
  const soltar = e => { if (ptrs.has(e.pointerId) && ptrs.size === 1 && moveu < 6) tocar(...ponto(e)); ptrs.delete(e.pointerId); if (!ptrs.size) svg.style.cursor = 'grab'; };
  svg.addEventListener('pointerup', soltar); svg.addEventListener('pointercancel', e => ptrs.delete(e.pointerId));
  svg.addEventListener('wheel', e => { e.preventDefault(); const [sx, sy] = ponto(e); zoom(e.deltaY < 0 ? 1.25 : 0.8, sx, sy); }, { passive: false });
  svg.addEventListener('dblclick', e => { const [sx, sy] = ponto(e); zoom(2, sx, sy); });
  $$('[data-z]', cont).forEach(b => b.onclick = () => {
    const z = b.dataset.z;
    if (z === '+') zoom(1.6); else if (z === '-') zoom(1 / 1.6); else if (z === 'fit') ajustar();
    else if (z === 'eu' && pos) { const [X, Y] = XY(pos.lat, pos.lon); k = Math.max(k, kFit * 4); x0 = X - W / 2 / k; y0 = Y - H / 2 / k; desenhar(); }
  });
  requestAnimationFrame(ajustar);
}
/* "Posso soltar aqui?" */
function avaliarPontoSoltura(lista, pos) {
  const P = S.cad.parametros, out = [];
  const areas = S.cad.areas.filter(a => a.tipo === 'soltura' && a.ativo !== false);
  if (areas.length) {
    const d = areas.map(a => ({ a, d: Geo.distAteArea(pos.lat, pos.lon, a) })).sort((x, y) => x.d - y.d)[0];
    out.push(d.d === 0 ? { ok: true, t: `Dentro da área de soltura "${d.a.nome}".` } : { ok: d.d <= P.tolSolturaM, t: `Fora da área de soltura: ${fmtDist(d.d)} de "${d.a.nome}".` });
  }
  const prox = lista.map(s => ({ s, d: Geo.distM(pos.lat, pos.lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d);
  const perto = prox.filter(p => p.d < P.espacamentoSolturaM);
  if (!prox.length) out.push({ ok: true, t: 'Nenhuma soltura anterior desta espécie.' });
  else if (perto.length) out.push({ ok: false, t: `${perto.length} soltura(s) da espécie a menos de ${P.espacamentoSolturaM} m: ${perto.slice(0, 5).map(p => `${p.s.rot} (${fmtDist(p.d)})`).join(', ')}.` });
  else out.push({ ok: true, t: `Soltura mais próxima da espécie: ${prox[0].s.rot}, a ${fmtDist(prox[0].d)} (mínimo ${P.espacamentoSolturaM} m).` });
  if (pos.prec && pos.prec > P.precisaoGpsM) out.push({ ok: false, t: `GPS impreciso (±${Math.round(pos.prec)} m): espere melhorar antes de decidir.` });
  return out;
}

function solturasProximas(r) {
  const P = S.cad.parametros, p = r.soltura?.ponto; if (!p) return [];
  return solturasDaEspecie(espR(r).cientifico, r.id).map(s => ({ s, d: Geo.distM(p.lat, p.lon, s.lat, s.lon) })).filter(x => x.d < P.espacamentoSolturaM).sort((x, y) => x.d - y.d);
}

/* Diferenças entre duas versões do registro (para o histórico) */
const ROTULOS = {
  dataCaptura: 'Data da captura', horaCaptura: 'Hora da captura', coletorId: 'Coletor', frenteId: 'Frente de supressão',
  'captura.lat': 'Latitude captura', 'captura.lon': 'Longitude captura', metodo: 'Metodologia', fitofisionomia: 'Fitofisionomia',
  especieId: 'Espécie', condicao: 'Condição', sexo: 'Sexo', faixaEtaria: 'Faixa etária', 'biometria.realizada': 'Biometria realizada', 'biometria.justificativa': 'Justificativa sem biometria', 'biometria.obs': 'Obs. biometria',
  'marcacao.tipo': 'Marcação', 'marcacao.numero': 'Nº da marcação', obs: 'Observações', 'destino.tipo': 'Destino', 'destino.data': 'Data do destino',
  'soltura.areaId': 'Área de soltura', 'soltura.ponto.lat': 'Latitude soltura', 'soltura.ponto.lon': 'Longitude soltura', 'soltura.responsavelId': 'Responsável soltura',
  'obito.causa': 'Causa do óbito', 'eutanasia.metodo': 'Método eutanásia', 'eutanasia.motivo': 'Motivo eutanásia', 'eutanasia.responsavelId': 'Responsável eutanásia',
  'colecao.destinado': 'Destinado a coleção', 'colecao.tombo': 'Tombo', 'colecao.instituicao': 'Instituição', 'colecao.dataEntrega': 'Entrega à coleção',
  numCampo: 'Nº de campo (IAT)', campanha: 'Campanha/fase', metodoTipo: 'Método', tipoRegistro: 'Tipo de registro',
  'encaminhamento.instituicao': 'Instituição (encaminhamento)', 'atendimento.dataEntrada': 'Entrada no CETAS', 'encaminhamento.motivo': 'Motivo (encaminhamento)', fotos: 'Fotos', anulado: 'Anulado'
};
function achatar(o, pre = '', out = {}) {
  for (const [k, v] of Object.entries(o || {})) {
    const c = pre ? `${pre}.${k}` : k;
    if (['_ref', 'avisos', 'ficha.avisos', 'atualizadoEm', 'atualizadoPor', 'criadoEm', 'criadoPor', 'criadoPorNome', 'dev', 'id', 'conflito'].includes(c)) continue;
    if (c === 'captura.prec' || c === 'captura.origem' || c === 'soltura.ponto.prec' || c === 'soltura.ponto.origem' || c === 'captura.ts' || c === 'soltura.ponto.ts') continue;
    if (Array.isArray(v)) out[c] = v.every(x => typeof x !== 'object') ? v.join(',') : JSON.stringify(v);
    else if (v && typeof v === 'object') achatar(v, c, out);
    else out[c] = v;
  }
  return out;
}
function valorLegivel(campo, v) {
  if (v === '' || v === null || v === undefined) return '(vazio)';
  if (/Id$/.test(campo)) return pessoa(v)?.nome || especie(v)?.cientifico || area(v)?.nome || v;
  if (campo === 'destino.tipo') return DESTINOS[v] || v;
  if (campo === 'fotos') return `${String(v).split(',').filter(Boolean).length} foto(s)`;
  if (/^ficha\.(prescricoes|evolucoes|eutanasia\.protocolo)$/.test(campo)) { try { return `${JSON.parse(v).length} item(ns)`; } catch { return String(v); } }
  if (typeof v === 'boolean' || v === 'true' || v === 'false') return String(v) === 'true' ? 'sim' : 'não';
  if (/data/i.test(campo) && /^\d{4}-\d\d-\d\d$/.test(v)) return fmtData(v);
  return String(v);
}
function diferencas(antes, depois) {
  const a = achatar(antes), d = achatar(depois), out = [];
  for (const c of new Set([...Object.keys(a), ...Object.keys(d)])) {
    const va = a[c] ?? '', vd = d[c] ?? '';
    if (String(va) === String(vd)) continue;
    // "preenchido" = correção de um dado que já existia (exige motivo). Dar destino a um animal em aberto ou incluir fotos não é correção.
    const preenchido = String(va) !== '' && va !== false && c !== 'fotos' && !(c === 'destino.tipo' && ['aberto', 'atendimento'].includes(va));
    out.push({ campo: c, rotulo: ROTULOS[c] || ROTULOS_FICHA[c] || (c.startsWith('biometria.valores.') ? 'Biometria – ' + c.slice(18) : c.startsWith('ficha.') ? 'Ficha – ' + c.slice(6) : c), de: va, para: vd, preenchido });
  }
  return out;
}

/* =========================================================
   Planilha de registros (CSV para Excel, separador ;)
   ========================================================= */
function linhasPlanilha(lista) {
  const P = S.cad.parametros;
  const cab = ['Nº de campo', 'Código individual', 'Data', 'Hora', 'Grupo', 'Espécie', 'Nome popular', 'Coletor', 'Frente de supressão',
    'Lat captura', 'Lon captura', 'UTM zona captura', 'UTM E captura', 'UTM N captura', 'Precisão GPS captura (m)',
    'Campanha/fase', 'Método', 'Metodologia', 'Fitofisionomia', 'Condição', 'Sexo', 'Faixa etária', 'Biometria realizada', ...todasMedidas(), 'Justificativa sem biometria',
    'Marcação', 'Nº marcação', 'Destino', 'Data destino', 'Área de soltura', 'Lat soltura', 'Lon soltura',
    'UTM E soltura', 'UTM N soltura', 'Responsável soltura', 'Causa óbito', 'Eutanásia – método', 'Eutanásia – motivo', 'Eutanásia – responsável',
    'Tombo', 'Instituição coleção', 'Encaminhado para', 'Status nacional', 'Status estadual (PR)', 'IUCN', 'Sazonalidade',
    'Avisos justificados', 'Observações', 'Fotos', 'Lançado por', 'Aparelho'];
  const num = v => (v === '' || v == null || !isFinite(v)) ? '' : String(v).replace('.', ',');
  const rows = [cab];
  for (const r of [...lista].sort((a, b) => ((a.numCampo || 1e9) - (b.numCampo || 1e9)) || (a.dataCaptura + a.criadoEm).localeCompare(b.dataCaptura + b.criadoEm))) {
    if (r.anulado || r.externo) continue;
    const e = espR(r), R = r._ref || {}, c = r.captura || {}, sp = r.soltura?.ponto || {};
    const uc = isFinite(c.lat) ? Geo.paraUTM(c.lat, c.lon) : {}, us = isFinite(sp.lat) ? Geo.paraUTM(sp.lat, sp.lon) : {};
    const mes = r.dataCaptura ? Number(r.dataCaptura.slice(5, 7)) : 0;
    const sol = r.destino.tipo === 'soltura';
    rows.push([
      r.numCampo ? `ID ${padID(r.numCampo)}` : '', r.id, fmtData(r.dataCaptura), r.horaCaptura, e.grupo, e.cientifico, e.popular, nomeP(r.coletorId, R.coletor), nomeA(r.frenteId, R.frente),
      num(c.lat?.toFixed(6)), num(c.lon?.toFixed(6)), uc.zona ? uc.zona + uc.letra : '', uc.E, uc.N, num(c.prec ? Math.round(c.prec) : ''),
      r.campanha, r.metodoTipo, r.metodo, r.fitofisionomia, r.condicao, r.sexo, r.faixaEtaria, r.biometria?.realizada || '', ...todasMedidas().map(m => { const v = r.biometria?.valores?.[m]; return v === undefined ? '' : (isFinite(v) && v !== '' ? num(v) : v); }),
      r.biometria?.realizada === 'Não' ? [r.biometria.justificativa, r.biometria.obs].filter(Boolean).join(' – ') : '',
      r.marcacao.tipo, r.marcacao.numero, DESTINOS[r.destino.tipo], fmtData(r.destino.data),
      sol ? nomeA(r.soltura.areaId, R.areaSoltura) : '', sol ? num(sp.lat?.toFixed(6)) : '', sol ? num(sp.lon?.toFixed(6)) : '',
      sol ? us.E : '', sol ? us.N : '', sol ? nomeP(r.soltura.responsavelId, R.respSoltura) : '',
      r.destino.tipo === 'obito' ? r.obito.causa : '',
      r.destino.tipo === 'eutanasia' ? r.eutanasia.metodo : '', r.destino.tipo === 'eutanasia' ? r.eutanasia.motivo : '', r.destino.tipo === 'eutanasia' ? nomeP(r.eutanasia.responsavelId, R.respEutanasia) : '',
      r.colecao.tombo, r.colecao.destinado ? r.colecao.instituicao : '', r.destino.tipo === 'encaminhamento' ? r.encaminhamento.instituicao : '',
      e.ameacaBR, e.ameacaPR, e.iucn, P.sazonalidade?.[mes] || '',
      (r.avisos || []).map(a => `${a.texto} Justificativa: ${a.justificativa}`).join(' | '), r.obs, (r.fotos || []).length,
      r.criadoPorNome || pessoa(r.criadoPor)?.nome, r.dev
    ]);
  }
  return rows;
}
/* Planilha no padrão "DADOS BRUTOS PADRÃO IAT" (aba VERTEBRADOS / Coleção), mesmas 26 colunas */
const CAB_IAT = [
  ['N° de campo', 'dd/mm/aa', 'Empreendimento', 'Sazonalidade (seca/úmida)', 'Fase de licenciamento', 'Tipo de estudo de fauna ', 'Bacia Hidrográfica', 'Fitofisionomia', 'Municipio', 'Grupo Taxônomico', 'Espécie', '', 'Nativa/Exótica', 'Tipo de Registro', 'Localização do Registro', '', 'Localização de Soltura', '', 'Status', '', '', 'Número da campanha', 'Método', 'Metodologias empregadas ', 'Número da marcação (se aplicável)', 'Número de tombamento (se aplicável)', 'Código individual (app)'],
  ['', '', '', '', '', '', '', '', '', '', 'Nome Científico', 'Nome vulgar', '', '', 'X', 'Y', 'X', 'Y', 'Nacional', 'Estadual', 'IUCN', '', '', '', '', '', '']
];
function linhasIAT(lista, soColecao = false) {
  const P = S.cad.parametros, rows = [...CAB_IAT];
  const ordem = a => (a.numCampo ? String(a.numCampo).padStart(6, '0') : 'Z') + a.dataCaptura + (a.horaCaptura || '') + a.criadoEm;
  for (const r of [...lista].filter(a => !a.anulado && !a.externo && (!soColecao || a.colecao?.destinado)).sort((a, b) => ordem(a).localeCompare(ordem(b)))) {
    const e = espR(r), c = r.captura || {}, sp = r.soltura?.ponto, sol = r.destino.tipo === 'soltura' && sp;
    const uc = isFinite(c.lat) ? Geo.paraUTM(c.lat, c.lon) : {}, us = sol ? Geo.paraUTM(sp.lat, sp.lon) : null;
    const mes = Number((r.dataCaptura || '').slice(5, 7));
    rows.push([
      r.numCampo ? `ID ${padID(r.numCampo)}` : '', fmtData(r.dataCaptura), P.empreendimento, P.sazonalidade?.[mes] || '', P.faseLicenciamento, P.tipoEstudo, P.bacia,
      r.fitofisionomia, P.municipio, e.grupo, e.cientifico, e.popular, e.origem || 'Nativa', r.tipoRegistro || 'Primário',
      uc.E ?? '', uc.N ?? '', us ? us.E : '-', us ? us.N : '-', e.ameacaBR, e.ameacaPR, e.iucn,
      r.campanha, r.metodoTipo || 'Direto', r.metodo, r.marcacao.tipo && r.marcacao.tipo !== 'Sem marcação' ? r.marcacao.numero : '',
      r.colecao?.destinado ? [r.colecao.instituicao, r.colecao.tombo].filter(Boolean).join(' ') : '', r.id
    ]);
  }
  return rows;
}
/* Nº de campo contínuo (ID ###) – só no aparelho do coordenador técnico, depois de consolidar */
async function atribuirNumCampo(ateData) {
  const P = S.cad.parametros, u = usuario();
  let n = Math.max(Number(P.proximoNumCampo) || 1, ...S.animais.map(a => (a.numCampo || 0) + 1));
  const chave = a => a.dataCaptura + (a.horaCaptura || '') + a.criadoEm;
  const fila = S.animais.filter(a => !a.anulado && !a.conflito && !a.externo && !a.numCampo && a.dataCaptura <= ateData).sort((a, b) => chave(a).localeCompare(chave(b)));
  for (const a of fila) {
    const snap = { ...clone(a), numCampo: n, atualizadoEm: new Date().toISOString(), atualizadoPor: u.id };
    await registrarEvento({ tipo: 'alterar', rid: a.id, snap, antes: a, mud: [{ campo: 'numCampo', rotulo: 'Nº de campo (IAT)', de: '', para: `ID ${padID(n)}` }], motivo: 'Atribuição do Nº de campo na consolidação' });
    n++;
  }
  P.proximoNumCampo = n; await salvarCad();
  return fila.length;
}
function numCampoRepetidos() {
  const m = new Map(); for (const a of S.animais) if (a.numCampo && !a.anulado) m.set(a.numCampo, [...(m.get(a.numCampo) || []), a.id]);
  return [...m].filter(([, l]) => l.length > 1);
}
function csv(rows) {
  return '﻿' + rows.map(l => l.map(v => { const s = String(v ?? ''); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(';')).join('\r\n');
}
function baixar(nome, conteudo, tipo = 'text/plain') {
  const blob = conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
async function compartilharOuBaixar(nome, conteudo, tipo) {
  const blob = new Blob([conteudo], { type: tipo });
  const arq = new File([blob], nome, { type: tipo });
  if (navigator.canShare && navigator.canShare({ files: [arq] })) {
    try { await navigator.share({ files: [arq], title: nome }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  baixar(nome, blob);
}
function lerCSV(texto) {
  texto = texto.replace(/^﻿/, '');
  const sep = (texto.split('\n')[0].match(/;/g) || []).length >= (texto.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cel = '', q = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (q) { if (ch === '"' && texto[i + 1] === '"') { cel += '"'; i++; } else if (ch === '"') q = false; else cel += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cel); cel = ''; }
    else if (ch === '\n') { row.push(cel.replace(/\r$/, '')); rows.push(row); row = []; cel = ''; }
    else cel += ch;
  }
  if (cel || row.length) { row.push(cel); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}

/* =========================================================
   Pacotes: o que vai para o OneDrive (ou por WhatsApp/cabo)
   ========================================================= */
async function montarPacote(dia, comFotos = false) {
  const evs = (await DB.byIndex('eventos', 'dia', dia)).filter(e => e.dev === S.disp.devId);
  const p = { formato: 'resgate-fauna/pacote', versao: 1, dev: S.disp.devId, devNome: S.disp.nome, dia, geradoEm: new Date().toISOString(), versaoApp: VERSAO_APP, eventos: evs.map(e => { const c = { ...e }; delete c.enviado; return c; }) };
  if (comFotos) {
    p.fotos = [];
    const rids = new Set(evs.map(e => e.rid));
    for (const rid of rids) for (const f of await DB.byIndex('fotos', 'rid', rid)) p.fotos.push({ uid: f.uid, rid: f.rid, ts: f.ts, dados: await blobParaBase64(f.blob) });
  }
  return p;
}
async function pacoteNaoEnviados() { // plano B: tudo deste celular que ainda não chegou ao OneDrive
  const evs = (await DB.all('eventos')).filter(e => e.dev === S.disp.devId && !e.enviado);
  const fotos = [];
  for (const f of (await DB.all('fotos')).filter(f => !f.enviado)) fotos.push({ uid: f.uid, rid: f.rid, ts: f.ts, dados: await blobParaBase64(f.blob) });
  return { formato: 'resgate-fauna/pacote', versao: 1, dev: S.disp.devId, devNome: S.disp.nome, dia: hojeISO(), geradoEm: new Date().toISOString(), versaoApp: VERSAO_APP, eventos: evs.map(e => { const c = { ...e }; delete c.enviado; return c; }), fotos };
}
async function gerarArquivoDoDia() {
  const p = await pacoteNaoEnviados();
  if (!p.eventos.length && !p.fotos.length) return toast('Nada pendente: tudo já chegou ao OneDrive.');
  const u = usuario(), nome = `${hojeISO()}_${siglaDe(u) || S.disp.devId}_resgate_${p.eventos.length}lanc.json`;
  await compartilharOuBaixar(nome, JSON.stringify(p), 'application/json');
  toast('Envie o arquivo ao coordenador. Os dados continuam neste celular até o envio ao OneDrive.', 5000);
}
async function pacoteCompleto() { // backup de tudo o que este aparelho tem
  const evs = await DB.all('eventos');
  const fotos = [];
  for (const f of await DB.all('fotos')) fotos.push({ uid: f.uid, rid: f.rid, ts: f.ts, dados: await blobParaBase64(f.blob) });
  return { formato: 'resgate-fauna/pacote', versao: 1, dev: S.disp.devId, devNome: S.disp.nome, dia: 'completo', geradoEm: new Date().toISOString(), versaoApp: VERSAO_APP, eventos: evs.map(e => { const c = { ...e }; delete c.enviado; return c; }), fotos };
}
const blobParaBase64 = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
const base64ParaBlob = async d => (await fetch(d)).blob();

/* Junta eventos vindos de outros aparelhos. Devolve um resumo. */
async function importarPacote(p) {
  if (p?.formato !== 'resgate-fauna/pacote') throw new Error('Arquivo não é um pacote do Resgate de Fauna.');
  let novos = 0, conflitos = 0; const afetados = new Set();
  const existentes = new Map((await DB.all('eventos')).map(e => [e.uid, e]));
  const criadores = new Map(); for (const e of existentes.values()) if (e.tipo === 'criar') criadores.set(e.rid, e.dev);
  for (const ev of p.eventos || []) {
    if (existentes.has(ev.uid)) continue;
    // o aparelho que criou o registro vem em snap.dev; mesmo ID criado por outro aparelho = conflito de numeração
    const criador = ev.snap?.dev || ev.dev;
    const dono = criadores.get(ev.rid);
    let rid = ev.rid;
    // soltura registrada por outra pessoa (outro aparelho) se junta à captura: não é conflito
    if (ev.tipo !== 'soltura' && dono && dono !== criador) { rid = `${ev.rid}-CONFLITO-${criador}`; if (ev.tipo === 'criar') conflitos++; }
    const e2 = { ...ev, rid, snap: { ...ev.snap, id: rid, conflito: rid !== ev.rid }, enviado: true, importado: true };
    if (ev.tipo === 'criar' && !criadores.has(rid)) criadores.set(rid, criador);
    await DB.put('eventos', e2); existentes.set(e2.uid, e2); afetados.add(rid); novos++;
  }
  for (const f of p.fotos || []) {
    if (await DB.get('fotos', f.uid)) continue;
    await DB.put('fotos', { uid: f.uid, rid: f.rid, ts: f.ts, blob: await base64ParaBlob(f.dados), enviado: true });
  }
  for (const rid of afetados) await reconstruir(rid);
  S.animais = await DB.all('animais');
  const cadVersao = Math.max(0, ...(p.eventos || []).map(e => e.cadVersao || 0));
  return { novos, conflitos, registros: afetados.size, cadNovo: cadVersao > (S.cad.versao || 0) ? cadVersao : 0 };
}
/* O estado do animal é sempre o último evento em ordem de tempo */
async function reconstruir(rid) {
  // a captura ('criar') é sempre a base; as demais alterações (inclusive a soltura feita em outro aparelho) entram por cima, em ordem de tempo
  const evs = (await DB.byIndex('eventos', 'rid', rid)).sort((a, b) => ((a.tipo === 'criar' ? 0 : 1) - (b.tipo === 'criar' ? 0 : 1)) || a.ts.localeCompare(b.ts) || a.uid.localeCompare(b.uid));
  if (!evs.length) return;
  let est = null;
  for (const e of evs) est = (!est || !e.patch) ? clone(e.snap) : aplicarPatch(est, e.patch);
  est.id = rid; est.conflito = evs.some(e => e.snap?.conflito);
  if (evs.some(e => e.tipo === 'criar')) delete est.externo;
  await DB.put('animais', est);
}

/* =========================================================
   Interface: utilidades de tela
   ========================================================= */
function dialogo(html, botoes = [{ t: 'OK', v: true, pri: true }]) {
  return new Promise(res => {
    const d = $('#dlg'); $('#dlgCorpo').innerHTML = html; const pe = $('#dlgPe'); pe.innerHTML = '';
    for (const b of botoes) {
      const el = document.createElement('button'); el.className = 'btn' + (b.pri ? ' pri' : '') + (b.perigo ? ' perigo' : ''); el.textContent = b.t;
      el.onclick = () => { if (b.antes && b.antes() === false) return; d.close(); res(b.v); }; pe.appendChild(el);
    }
    d.oncancel = e => { e.preventDefault(); };
    d.showModal();
  });
}
const confirmar = (txt, sim = 'Confirmar') => dialogo(`<p>${txt}</p>`, [{ t: 'Cancelar', v: false }, { t: sim, v: true, pri: true }]);
const opcoes = (lista, sel, vazio = '— escolha —') => `<option value="">${vazio}</option>` + lista.map(o => { const [v, t, dis] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''} ${dis ? 'disabled' : ''}>${esc(t)}</option>`; }).join('');
const L = (txt, ob) => `<label>${txt}${ob ? ' <span class="ob">*</span>' : ''}</label>`;

function atualizarCabecalho() {
  if (MODO_TESTE) { document.querySelector('header').style.background = '#b35c00'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#b35c00'); }
  const u = usuario(), p = S.pendentes || 0;
  const env = Sync.ocupado ? '⇅ enviando…' : p ? `● ${p} a enviar` : (S.od.ultimoEnvio ? '✔ tudo enviado' : '');
  $('#estado').innerHTML = `${esc(u ? (siglaDe(u) ? siglaDe(u) + ' · ' : '') + u.nome.split(' ').slice(0, 2).join(' ') : 'sem usuário')}<br>${navigator.onLine ? 'com sinal' : 'sem sinal'}${env ? ' · ' + env : ''}`;
}
async function atualizarPendentes() {
  try {
    const ev = (await DB.all('eventos')).filter(e => e.dev === S.disp.devId && !e.enviado).length;
    const fo = (await DB.all('fotos')).filter(f => !f.enviado).length;
    S.pendentes = ev + fo;
  } catch { }
  atualizarCabecalho();
}
window.addEventListener('online', () => { atualizarCabecalho(); Sync.tentarAutomatico(); });
window.addEventListener('offline', atualizarCabecalho);

/* =========================================================
   Roteamento
   ========================================================= */
let saidaPendente = null; // aviso de alterações não salvas no formulário
async function rotear() {
  const h = location.hash.replace(/^#/, '') || 'inicio';
  const [r, arg] = h.split('/');
  if (saidaPendente && !(await saidaPendente())) { history.replaceState(null, '', saidaPendente.hash); return; }
  saidaPendente = null; S.vez = (S.vez || 0) + 1;
  $$('nav.barra a').forEach(a => a.classList.toggle('at', a.dataset.r === r || (r === 'animal' && a.dataset.r === 'lista')));
  atualizarCabecalho(); window.scrollTo(0, 0);
  const telas = { inicio: telaInicio, novo: () => telaAnimal(null), animal: () => telaAnimal(decodeURIComponent(arg)), lista: telaLista, solturas: () => telaSolturas(arg ? decodeURIComponent(arg) : ''), ficha: () => telaFicha(decodeURIComponent(arg || '')), soltura: () => telaSoltura(arg), sync: telaSync, config: () => telaConfig(arg) };
  await (telas[r] || telaInicio)();
}
window.addEventListener('hashchange', rotear);

/* =========================================================
   Convites: só o coordenador técnico decide quem usa cada aparelho e em que modo
   ========================================================= */
const hashPin = async pin => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('resgate-fauna:' + pin)));
const temPinCoord = () => S.cad.equipe.some(p => p.perfil === 'coordTec' && p.pinHash);
async function conferirPin(p, pin) { return !p.pinHash || (await hashPin(pin)) === p.pinHash; }

/* Convite em texto (para mandar como mensagem e colar no app): gzip + base64 */
const PREFIXO_CONVITE = 'RESGATE-CONVITE:';
async function conviteParaTexto(obj) {
  const gz = await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  let bin = ''; const u8 = new Uint8Array(gz); for (let i = 0; i < u8.length; i += 8192) bin += String.fromCharCode(...u8.subarray(i, i + 8192));
  return PREFIXO_CONVITE + btoa(bin);
}
async function textoParaConvite(t) {
  const i = t.indexOf(PREFIXO_CONVITE); if (i < 0) throw new Error('O texto colado não é um convite.');
  const b64 = t.slice(i + PREFIXO_CONVITE.length).replace(/[^A-Za-z0-9+/=]/g, '');
  const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
  return JSON.parse(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
async function colarConvite() {
  let txt = '';
  const ok = await dialogo(`<h3>Colar convite</h3><p class="suave">Copie a mensagem inteira do convite no WhatsApp (segure o dedo sobre ela › Copiar) e cole aqui.</p><textarea id="cvT" rows="5" placeholder="RESGATE-CONVITE:..."></textarea>`,
    [{ t: 'Cancelar', v: false }, { t: 'Usar convite', v: true, pri: true, antes: () => { txt = $('#cvT').value.trim(); if (!txt) { toast('Cole o texto do convite.'); return false; } } }]);
  if (!ok) return;
  try { await abrirConvite(null, await textoParaConvite(txt)); } catch (e) { dialogo(`<div class="msg erro">Não foi possível ler o convite: ${esc(e.message)}. Confira se copiou a mensagem inteira.</div>`); }
}
/* Lê o convite (arquivo ou objeto). Se o modo muda, guarda o convite e recarrega no banco certo */
async function abrirConvite(arq, obj) {
  let c = obj; if (!c) { try { c = JSON.parse(await arq.text()); } catch { return dialogo('<div class="msg erro">Arquivo inválido.</div>'); } }
  if (c?.formato !== 'resgate-fauna/convite' || !c.cadastros || !c.pessoaId) return dialogo('<div class="msg erro">Este arquivo não é um convite do Resgate de Fauna.</div>');
  const p = c.cadastros.equipe.find(x => x.id === c.pessoaId);
  if (!p) return dialogo('<div class="msg erro">Convite sem a pessoa no cadastro.</div>');
  if (!(await confirmar(`Convite para <b>${esc(p.nome)}</b>, em <b>${c.modo === 'teste' ? 'MODO DE TESTE' : 'USO REAL'}</b>, gerado por ${esc(c.geradoPorNome || '')} em ${fmtDataHora(c.geradoEm)}. Aplicar neste aparelho?`, 'Aplicar convite'))) return;
  const querTeste = c.modo === 'teste';
  if (querTeste === MODO_TESTE) { await aplicarConvite(c); location.hash = '#inicio'; rotear(); return; }
  try {
    localStorage.setItem('resgate-convite-pendente', JSON.stringify(c));
    querTeste ? localStorage.setItem('resgate-modo-teste', '1') : localStorage.removeItem('resgate-modo-teste');
  } catch { return dialogo('<div class="msg erro">O navegador não deixou trocar o modo. Abra o app pelo ícone instalado e tente de novo.</div>'); }
  location.hash = '#inicio'; location.reload();
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-cp],[data-sh]'); if (!b || !dlgConvites.itens) return;
  const x = dlgConvites.itens[Number(b.dataset.cp ?? b.dataset.sh)];
  if (b.dataset.cp !== undefined) { try { await navigator.clipboard.writeText(x.t); toast(`Convite de ${x.p.nome} copiado. Cole no WhatsApp.`); } catch { toast('Não foi possível copiar. Use Compartilhar.'); } }
  else { try { await navigator.share({ text: x.t }); } catch (er) { if (er.name !== 'AbortError') toast('Compartilhar não disponível. Use Copiar.'); } }
});
async function aplicarConvite(c) {
  S.cad = migrarCadastros(clone(c.cadastros)); await DB.put('kv', S.cad, 'cadastros');
  S.disp.usuarioId = c.pessoaId; S.disp.travado = true; S.disp.convite = { em: c.geradoEm, por: c.geradoPorNome, modo: c.modo, aplicadoEm: new Date().toISOString() };
  await salvarDisp();
  if (c.apagarTeste && !MODO_TESTE) { try { indexedDB.deleteDatabase('resgate-fauna-teste'); } catch { } }
  toast(`Aparelho liberado para ${pessoa(c.pessoaId)?.nome || ''} (${c.modo === 'teste' ? 'modo de teste' : 'uso real'}).`, 5000);
}
async function conviteNaInicializacao() {
  let c = null; try { c = JSON.parse(localStorage.getItem('resgate-convite-pendente') || 'null'); localStorage.removeItem('resgate-convite-pendente'); } catch { }
  if (c) await aplicarConvite(c);
}
/* Coordenador: gera os arquivos de convite */
async function dlgConvites() {
  const ativos = S.cad.equipe.filter(p => p.ativo && p.sigla);
  const ok = await dialogo(`<h3>Gerar convites</h3>
    <p class="suave">Cada pessoa recebe um arquivo (por WhatsApp, e-mail ou cabo) e abre no app. O convite define quem usa o aparelho e o modo. Leva também os cadastros atuais. Só gera para quem está ativo e com sigla.</p>
    ${L('Modo')}<select id="cvM"><option value="teste">Modo de teste (dados separados)</option><option value="real">Uso real</option></select>
    <label class="chk" id="cvAL"><input type="checkbox" id="cvA" checked> Ao passar para uso real, apagar os dados de teste do aparelho</label>
    ${L('Formato')}<select id="cvFmt"><option value="texto">Texto para colar (mais fácil no celular)</option><option value="arquivo">Arquivo .json</option></select>
    <h3>Pessoas</h3>${ativos.map(p => `<label class="chk"><input type="checkbox" data-cv="${esc(p.id)}"> ${esc(p.nome)} <span class="etq">${esc(p.sigla)}</span> <span class="suave">${esc(PERFIS[p.perfil])}</span></label>`).join('') || '<p class="msg aviso">Ninguém ativo com sigla no cadastro.</p>'}`,
    [{ t: 'Cancelar', v: false }, { t: 'Gerar', v: true, pri: true, antes: () => { if (!$$('[data-cv]:checked', $('#dlg')).length) { toast('Escolha ao menos uma pessoa.'); return false; } } }]);
  if (!ok) return;
  const modo = $('#cvM').value, apagarTeste = modo === 'real' && $('#cvA').checked, ids = $$('[data-cv]:checked', $('#dlg')).map(i => i.dataset.cv), fmt = $('#cvFmt').value;
  atualizarSolturasEquipe(); await salvarCad();
  const u = usuario();
  if (fmt === 'texto') {
    const itens = [];
    for (const id of ids) {
      const p = pessoa(id);
      const t = await conviteParaTexto({ formato: 'resgate-fauna/convite', versao: 1, pessoaId: id, modo, apagarTeste, geradoEm: new Date().toISOString(), geradoPor: u.id, geradoPorNome: u.nome, cadastros: S.cad });
      itens.push({ p, t: `Convite do app Resgate de Fauna para ${p.nome} (${modo === 'teste' ? 'TESTE' : 'uso real'}). No app: "Colar convite" e cole esta mensagem inteira.\n\n${t}` });
    }
    dlgConvites.itens = itens; const grande = itens.some(x => x.t.length > 60000);
    await dialogo(`<h3>Convites em texto</h3>${grande ? '<div class="msg aviso">Algum convite passou de 60 mil caracteres (limite de uma mensagem do WhatsApp). Para esses, use o formato arquivo.</div>' : ''}
      <p class="suave">Mande cada texto no privado da pessoa. Use "Compartilhar" para abrir direto o WhatsApp, ou "Copiar" e cole na conversa.</p>
      ${itens.map((x, i) => `<div class="item" style="cursor:default"><div><b>${esc(x.p.nome)}</b><br><span class="suave">${(x.t.length / 1000).toFixed(1)} mil caracteres</span></div><div style="display:flex;gap:6px"><button class="btn" data-cp="${i}">Copiar</button><button class="btn" data-sh="${i}">Compartilhar</button></div></div>`).join('')}`, [{ t: 'Fechar', v: true, pri: true }]);
    return;
  }
  const arquivos = ids.map(id => {
    const p = pessoa(id);
    const conteudo = JSON.stringify({ formato: 'resgate-fauna/convite', versao: 1, pessoaId: id, modo, apagarTeste, geradoEm: new Date().toISOString(), geradoPor: u.id, geradoPorNome: u.nome, cadastros: S.cad });
    return new File([conteudo], `convite_${p.sigla}_${modo}_${hojeISO()}.json`, { type: 'application/json' });
  });
  if (navigator.canShare && navigator.canShare({ files: arquivos })) { try { await navigator.share({ files: arquivos, title: 'Convites – Resgate de Fauna' }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  for (const f of arquivos) { baixar(f.name, f); await new Promise(r => setTimeout(r, 400)); }
  toast(`${arquivos.length} convite(s) gerado(s).`);
}

/* =========================================================
   Tela inicial e pendências
   ========================================================= */
async function telaInicio() {
  $('#titulo').textContent = MODO_TESTE ? 'Resgate · MODO DE TESTE' : 'Resgate de Fauna';
  const u = usuario(), el = $('#tela');
  let h = '';
  if (!u) {
    const coords = S.cad.equipe.filter(p => p.ativo && p.perfil === 'coordTec');
    h += `<div class="cartao"><h2>Aparelho ainda não liberado</h2>
      <p>Para usar o app, use o <b>convite</b> que o coordenador técnico mandou para você. Se veio como <b>mensagem de texto</b>, copie a mensagem inteira e toque em "Colar convite". Se veio como <b>arquivo</b>, salve-o no aparelho e toque em "Abrir arquivo de convite".</p>
      <button class="btn pri bloco" id="cvP">📋 Colar convite (texto)</button>
      <label class="btn bloco">📨 Abrir arquivo de convite<input id="cvF" type="file" accept=".json,application/json" class="oculto"></label></div>
    <details class="cartao"><summary><b>Sou o coordenador técnico</b></summary>
      <select id="selU">${opcoes(coords.map(p => [p.id, p.nome]), '')}</select>
      ${temPinCoord() ? `${L('PIN do coordenador')}<input id="pinU" type="password" inputmode="numeric" autocomplete="off">` : '<p class="suave">Primeiro acesso: depois de entrar, defina seu PIN em Ajustes › Aparelho.</p>'}
      <button class="btn bloco" id="btU">Entrar como coordenador</button></details>`;
    el.innerHTML = h;
    $('#cvF').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) abrirConvite(f); };
    $('#cvP').onclick = colarConvite;
    $('#btU').onclick = async () => {
      const p = pessoa($('#selU').value); if (!p) return toast('Escolha o coordenador.');
      if (!(await conferirPin(p, $('#pinU')?.value || ''))) return toast('PIN incorreto.');
      S.disp.usuarioId = p.id; S.disp.travado = false; await salvarDisp(); rotear();
    };
    return;
  }
  if (MODO_TESTE) h += `<div class="msg aviso"><b>MODO DE TESTE.</b> Tudo o que for lançado aqui fica separado dos registros reais e pode ser apagado em Ajustes › Aparelho. No OneDrive, vai para a pasta TESTE.</div>`;
  const st = situacaoPessoa(u);
  if (!st.ok) h += `<div class="msg erro"><b>Lançamentos bloqueados para ${esc(u.nome)}:</b> ${esc(st.prob.join('; '))}. Procure o coordenador técnico.</div>`;
  for (const a of st.alerta) h += `<div class="msg aviso">${esc(a)}</div>`;
  if (ehCoord()) {
    const outros = S.cad.equipe.filter(p => p.ativo && p.id !== u.id).map(p => ({ p, s: situacaoPessoa(p) })).filter(x => !x.s.ok || x.s.alerta.length);
    if (outros.length) h += `<div class="msg aviso"><b>Documentos da equipe:</b><br>${outros.map(x => `${esc(x.p.nome)}: ${esc([...x.s.prob, ...x.s.alerta].join('; '))}`).join('<br>')}</div>`;
  }
  if (!siglaDe(u)) h += `<div class="msg erro">${esc(u.nome)} ainda não tem sigla no cadastro da equipe. Sem ela o app não gera o código dos animais. O coordenador técnico define em Ajustes › Equipe.</div>`;
  if (ehCoordTec()) {
    const semNum = S.animais.filter(a => !a.anulado && !a.conflito && !a.externo && !a.numCampo).length;
    if (semNum) h += `<div class="msg info">${semNum} animal(is) ainda sem Nº de campo (ID) da planilha do IAT. Atribua em Ajustes › Dados depois de consolidar os pacotes.</div>`;
    const mesesSemSaz = [...Array(12)].map((_, i) => i + 1).filter(m => !S.cad.parametros.sazonalidade?.[m]);
    if (mesesSemSaz.includes(new Date().getMonth() + 1)) h += `<div class="msg aviso">Sazonalidade (seca/úmida) do mês atual não definida. Complete em Ajustes › Listas e limites.</div>`;
  }
  const vez = S.vez;
  const naoEnv = (await DB.all('eventos')).filter(e => !e.enviado && e.dev === S.disp.devId);
  const fotosNaoEnv = (await DB.all('fotos')).filter(f => !f.enviado).length;
  if (vez !== S.vez) return; // o usuário já mudou de tela
  if (naoEnv.length || fotosNaoEnv) h += `<div class="msg info"><b>${naoEnv.length} lançamento(s) e ${fotosNaoEnv} foto(s) ainda não enviados ao OneDrive.</b><br>Estão guardados neste celular. ${S.od.ultimoEnvio ? 'Último envio: ' + fmtDataHora(S.od.ultimoEnvio) + '.' : 'Nenhum envio feito ainda.'}</div>`;
  if (naoEnv.length && !navigator.onLine) h += `<button class="btn bloco" id="hB" style="margin-bottom:12px">⤓ Sem sinal? Gerar arquivo do dia para o WhatsApp</button>`;
  if (Persist.estado === false) h += `<div class="msg aviso">O navegador não garantiu armazenamento permanente. Instale o app na tela inicial e envie os dados com frequência.</div>`;

  const pend = S.animais.filter(a => !a.anulado && !a.externo && !DESTINOS_FINAIS.includes(a.destino.tipo) && !soltoPorOutro(a)).sort((a, b) => a.dataCaptura.localeCompare(b.dataCaptura));
  const conf = S.animais.filter(a => a.conflito && !a.anulado);
  h += `<div class="grade">
    <a class="btn pri" href="#novo">＋ Nova captura<small>próximo: ${esc(proximoCodigo(hojeISO()) || '—')}</small></a>
    <a class="btn" href="#lista">☰ Animais<small>${S.animais.filter(a => !a.anulado).length} registros</small></a>
    <a class="btn" href="#soltura">🕊 Registrar soltura<small>de qualquer animal</small></a>
    <a class="btn" href="#solturas">🗺 Solturas<small>por espécie</small></a>
  </div>`;
  h += `<div class="cartao" style="margin-top:12px"><h2>Animais sem destino final (${pend.length})</h2>`;
  h += pend.length ? pend.map(a => itemAnimal(a, `${diasEntre(a.dataCaptura, hojeISO())} dia(s)`)).join('') : '<p class="suave">Nenhuma pendência.</p>';
  h += '</div>';
  if (ehVet() || ehCoord()) {
    const semFicha = S.animais.filter(a => !a.anulado && !a.ficha && ['atendimento', 'obito', 'eutanasia'].includes(a.destino.tipo));
    const abertas = S.animais.filter(a => !a.anulado && a.ficha && !a.ficha.fechada);
    const revisar = S.animais.filter(a => !a.anulado && (a.ficha?.avisos || []).some(x => x.cod === 'eutanasia_saudavel'));
    h += `<div class="cartao"><h2>Fichas clínicas</h2>
      ${revisar.length && ehCoord() ? `<div class="msg erro">Para revisão da coordenação (eutanásia de animal saudável): ${revisar.map(a => esc(rotuloCompleto(a))).join(', ')}</div>` : ''}
      <h3>Sem ficha (${semFicha.length})</h3>${semFicha.map(a => itemAnimal(a, DESTINOS[a.destino.tipo])).join('') || '<p class="suave">Nenhum.</p>'}
      <h3>Não assinadas (${abertas.length})</h3>${abertas.map(a => itemAnimal(a, `ficha aberta em ${fmtData(a.ficha.dataAtendimento)}`)).join('') || '<p class="suave">Nenhuma.</p>'}</div>`;
  }
  if (ehCoord()) {
    const semCap = S.animais.filter(a => a.externo && !a.anulado), div = S.animais.filter(a => !a.externo && a.solturaEspecieId && a.especieId && a.solturaEspecieId !== a.especieId);
    if (semCap.length) h += `<div class="cartao"><h2>Solturas aguardando a captura (${semCap.length})</h2><p class="suave">Registradas por quem soltou; o registro de captura ainda não chegou a este aparelho. Consolide os pacotes de todos.</p>${semCap.map(a => itemAnimal(a)).join('')}</div>`;
    if (div.length) h += `<div class="cartao"><h2>Espécie diferente entre captura e soltura (${div.length})</h2>${div.map(a => itemAnimal(a, `soltura registrada como ${especie(a.solturaEspecieId)?.cientifico || '?'}`)).join('')}</div>`;
  }
  if (conf.length) h += `<div class="cartao"><h2>Conflitos de numeração (${conf.length})</h2><p class="suave">Mesmo ID lançado em dois aparelhos. O coordenador deve anular um deles ou corrigir.</p>${conf.map(a => itemAnimal(a)).join('')}</div>`;
  el.innerHTML = h;
  $('#hB') && ($('#hB').onclick = gerarArquivoDoDia);
  ligarItens();
}
function itemAnimal(a, extra = '') {
  const e = espR(a);
  if (a.externo) return `<div class="item" data-sol="${esc(a.id)}"><div><b>${esc(rotuloCompleto(a))}</b> · <i>${esc(e.cientifico || '?')}</i><br><span class="suave">soltura em ${fmtData(a.destino.data)} · captura em outro aparelho ${extra ? '· ' + esc(extra) : ''}</span></div><span class="etq fim">soltura</span></div>`;
  if (soltoPorOutro(a)) extra = (extra ? extra + ' · ' : '') + 'solto por outra pessoa (informado pelo coordenador)';
  const t = a.anulado ? '<span class="etq anulado">anulado</span>' : a.conflito ? '<span class="etq conf">conflito</span>' : DESTINOS_FINAIS.includes(a.destino.tipo) ? `<span class="etq fim">${esc(DESTINOS[a.destino.tipo])}</span>` : `<span class="etq aberto">${a.destino.tipo === 'atendimento' ? 'em atendimento' : 'sem destino'}</span>`;
  return `<div class="item" data-id="${esc(a.id)}"><div><b>${esc(rotuloCompleto(a))}</b> · <i>${esc(e?.cientifico || '?')}</i><br><span class="suave">${esc(e?.popular || '')} · ${fmtData(a.dataCaptura)} ${extra ? '· ' + esc(extra) : ''}</span></div>${t}</div>`;
}
function ligarItens() { $$('.item[data-id]').forEach(i => i.onclick = () => location.hash = '#animal/' + encodeURIComponent(i.dataset.id)); $$('.item[data-sol]').forEach(i => i.onclick = () => location.hash = '#soltura/' + encodeURIComponent(i.dataset.sol)); }

/* =========================================================
   Solturas por espécie (consulta em campo, sem internet)
   ========================================================= */
let espSolturas = '';
async function telaSolturas(arg) {
  $('#titulo').textContent = 'Solturas por espécie';
  if (arg) espSolturas = arg;
  const el = $('#tela');
  el.innerHTML = `<div class="cartao"><h2>Espécie</h2><div id="sEsp"></div></div>
    <div class="cartao"><h2>Onde estou?</h2><p class="suave">Leia o GPS no ponto onde pretende soltar: o app diz se está dentro da área de soltura e se há solturas da mesma espécie perto demais.</p><div id="sPos"></div></div>
    <div id="sRes"></div>
    <p class="suave">${S.cad.solturasEquipe ? `Solturas da equipe atualizadas pelo coordenador em ${fmtDataHora(S.cad.atualizadoEm)} (cadastros v${S.cad.versao}).` : 'Este aparelho ainda não recebeu a lista de solturas da equipe: aparecem só as da Etapa 1 e as lançadas aqui.'}</p>`;
  let pos = null;
  const desenhar = () => {
    const box = $('#sRes'), e = especie(espSolturas);
    if (!e) { box.innerHTML = ''; return; }
    const lista = solturasDaEspecie(e.cientifico);
    if (pos) for (const s of lista) { s.d = Geo.distM(pos.lat, pos.lon, s.lat, s.lon); s.rumo = rumo(pos.lat, pos.lon, s.lat, s.lon); }
    lista.sort((a, b) => pos ? a.d - b.d : (b.data || '').localeCompare(a.data || ''));
    box.innerHTML = `${pos ? `<div class="cartao"><h2>Posso soltar aqui?</h2>${avaliarPontoSoltura(lista, pos).map(v => `<div class="msg ${v.ok ? 'ok' : 'erro'}">${v.ok ? '✔' : '✖'} ${esc(v.t)}</div>`).join('')}</div>` : ''}
      <div class="cartao"><h2>${lista.length} soltura(s) de <i>${esc(e.cientifico)}</i></h2><div id="mapaSol"></div>
      ${lista.map(s => `<div class="item" style="cursor:default"><div><b>${esc(s.rot)}</b> · ${fmtData(s.data)}<br><span class="suave">${esc(s.origem)}${pos ? ` · ${fmtDist(s.d)} para ${s.rumo}` : ''}</span></div><a class="etq" href="${linkMapa(s.lat, s.lon)}" target="_blank" rel="noopener">abrir no mapa</a></div>`).join('') || '<p class="suave">Nenhuma soltura registrada desta espécie.</p>'}
      <p class="suave">"Abrir no mapa" usa o Google Maps. Sem sinal, funciona se a região tiver sido baixada antes no Google Maps (Mapas off-line).</p></div>`;
    mapaSolturas($('#mapaSol'), lista, pos);
  };
  widgetEspecie($('#sEsp'), espSolturas, v => { espSolturas = v; desenhar(); });
  widgetPonto($('#sPos'), null, p => { pos = p; desenhar(); });
  desenhar();
}

/* =========================================================
   Soltura de animal capturado em outro aparelho (pelo código da etiqueta)
   ========================================================= */
const RE_CODIGO = /^[A-Z]{2,3}-\d{6}-\d{2,3}$/;
function normalizarCodigo(t) {
  t = (t || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const m = t.match(/^ID\s*0*(\d{1,4})$/); if (m) return `ID ${padID(m[1])}`;
  return t.replace(/\s/g, '');
}
function acharAnimal(cod) { return S.animais.find(a => a.id === cod || (a.numCampo && `ID ${padID(a.numCampo)}` === cod)); }
const soltoPorOutro = a => (S.cad.solturasEquipe || []).some(x => x.cod === a.id) && a.destino.tipo !== 'soltura';

function validarSolturaExterna(r) {
  const E = [], A = [], P = S.cad.parametros, hoje = hojeISO(), ok = v => v !== undefined && v !== null && String(v).trim() !== '';
  if (!RE_CODIGO.test(r.id) && !/^ID \d{3,4}$/.test(r.id)) E.push('Código inválido. Use o código da etiqueta (ex.: PA-011226-01) ou o ID (ex.: ID 212).');
  if (!ok(r.especieId)) E.push('Escolha a espécie.');
  if (!ok(r.destino.data)) E.push('Informe a data da soltura.'); else if (r.destino.data > hoje) E.push('A data da soltura não pode ser no futuro.');
  if (!ok(r.soltura.areaId)) E.push('Escolha a área de soltura.');
  if (!r.soltura.ponto || !isFinite(r.soltura.ponto.lat)) E.push('Coordenada de soltura é obrigatória.');
  if (!ok(r.soltura.responsavelId)) E.push('Escolha o responsável pela soltura.');
  else { const st = situacaoPessoa(pessoa(r.soltura.responsavelId), r.destino.data || hoje); if (!st.ok) E.push(`Responsável pela soltura irregular: ${st.prob.join('; ')}.`); }
  if (r.soltura.ponto && isFinite(r.soltura.ponto.lat)) {
    const ar = area(r.soltura.areaId);
    if (ar) { const d = Geo.distAteArea(r.soltura.ponto.lat, r.soltura.ponto.lon, ar); if (d !== null && d > P.tolSolturaM) A.push({ cod: 'soltura_fora', texto: `Soltura a ${Math.round(d)} m fora da área "${ar.nome}" (tolerância: ${P.tolSolturaM} m).` }); }
    const prox = solturasProximas(r);
    if (prox.length) A.push({ cod: 'soltura_proxima', texto: `Soltura a menos de ${P.espacamentoSolturaM} m de ${prox.length} soltura(s) anterior(es) da mesma espécie: ${prox.map(p => `${p.s.rot} (${Math.round(p.d)} m)`).join(', ')}.` });
    if (r.soltura.ponto.prec && r.soltura.ponto.prec > P.precisaoGpsM) A.push({ cod: 'gps_soltura', texto: `Precisão do GPS na soltura de ±${Math.round(r.soltura.ponto.prec)} m (limite: ${P.precisaoGpsM} m).` });
  }
  return { erros: E, avisos: A };
}

async function telaSoltura(arg) {
  const u = usuario(), el = $('#tela');
  if (!u) { location.hash = '#inicio'; return; }
  $('#titulo').textContent = 'Registrar soltura';
  const cod = arg ? normalizarCodigo(decodeURIComponent(arg)) : '';
  if (!cod) {
    el.innerHTML = `<div class="cartao"><h2>Qual animal vai ser solto?</h2>
      <p class="suave">Digite o código da etiqueta do saco ou da caixa (ex.: PA-011226-01) ou o ID (ex.: ID 212). O animal pode ter sido capturado por qualquer pessoa, em qualquer aparelho.</p>
      <input id="sCod" autocapitalize="characters" placeholder="PA-011226-01" style="text-transform:uppercase"><button class="btn pri bloco" id="sBus">Continuar</button></div>
      <div class="cartao"><h2>Animais sem destino neste aparelho</h2>${S.animais.filter(a => !a.anulado && !a.externo && !DESTINOS_FINAIS.includes(a.destino.tipo)).map(a => itemAnimal(a)).join('') || '<p class="suave">Nenhum.</p>'}</div>`;
    ligarItens();
    const ir = () => { const c = normalizarCodigo($('#sCod').value); if (!c) return toast('Digite o código.'); location.hash = '#soltura/' + encodeURIComponent(c); };
    $('#sBus').onclick = ir; $('#sCod').onkeydown = e => { if (e.key === 'Enter') ir(); };
    return;
  }
  const local = acharAnimal(cod);
  if (local && !local.externo) { location.replace('#animal/' + encodeURIComponent(local.id)); return; } // a captura está neste aparelho: soltura no próprio registro
  const original = local || null;
  const r = original ? clone(original) : { id: cod, externo: true, especieId: '', destino: { tipo: 'soltura', data: hojeISO() }, soltura: { areaId: '', ponto: null, responsavelId: u.id, hora: horaLocal() }, obsSoltura: '', fotosSoltura: [], avisosSoltura: [] };
  if (!RE_CODIGO.test(cod) && !/^ID \d{3,4}$/.test(cod)) { el.innerHTML = `<div class="msg erro">"${esc(cod)}" não parece um código de etiqueta (ex.: PA-011226-01) nem um ID (ex.: ID 212).</div><a class="btn bloco" href="#soltura">Voltar</a>`; return; }
  const solts = S.cad.areas.filter(a => a.tipo === 'soltura' && a.ativo !== false), fotosNovas = [];
  el.innerHTML = `<div class="msg info"><b>${esc(cod)}</b> não foi capturado neste aparelho. A soltura fica registrada aqui e, na consolidação, se junta ao registro de quem capturou.</div>
    <div id="errosSol"></div>
    <div class="cartao"><h2>Soltura</h2>
      ${L('Espécie (confira com a etiqueta)', true)}<div id="sEsp2"></div>
      <div class="linha"><div>${L('Data', true)}<input id="sData" type="date" max="${hojeISO()}" value="${esc(r.destino.data)}"></div><div>${L('Hora')}<input id="sHora" type="time" value="${esc(r.soltura.hora || '')}"></div></div>
      ${L('Área de soltura', true)}<select id="sArea">${opcoes(solts.map(a => [a.id, a.nome]), r.soltura.areaId)}</select>
      ${L('Coordenada da soltura', true)}<div id="sPto"></div><div id="sProx"></div>
      ${L('Responsável pela soltura', true)}<select id="sResp">${opcoes(S.cad.equipe.filter(p => p.ativo).map(p => { const st = situacaoPessoa(p); return [p.id, p.nome + (st.ok ? '' : ' (irregular)'), !st.ok]; }), r.soltura.responsavelId)}</select>
      ${L('Fotos da soltura')}<div class="gps"><label class="btn" style="margin:0">📷 Câmera<input id="sCam" type="file" accept="image/*" capture="environment" class="oculto"></label><label class="btn" style="margin:0">🖼 Galeria<input id="sGal" type="file" accept="image/*" multiple class="oculto"></label></div><div class="fotos" id="sFotos"></div>
      ${L('Observações')}<textarea id="sObs">${esc(r.obsSoltura || '')}</textarea></div>
    <button class="btn pri bloco" id="sSalvar">💾 Salvar soltura neste celular</button>
    ${original ? `<div class="cartao" style="margin-top:12px"><h2>Histórico</h2><div id="hist"></div></div>` : ''}`;
  widgetEspecie($('#sEsp2'), r.especieId, v => { r.especieId = v; prox(); });
  const wP = widgetPonto($('#sPto'), r.soltura.ponto, p => {
    r.soltura.ponto = p;
    const dentro = solts.find(a => Geo.distAteArea(p.lat, p.lon, a) === 0); if (dentro) $('#sArea').value = dentro.id;
    prox();
  });
  function prox() {
    const box = $('#sProx'); if (!r.especieId) { box.innerHTML = ''; return; }
    const l = solturasDaEspecie(espR(r).cientifico, r.id), pr = r.soltura.ponto ? solturasProximas(r) : [];
    box.innerHTML = `<button type="button" class="btn bloco" id="sMapa">🗺 Mapa das solturas desta espécie (${l.length})</button>` + (pr.length ? `<div class="msg aviso">A menos de ${S.cad.parametros.espacamentoSolturaM} m: ${pr.map(p => `${esc(p.s.rot)} (${Math.round(p.d)} m)`).join(', ')}</div>` : '');
    $('#sMapa').onclick = () => { dialogo(`<h3><i>${esc(espR(r).cientifico)}</i></h3><div id="dlgMapa"></div>${r.soltura.ponto ? avaliarPontoSoltura(l, r.soltura.ponto).map(v => `<div class="msg ${v.ok ? 'ok' : 'aviso'}">${v.ok ? '✔' : '✖'} ${esc(v.t)}</div>`).join('') : ''}`); mapaSolturas($('#dlgMapa'), l, r.soltura.ponto); };
  }
  prox();
  const desenharFotos = async () => { const salvas = original ? await DB.byIndex('fotos', 'rid', original.id) : []; const box = $('#sFotos'); box.innerHTML = ''; for (const f of [...salvas, ...fotosNovas]) { const i = document.createElement('img'); i.src = URL.createObjectURL(f.blob); box.appendChild(i); } };
  const addF = async e => { const cam = e.target.id === 'sCam', arqs = [...e.target.files]; e.target.value = ''; const pa = cam ? gpsAgora() : Promise.resolve(null);
    for (const arq of arqs) { try { const orig = await Exif.ler(arq), blob = await comprimirFoto(arq); let geo = isFinite(orig.lat) ? { lat: orig.lat, lon: orig.lon, prec: null, origem: 'foto' } : null; if (!geo) { const p = await pa; if (p) geo = { ...p, origem: 'gps' }; } fotosNovas.push({ uid: `${S.disp.devId}-F${Date.now().toString(36)}${uidAleatorio(3)}`, blob, ts: new Date().toISOString(), geo }); } catch { toast('Não foi possível ler uma das fotos.'); } }
    desenharFotos(); };
  $('#sCam').onchange = addF; $('#sGal').onchange = addF; desenharFotos();
  if (original) desenharHistorico(original.id);
  const ler = () => { const x = clone(r); x.destino.data = $('#sData').value; x.soltura.hora = $('#sHora').value; x.soltura.areaId = $('#sArea').value; x.soltura.responsavelId = $('#sResp').value; x.soltura.ponto = wP.valor(); x.obsSoltura = $('#sObs').value.trim(); return x; };
  const inicial = JSON.stringify(ler());
  saidaPendente = async () => (JSON.stringify(ler()) === inicial && !fotosNovas.length) ? true : confirmar('Há dados não salvos nesta soltura. Sair mesmo assim?', 'Sair sem salvar');
  saidaPendente.hash = location.hash;
  $('#sSalvar').onclick = async () => {
    const x = ler(), { erros, avisos } = validarSolturaExterna(x);
    if (erros.length) { $('#errosSol').innerHTML = `<div class="msg erro"><b>Não é possível salvar:</b><ul style="margin:6px 0 0;padding-left:18px">${erros.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`; $('#errosSol').scrollIntoView({ block: 'center' }); return; }
    $('#errosSol').innerHTML = '';
    const ant = new Map((original?.avisosSoltura || []).map(a => [a.cod, a.justificativa]));
    if (avisos.length) {
      const ok = await dialogo(`<h3>Confira antes de salvar</h3>${avisos.map((a, i) => `<div class="msg aviso">${esc(a.texto)}</div><textarea data-j="${i}" placeholder="Justificativa">${esc(ant.get(a.cod) || '')}</textarea>`).join('')}`,
        [{ t: 'Voltar e corrigir', v: false }, { t: 'Salvar', v: true, pri: true, antes: () => { for (const t of $$('[data-j]', $('#dlg'))) if (t.value.trim().length < 5) { toast('Justifique cada aviso.'); return false; } } }]);
      if (!ok) return;
      $$('[data-j]', $('#dlg')).forEach(t => avisos[Number(t.dataset.j)].justificativa = t.value.trim());
    }
    const agora = new Date().toISOString();
    for (const f of fotosNovas) {
      const geo = f.geo || (x.soltura.ponto ? { lat: x.soltura.ponto.lat, lon: x.soltura.ponto.lon, prec: x.soltura.ponto.prec, origem: 'ponto da soltura' } : null);
      let blob = f.blob; try { blob = await Exif.gravar(f.blob, { ...(geo || {}), quando: new Date(f.ts), descricao: `${x.id} - soltura - ${espR(x).cientifico || ''}` }); } catch { }
      await DB.put('fotos', { uid: f.uid, rid: x.id, blob, ts: f.ts, geo, enviado: false }); x.fotosSoltura = [...(x.fotosSoltura || []), f.uid];
    }
    x.avisosSoltura = avisos.map(a => ({ ...a, por: u.id, em: agora })); x.solturaEspecieId = x.especieId;
    x.solturaRegistradaPor = u.id; x.solturaRegistradaEm = agora; x._ref = refsDe(x);
    // só os campos da soltura: na junção com a captura, nada além disso é tocado
    const patch = { 'destino.tipo': 'soltura', 'destino.data': x.destino.data, 'soltura.areaId': x.soltura.areaId, 'soltura.ponto': x.soltura.ponto, 'soltura.responsavelId': x.soltura.responsavelId, 'soltura.hora': x.soltura.hora,
      fotosSoltura: x.fotosSoltura || [], obsSoltura: x.obsSoltura, avisosSoltura: x.avisosSoltura, solturaEspecieId: x.especieId, solturaRegistradaPor: u.id, solturaRegistradaEm: agora, '_ref.areaSoltura': x._ref.areaSoltura, '_ref.respSoltura': x._ref.respSoltura };
    const mud = original ? diferencas(original, x).map(({ campo, rotulo, de, para }) => ({ campo, rotulo, de, para })) : [{ campo: 'destino.tipo', rotulo: 'Soltura registrada (animal capturado em outro aparelho)', de: '', para: 'soltura' }];
    // registra o evento com o patch da soltura (sem herdar o aparelho de quem capturou)
    S.disp.seq = (S.disp.seq || 0) + 1; await salvarDisp();
    const ev = { uid: `${S.disp.devId}-${String(S.disp.seq).padStart(6, '0')}`, dev: S.disp.devId, devNome: S.disp.nome, seq: S.disp.seq, ts: agora, dia: hojeISO(), por: u.id, porNome: u.nome,
      tipo: 'soltura', rid: x.id, snap: x, patch, mud, motivo: original ? 'Correção da soltura' : '', avisos: x.avisosSoltura, versaoApp: VERSAO_APP, cadVersao: S.cad.versao, enviado: false };
    await DB.tx(['eventos', 'animais'], 'readwrite', t => { t.objectStore('eventos').put(ev); t.objectStore('animais').put(x); });
    const i = S.animais.findIndex(a => a.id === x.id); if (i >= 0) S.animais[i] = x; else S.animais.push(x);
    atualizarPendentes(); saidaPendente = null; Sync.tentarAutomatico();
    toast(`Soltura de ${x.id} salva neste celular.`); location.hash = '#soltura/' + encodeURIComponent(x.id); if (original) rotear();
  };
}

/* =========================================================
   Lista de animais
   ========================================================= */
let filtroLista = { txt: '', tipo: 'todos' };
async function telaLista() {
  $('#titulo').textContent = 'Animais';
  const vez = S.vez;
  const enviados = new Map(); for (const e of await DB.all('eventos')) if (!e.enviado) enviados.set(e.rid, true);
  if (vez !== S.vez) return;
  const el = $('#tela');
  el.innerHTML = `<div class="cartao"><input id="busca" placeholder="Buscar por ID, espécie, nome popular ou marcação" value="${esc(filtroLista.txt)}">
    <div class="abas" style="margin-top:10px">${[['todos', 'Todos'], ['abertos', 'Sem destino'], ['finais', 'Finalizados'], ['naoenv', 'Não enviados'], ['anulados', 'Anulados']].map(([v, t]) => `<button data-f="${v}" class="${filtroLista.tipo === v ? 'at' : ''}">${t}</button>`).join('')}</div>
    <div id="res"></div></div>`;
  const desenhar = () => {
    const q = filtroLista.txt.trim().toLowerCase();
    let l = S.animais.filter(a => {
      const e = espR(a);
      if (q && ![rotuloCompleto(a), e.cientifico, e.popular, a.marcacao?.numero].join(' ').toLowerCase().includes(q)) return false;
      if (filtroLista.tipo === 'anulados') return a.anulado;
      if (a.anulado) return false;
      if (filtroLista.tipo === 'abertos') return !DESTINOS_FINAIS.includes(a.destino.tipo);
      if (filtroLista.tipo === 'finais') return DESTINOS_FINAIS.includes(a.destino.tipo);
      if (filtroLista.tipo === 'naoenv') return enviados.has(a.id);
      return true;
    }).sort((a, b) => (b.dataCaptura + (b.horaCaptura || '') + b.criadoEm).localeCompare(a.dataCaptura + (a.horaCaptura || '') + a.criadoEm));
    $('#res').innerHTML = l.length ? l.map(a => itemAnimal(a, enviados.has(a.id) ? 'não enviado' : '')).join('') : '<p class="suave">Nenhum registro.</p>';
    ligarItens();
  };
  $('#busca').oninput = e => { filtroLista.txt = e.target.value; desenhar(); };
  $$('[data-f]').forEach(b => b.onclick = () => { filtroLista.tipo = b.dataset.f; $$('[data-f]').forEach(x => x.classList.toggle('at', x === b)); desenhar(); });
  desenhar();
}

/* =========================================================
   Widgets: ponto (GPS/digitado) e espécie
   ========================================================= */
function widgetPonto(cont, inicial, aoMudar) {
  let ponto = inicial ? { ...inicial } : null, modo = 'gps', vigia = null, tmr = null;
  const P = S.cad.parametros;
  const desenhar = () => {
    const u = ponto ? Geo.paraUTM(ponto.lat, ponto.lon) : null;
    cont.innerHTML = `
      <div class="gps"><button type="button" class="btn pri" data-a="gps">📍 Ler GPS</button>
      <button type="button" class="btn" data-a="dig">✎ Digitar</button></div>
      <div class="val" style="margin-top:8px">${ponto ? `${ponto.lat.toFixed(6)}, ${ponto.lon.toFixed(6)}<br>UTM ${u.zona}${u.letra} ${u.E} E / ${u.N} N ${ponto.prec ? `· <b style="color:${ponto.prec > P.precisaoGpsM ? 'var(--aviso)' : 'var(--ok)'}">±${Math.round(ponto.prec)} m</b>` : ''} · ${ponto.origem === 'gps' ? 'GPS' : 'digitado'}` : '<span class="suave">Sem coordenada.</span>'}</div>
      <div data-st class="suave"></div>
      <div data-dig class="${modo === 'dig' ? '' : 'oculto'}">
        <div class="abas" style="margin-top:8px"><button type="button" data-fmt="utm" class="at">UTM (SIRGAS 2000)</button><button type="button" data-fmt="gd">Graus decimais</button></div>
        <div data-utm class="linha"><div>${L('Zona')}<input data-z inputmode="numeric" value="22"></div><div>${L('E (m)')}<input data-e inputmode="numeric"></div><div>${L('N (m)')}<input data-n inputmode="numeric"></div></div>
        <div data-gd class="linha oculto"><div>${L('Latitude')}<input data-lat inputmode="decimal" placeholder="-25.190000"></div><div>${L('Longitude')}<input data-lon inputmode="decimal" placeholder="-49.310000"></div></div>
        <button type="button" class="btn bloco" data-a="usar">Usar esta coordenada</button>
      </div>`;
    let fmt = 'utm';
    $$('[data-fmt]', cont).forEach(b => b.onclick = () => { fmt = b.dataset.fmt; $$('[data-fmt]', cont).forEach(x => x.classList.toggle('at', x === b)); $('[data-utm]', cont).classList.toggle('oculto', fmt !== 'utm'); $('[data-gd]', cont).classList.toggle('oculto', fmt !== 'gd'); });
    $('[data-a=dig]', cont).onclick = () => { modo = modo === 'dig' ? 'gps' : 'dig'; parar(); desenhar(); };
    $('[data-a=gps]', cont).onclick = iniciarGPS;
    $('[data-a=usar]', cont).onclick = () => {
      const n = s => Number(String(s).trim().replace(',', '.'));
      let lat, lon;
      if (fmt === 'utm') {
        const z = n($('[data-z]', cont).value), E = n($('[data-e]', cont).value), N = n($('[data-n]', cont).value);
        if (!(z >= 1 && z <= 60) || !(E > 100000 && E < 900000) || !(N > 1000000 && N < 10000000)) return toast('Coordenada UTM fora do intervalo válido.');
        ({ lat, lon } = Geo.deUTM(z, true, E, N));
      } else {
        lat = n($('[data-lat]', cont).value); lon = n($('[data-lon]', cont).value);
        if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || !isFinite(lat) || !isFinite(lon)) return toast('Latitude/longitude inválidas.');
      }
      ponto = { lat, lon, prec: null, origem: 'digitado', ts: new Date().toISOString() }; modo = 'gps'; desenhar(); aoMudar(ponto);
    };
  };
  const parar = () => { if (vigia !== null) navigator.geolocation.clearWatch(vigia); vigia = null; clearTimeout(tmr); };
  function iniciarGPS() {
    if (!navigator.geolocation) return toast('Este aparelho não oferece GPS ao navegador. Digite a coordenada.');
    parar(); let melhor = null; const st = $('[data-st]', cont); st.textContent = 'Procurando satélites… (funciona sem internet; fique em céu aberto se possível)';
    const fim = () => { parar(); if (melhor) { ponto = melhor; desenhar(); aoMudar(ponto); } else { $('[data-st]', cont).textContent = 'GPS não respondeu. Tente de novo ou digite a coordenada.'; } };
    vigia = navigator.geolocation.watchPosition(p => {
      const c = { lat: p.coords.latitude, lon: p.coords.longitude, prec: p.coords.accuracy, origem: 'gps', ts: new Date(p.timestamp).toISOString() };
      if (!melhor || c.prec < melhor.prec) melhor = c;
      st.textContent = `Precisão atual ±${Math.round(c.prec)} m (melhor ±${Math.round(melhor.prec)} m)…`;
      if (melhor.prec <= 8) fim();
    }, err => { st.textContent = err.code === 1 ? 'Permissão de localização negada. Libere a localização para este app nas configurações do celular.' : 'Erro de GPS: ' + err.message; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 });
    tmr = setTimeout(fim, 25000);
  }
  desenhar();
  return { valor: () => ponto, parar };
}

function widgetEspecie(cont, inicialId, aoMudar) {
  let sel = inicialId;
  const desenhar = () => {
    const e = especie(sel);
    cont.innerHTML = e ? `<div class="msg ok" style="display:flex;justify-content:space-between;gap:8px;align-items:center"><div><b><i>${esc(e.cientifico)}</i></b> – ${esc(e.popular)}<br><span class="suave">${esc(e.grupo)} · BR: ${esc(e.ameacaBR || '—')} · PR: ${esc(e.ameacaPR || '—')} · IUCN: ${esc(e.iucn || '—')}</span></div><button type="button" class="btn" data-tr>Trocar</button></div>`
      : `<input data-q placeholder="Digite parte do nome científico ou popular" autocomplete="off"><div data-r></div>`;
    if (e) { $('[data-tr]', cont).onclick = () => { sel = ''; aoMudar(''); desenhar(); $('[data-q]', cont).focus(); }; return; }
    const q = $('[data-q]', cont), r = $('[data-r]', cont);
    q.oninput = () => {
      const t = q.value.trim().toLowerCase(); if (t.length < 2) { r.innerHTML = ''; return; }
      const l = S.cad.especies.filter(x => (x.cientifico + ' ' + x.popular).toLowerCase().includes(t)).slice(0, 12);
      r.innerHTML = l.length ? l.map(x => `<div class="item" data-e="${esc(x.id)}"><div><i>${esc(x.cientifico)}</i><br><span class="suave">${esc(x.popular)} · ${esc(x.grupo)}</span></div></div>`).join('') : '<p class="suave">Nenhuma espécie encontrada. Se faltar na lista, o coordenador técnico inclui em Ajustes › Espécies.</p>';
      $$('[data-e]', r).forEach(i => i.onclick = () => { sel = i.dataset.e; aoMudar(sel); desenhar(); });
    };
  };
  desenhar();
}

/* =========================================================
   Formulário do animal (captura, destino e soltura)
   ========================================================= */
function lerCaminho(o, c) { return c.split('.').reduce((x, k) => x?.[k], o); }
function gravarCaminho(o, c, v) { const ks = c.split('.'); let x = o; for (const k of ks.slice(0, -1)) x = x[k] ??= {}; x[ks.at(-1)] = v; }

/* ---------- EXIF: ler a posição/data originais e gravar posição/data/código na foto ---------- */
const Exif = {
  /* Lê GPS e data de um JPEG (quando o celular os manteve). Devolve { lat, lon, data } ou {} */
  async ler(arq) {
    try {
      const b = new Uint8Array(await arq.slice(0, 256 * 1024).arrayBuffer()), dv = new DataView(b.buffer);
      if (dv.getUint16(0) !== 0xFFD8) return {};
      let p = 2;
      while (p < b.length - 4) {
        const m = dv.getUint16(p), len = dv.getUint16(p + 2);
        if (m === 0xFFE1 && String.fromCharCode(...b.slice(p + 4, p + 8)) === 'Exif') return Exif.lerTIFF(dv, p + 10);
        if ((m & 0xFF00) !== 0xFF00) break; p += 2 + len;
      }
    } catch { }
    return {};
  },
  lerTIFF(dv, t) {
    const le = dv.getUint16(t) === 0x4949, u16 = o => dv.getUint16(t + o, le), u32 = o => dv.getUint32(t + o, le);
    const ifd = o => { const n = u16(o), m = {}; for (let i = 0; i < n; i++) { const e = o + 2 + i * 12; m[u16(e)] = { type: u16(e + 2), count: u32(e + 4), off: e + 8 }; } return m; };
    const val = e => (e.type === 2 || e.type === 1) && e.count > 4 ? u32(e.off) : e.off;
    const str = e => { const o = e.count > 4 ? u32(e.off) : e.off; let s = ''; for (let i = 0; i < e.count - 1; i++) s += String.fromCharCode(dv.getUint8(t + o + i)); return s; };
    const rats = e => { const o = u32(e.off); return [0, 1, 2].map(i => u32(o + i * 8) / (u32(o + i * 8 + 4) || 1)); };
    const i0 = ifd(u32(4)), out = {};
    if (i0[0x8825]) {
      const g = ifd(u32(i0[0x8825].off));
      if (g[2] && g[4]) {
        const [a, b2, c] = rats(g[2]), [d, e2, f] = rats(g[4]);
        out.lat = (a + b2 / 60 + c / 3600) * (g[1] && str(g[1]) === 'S' ? -1 : 1);
        out.lon = (d + e2 / 60 + f / 3600) * (g[3] && str(g[3]) === 'W' ? -1 : 1);
        if (!isFinite(out.lat) || !isFinite(out.lon) || (out.lat === 0 && out.lon === 0)) { delete out.lat; delete out.lon; }
      }
    }
    if (i0[0x8769]) { const x = ifd(u32(i0[0x8769].off)); if (x[0x9003]) out.data = str(x[0x9003]); }
    return out;
  },
  /* Grava EXIF (descrição, data, GPS) num JPEG gerado pelo app */
  async gravar(blob, { lat, lon, prec, quando, descricao }) {
    const ascii = t => { const s = String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '?'); const a = new Uint8Array(s.length + 1); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
    const u32 = v => { const a = new Uint8Array(4); new DataView(a.buffer).setUint32(0, v, true); return a; };
    const rat = l => { const a = new Uint8Array(l.length * 8), d = new DataView(a.buffer); l.forEach(([n, q], i) => { d.setUint32(i * 8, n, true); d.setUint32(i * 8 + 4, q, true); }); return a; };
    const dms = v => { v = Math.abs(v); const g = Math.floor(v), mf = (v - g) * 60, m = Math.floor(mf), s = (mf - m) * 60; return rat([[g, 1], [m, 1], [Math.round(s * 10000), 10000]]); };
    const z = n => String(n).padStart(2, '0'), d = quando || new Date();
    const dt = `${d.getFullYear()}:${z(d.getMonth() + 1)}:${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
    const E = (tag, type, data, count) => ({ tag, type, data, count: count ?? (type === 2 || type === 1 ? data.length : type === 5 ? data.length / 8 : 1) });
    const montar = (ents, base) => {
      ents.sort((a, b) => a.tag - b.tag);
      const n = ents.length, tam = 2 + n * 12 + 4, cab = new Uint8Array(tam), v = new DataView(cab.buffer), extras = [];
      let off = base + tam; v.setUint16(0, n, true);
      ents.forEach((e, i) => {
        const p = 2 + i * 12; v.setUint16(p, e.tag, true); v.setUint16(p + 2, e.type, true); v.setUint32(p + 4, e.count, true);
        if (e.data.length <= 4) cab.set(e.data, p + 8); else { v.setUint32(p + 8, off, true); extras.push(e.data); off += e.data.length; if (e.data.length % 2) { extras.push(new Uint8Array(1)); off++; } }
      });
      const out = new Uint8Array(off - base); out.set(cab); let q = tam; for (const x of extras) { out.set(x, q); q += x.length; } return out;
    };
    const temGPS = isFinite(lat) && isFinite(lon);
    const ifd0 = p => [E(0x010E, 2, ascii(descricao)), E(0x0131, 2, ascii('Resgate de Fauna ' + VERSAO_APP)), E(0x0132, 2, ascii(dt)), E(0x8769, 4, u32(p.exif)), ...(temGPS ? [E(0x8825, 4, u32(p.gps))] : [])];
    const t0 = montar(ifd0({ exif: 0, gps: 0 }), 8), exifBase = 8 + t0.length;
    const exif = montar([E(0x9003, 2, ascii(dt)), E(0x9004, 2, ascii(dt))], exifBase), gpsBase = exifBase + exif.length;
    const gps = temGPS ? montar([E(0x0000, 1, new Uint8Array([2, 3, 0, 0])), E(0x0001, 2, ascii(lat < 0 ? 'S' : 'N')), E(0x0002, 5, dms(lat)), E(0x0003, 2, ascii(lon < 0 ? 'W' : 'E')), E(0x0004, 5, dms(lon)),
      E(0x0012, 2, ascii('WGS-84')), ...(prec ? [E(0x001F, 5, rat([[Math.round(prec * 100), 100]]))] : [])], gpsBase) : new Uint8Array(0);
    const i0 = montar(ifd0({ exif: exifBase, gps: gpsBase }), 8);
    const tiff = new Uint8Array(8 + i0.length + exif.length + gps.length);
    tiff.set([0x49, 0x49, 0x2A, 0x00, 8, 0, 0, 0]); tiff.set(i0, 8); tiff.set(exif, exifBase); tiff.set(gps, gpsBase);
    const app1 = new Uint8Array(4 + 6 + tiff.length); app1.set([0xFF, 0xE1, (app1.length - 2) >> 8, (app1.length - 2) & 0xFF]); app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); app1.set(tiff, 10);
    const j = new Uint8Array(await blob.arrayBuffer()); let resto = 2;
    while (j[resto] === 0xFF && (j[resto + 1] === 0xE0 || j[resto + 1] === 0xE1)) resto += 2 + ((j[resto + 2] << 8) | j[resto + 3]); // tira APP0/APP1 antigos
    return new Blob([j.slice(0, 2), app1, j.slice(resto)], { type: 'image/jpeg' });
  }
};
/* Posição atual para a foto (rápida: aceita leitura de até 1 minuto atrás) */
const gpsAgora = () => new Promise(res => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, prec: p.coords.accuracy }), () => res(null), { enableHighAccuracy: true, maximumAge: 60000, timeout: 15000 }); });

async function comprimirFoto(arq, max = 1600, q = 0.8) {
  const url = URL.createObjectURL(arq);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise(res => cv.toBlob(res, 'image/jpeg', q));
  } finally { URL.revokeObjectURL(url); }
}

async function telaAnimal(id) {
  const u = usuario(), el = $('#tela');
  if (!u) { location.hash = '#inicio'; return; }
  const original = id ? S.animais.find(a => a.id === id) : null;
  if (original?.externo) { location.replace('#soltura/' + encodeURIComponent(id)); return; }
  if (id && !original) { el.innerHTML = `<div class="msg erro">Registro ${esc(id)} não encontrado neste celular.</div>`; return; }
  if (!original) {
    const st = situacaoPessoa(u);
    if (!st.ok) { el.innerHTML = `<div class="msg erro">Lançamento bloqueado para ${esc(u.nome)}: ${esc(st.prob.join('; '))}.</div>`; return; }
    if (!siglaDe(u)) { el.innerHTML = `<div class="msg erro">${esc(u.nome)} ainda não tem sigla no cadastro da equipe. O coordenador técnico define em Ajustes › Equipe.</div>`; return; }
  }
  const r = original ? clone(original) : novoRegistro();
  r.atendimento ??= { dataEntrada: '' };
  r.biometria ??= { realizada: '', valores: {}, justificativa: '', obs: '' }; r.biometria.valores ??= {};
  const fotosNovas = [];
  $('#titulo').textContent = original ? rotulo(original) : 'Nova captura';
  const C = S.cad, hoje = hojeISO();
  const equipeOps = (data, filtro = () => true) => C.equipe.filter(p => p.ativo && filtro(p)).map(p => { const s = situacaoPessoa(p, data || hoje); return [p.id, p.nome + (s.ok ? '' : ' (irregular)'), !s.ok]; });
  const frentes = C.areas.filter(a => a.tipo === 'supressao' && a.ativo !== false), solts = C.areas.filter(a => a.tipo === 'soltura' && a.ativo !== false);
  const campo = (k, rot, tipo = 'text', ob = true, extra = '') => `${L(rot, ob)}<input data-k="${k}" type="${tipo}" value="${esc(lerCaminho(r, k) ?? '')}" ${extra}>`;
  const sel = (k, rot, ops, ob = true) => `${L(rot, ob)}<select data-k="${k}">${opcoes(ops, lerCaminho(r, k))}</select>`;

  let h = '';
  if (original?.anulado) h += `<div class="msg erro">Registro anulado. Mantido apenas para histórico.</div>`;
  if (original?.conflito) h += `<div class="msg erro">Conflito de numeração: este ID também foi lançado em outro aparelho. Confira com a equipe e anule o registro errado.</div>`;
  if (!original) h += `<div class="msg info">Código deste animal: <b id="codPrev">${esc(proximoCodigo(r.dataCaptura))}</b>. Use-o na etiqueta do saco ou da caixa. O Nº de campo (ID) da planilha do IAT é dado na consolidação.</div>`;
  else h += `<div class="msg info">Código: <b>${esc(original.id)}</b> · Nº de campo (IAT): <b>${original.numCampo ? 'ID ' + padID(original.numCampo) : 'ainda não atribuído'}</b></div>`;
  if (original?.solturaRegistradaPor) h += `<div class="msg info">Soltura registrada por <b>${esc(pessoa(original.solturaRegistradaPor)?.nome || '')}</b> em outro aparelho (${fmtDataHora(original.solturaRegistradaEm)}).${original.obsSoltura ? ' Obs.: ' + esc(original.obsSoltura) : ''}${(original.avisosSoltura || []).map(a => `<br>⚠ ${esc(a.texto)} Justificativa: ${esc(a.justificativa)}`).join('')}</div>`;
  h += `<div id="errosForm"></div>
  <div class="cartao"><h2>Captura</h2>
    <div class="linha"><div>${campo('dataCaptura', 'Data', 'date', true, `max="${hoje}"`)}</div><div>${campo('horaCaptura', 'Hora', 'time', false)}</div></div>
    ${sel('coletorId', 'Coletor', equipeOps(r.dataCaptura))}
    ${frentes.length ? sel('frenteId', 'Frente de supressão', frentes.map(a => [a.id, a.nome + (a.etapa ? ` (${a.etapa})` : '')])) + '<div id="frNota" class="suave"></div>' : '<p class="msg aviso">Nenhum polígono de frente de supressão cadastrado: a conferência do ponto de captura fica desligada.</p>'}
    ${L('Coordenada de captura', true)}<div id="wCap"></div>
    ${sel('campanha', 'Campanha / fase', C.listas.campanhas)}
    <div class="linha"><div>${sel('metodoTipo', 'Método', ['Direto', 'Indireto'])}</div><div>${sel('tipoRegistro', 'Tipo de registro', ['Primário', 'Secundário'])}</div></div>
    ${sel('metodo', 'Metodologia empregada', C.listas.metodologias)}
    ${sel('fitofisionomia', 'Fitofisionomia', [...new Set([...C.listas.fitofisionomias, ...(r.fitofisionomia ? [r.fitofisionomia] : [])])])}<div id="fitoNota" class="suave"></div>
  </div>
  <div class="cartao"><h2>Animal</h2>
    ${L('Espécie', true)}<div id="wEsp"></div>
    ${sel('condicao', 'Condição na captura', C.listas.condicoes)}
    <div class="linha"><div>${sel('sexo', 'Sexo', ['Macho', 'Fêmea', 'Indeterminado', 'Não avaliado'])}</div><div>${sel('faixaEtaria', 'Faixa etária', ['Adulto', 'Jovem', 'Filhote', 'Ovo', 'Não avaliado'])}</div></div>
    <h3>Biometria</h3>
    ${sel('biometria.realizada', 'Biometria realizada?', ['Sim', 'Não'])}
    <div id="bioSim"></div>
    <div id="bioNao">${sel('biometria.justificativa', 'Por que não foi feita?', C.listas.justificativasBiometria || [])}${L('Detalhe (obrigatório se "Outra")')}<input data-k="biometria.obs" value="${esc(r.biometria.obs || '')}"></div>
    <div class="linha"><div>${sel('marcacao.tipo', 'Marcação', C.listas.marcacoes)}</div><div>${campo('marcacao.numero', 'Nº / código', 'text', false)}</div></div>
    ${L('Fotos')}<div class="gps"><label class="btn" style="margin:0">📷 Câmera<input id="fCam" type="file" accept="image/*" capture="environment" class="oculto"></label><label class="btn" style="margin:0">🖼 Galeria<input id="fGal" type="file" accept="image/*" multiple class="oculto"></label></div>
    <div class="fotos" id="fotos"></div>
    ${L('Observações')}<textarea data-k="obs">${esc(r.obs)}</textarea>
  </div>
  <div class="cartao"><h2>Destino</h2>
    ${sel('destino.tipo', 'Destino', Object.entries(DESTINOS))}
    <div data-dest="atendimento">${campo('atendimento.dataEntrada', 'Entrada no CETAS', 'date', true, `max="${hoje}"`)}<p class="suave">A ficha clínica entra na Etapa 2. O animal continua na lista de pendências até receber um destino final.</p></div>
    <div data-dest="soltura obito eutanasia encaminhamento">${campo('destino.data', 'Data do destino', 'date', true, `max="${hoje}"`)}</div>
    <div data-dest="soltura">
      ${sel('soltura.areaId', 'Área de soltura', solts.map(a => [a.id, a.nome]))}
      ${L('Coordenada da soltura', true)}<div id="wSol"></div><div id="proxSol"></div>
      ${sel('soltura.responsavelId', 'Responsável pela soltura', equipeOps(r.destino.data))}
    </div>
    <div data-dest="obito">${campo('obito.causa', 'Causa provável do óbito')}</div>
    <div data-dest="eutanasia">
      ${C.listas.metodosEutanasia?.length ? sel('eutanasia.metodo', 'Método', C.listas.metodosEutanasia) : campo('eutanasia.metodo', 'Método')}
      ${L('Motivo', true)}<textarea data-k="eutanasia.motivo">${esc(r.eutanasia.motivo)}</textarea>
      ${sel('eutanasia.responsavelId', 'Veterinário responsável', equipeOps(r.destino.data, p => p.perfil === 'vet'))}
    </div>
    <div data-dest="obito eutanasia">
      <label class="chk"><input type="checkbox" data-k="colecao.destinado" ${r.colecao.destinado ? 'checked' : ''}> Material destinado a coleção científica</label>
      <div data-col>${sel('colecao.instituicao', 'Instituição', C.listas.instituicoes)}
      <div class="linha"><div>${campo('colecao.tombo', 'Nº de tombo', 'text', false)}</div><div>${campo('colecao.dataEntrega', 'Data de entrega', 'date', false)}</div></div>
      <p class="suave">O tombo pode ser lançado depois, quando a instituição informar.</p></div>
    </div>
    <div data-dest="encaminhamento">${campo('encaminhamento.instituicao', 'Instituição de destino')}${L('Motivo', true)}<textarea data-k="encaminhamento.motivo">${esc(r.encaminhamento.motivo)}</textarea></div>
  </div>
  ${original?.avisos?.length ? `<div class="cartao"><h2>Avisos justificados</h2>${original.avisos.map(a => `<div class="msg aviso">${esc(a.texto)}<br><b>Justificativa:</b> ${esc(a.justificativa)}</div>`).join('')}</div>` : ''}
  ${original?.anulado ? '' : `<button class="btn pri bloco" id="btSalvar">💾 Salvar neste celular</button>`}
  ${original && ehCoord() && !original.anulado ? `<button class="btn perigo bloco" id="btAnular">Anular registro</button>` : ''}
  ${original ? `<div class="cartao" style="margin-top:12px"><h2>Ficha clínica</h2>${original.ficha
    ? `<p><b>${esc(rotuloFicha(original))}</b> · ${esc(original.ficha.condicaoFinal)} · ${original.ficha.fechada ? `assinada por ${esc(pessoa(original.ficha.fechadaPor)?.nome || '')}` : '<span class="etq aberto">não assinada</span>'}</p><a class="btn bloco" href="#ficha/${encodeURIComponent(original.id)}">Abrir ficha clínica</a>`
    : ehVet() ? `<p class="suave">Este animal ainda não tem ficha clínica.</p><a class="btn pri bloco" href="#ficha/${encodeURIComponent(original.id)}">＋ Abrir ficha clínica</a>` : '<p class="suave">Sem ficha clínica. Só um veterinário abre a ficha.</p>'}</div>` : ''}
  ${original ? `<div class="cartao" style="margin-top:12px"><h2>Histórico</h2><div id="hist"></div></div>` : ''}`;
  el.innerHTML = h;

  // widgets
  const wCap = widgetPonto($('#wCap'), r.captura, p => { r.captura = p; frenteAutomatica(p); fitoAutomatica(p); });
  /* Fitofisionomia pelo mapa de vegetação (polígonos do tipo "Fitofisionomia") */
  function fitoAutomatica(p) {
    const sel = $('[data-k="fitofisionomia"]'), nota = $('#fitoNota'); if (!sel || !p) return;
    const mapa = S.cad.areas.filter(a => a.tipo === 'fitofisionomia' && a.ativo !== false); if (!mapa.length) return;
    const dentro = mapa.find(a => a.poligonos.some(pg => Geo.dentroAnel(p.lat, p.lon, pg)));
    if (!dentro) { nota.innerHTML = '<span style="color:var(--aviso)">⚠ Ponto fora do mapa de vegetação: escolha a fitofisionomia à mão.</span>'; return; }
    if (![...sel.options].some(o => o.value === dentro.classe)) sel.add(new Option(dentro.classe, dentro.classe));
    sel.value = dentro.classe; nota.innerHTML = `✔ Preenchida pelo mapa de vegetação: ${esc(dentro.classe)}.`;
  }
  /* Frente de supressão escolhida pelo ponto de captura (polígonos do KMZ); dá para trocar à mão */
  function frenteAutomatica(p) {
    const sel = $('[data-k="frenteId"]'), nota = $('#frNota'); if (!sel || !p) return;
    const fr = S.cad.areas.filter(a => a.tipo === 'supressao' && a.ativo !== false).map(a => ({ a, d: Geo.distAteArea(p.lat, p.lon, a) })).filter(x => x.d !== null).sort((x, y) => x.d - y.d);
    if (!fr.length) return;
    const dentro = fr.filter(x => x.d === 0);
    sel.value = fr[0].a.id;
    nota.innerHTML = dentro.length === 1 ? `✔ Preenchida pelo ponto de captura: dentro de "${esc(fr[0].a.nome)}".`
      : dentro.length > 1 ? `⚠ O ponto está dentro de ${dentro.length} frentes (${dentro.map(x => esc(x.a.nome)).join(', ')}). Confira qual é a certa.`
      : `<span style="color:var(--aviso)">⚠ Ponto fora de todas as frentes. Escolhida a mais próxima: "${esc(fr[0].a.nome)}", a ${fmtDist(fr[0].d)}.</span>`;
  }
  const wSol = widgetPonto($('#wSol'), r.soltura.ponto, p => { r.soltura.ponto = p; mostrarProximas(); });
  widgetEspecie($('#wEsp'), r.especieId, v => { guardarBio(); r.especieId = v; desenharBio(); mostrarProximas(); });
  // biometria: campos conforme o grupo da espécie
  function guardarBio() { for (const i of $$('[data-bio]')) { if (i.value !== '') r.biometria.valores[i.dataset.bio] = i.dataset.sn ? i.value : Number(i.value); else delete r.biometria.valores[i.dataset.bio]; } }
  function desenharBio() {
    const box = $('#bioSim'), g = espR(r).grupo, meds = medidasDoGrupo(g);
    box.innerHTML = !r.especieId ? '<p class="suave">Escolha a espécie para ver as medidas do grupo.</p>' : !meds.length ? `<p class="msg aviso">Sem medidas cadastradas para ${esc(g || 'este grupo')}.</p>` :
      `<p class="suave">${esc(g)} · medidas com * são obrigatórias</p><div class="grade" style="grid-template-columns:1fr 1fr;gap:0 10px">${meds.map(m => {
        const v = r.biometria.valores[m.nome] ?? '';
        return `<div>${L(esc(m.nome), m.obrig)}${m.sn ? `<select data-bio="${esc(m.nome)}" data-sn="1">${opcoes(['Sim', 'Não'], v)}</select>` : `<input data-bio="${esc(m.nome)}" type="number" inputmode="decimal" step="any" min="0" value="${esc(v)}">`}</div>`;
      }).join('')}</div>`;
  }
  const atualizarBio = () => { const v = $('[data-k="biometria.realizada"]').value; $('#bioSim').classList.toggle('oculto', v !== 'Sim'); $('#bioNao').classList.toggle('oculto', v !== 'Não'); };
  $('[data-k="biometria.realizada"]').addEventListener('change', atualizarBio);
  desenharBio(); atualizarBio();
  function mostrarProximas() {
    const box = $('#proxSol'); if (!box) return;
    if (!r.especieId) { box.innerHTML = ''; return; }
    const lerDoForm = lerForm(); const prox = solturasProximas(lerDoForm);
    const todas = solturasDaEspecie(espR(lerDoForm).cientifico, r.id).length;
    box.innerHTML = `<button type="button" class="btn bloco" id="btMapaSol">🗺 Mapa das solturas desta espécie (${todas})</button>` + (!r.soltura.ponto ? '' : prox.length ? `<div class="msg aviso">A menos de ${C.parametros.espacamentoSolturaM} m: ${prox.map(p => `${esc(p.s.rot)} (${Math.round(p.d)} m)`).join(', ')}</div>` : `<p class="suave">${todas} soltura(s) anterior(es) desta espécie; nenhuma a menos de ${C.parametros.espacamentoSolturaM} m.</p>`);
    $('#btMapaSol').onclick = () => { const x = lerForm(), l = solturasDaEspecie(espR(x).cientifico, x.id); dialogo(`<h3><i>${esc(espR(x).cientifico)}</i></h3><div id="dlgMapa"></div>${x.soltura.ponto ? avaliarPontoSoltura(l, x.soltura.ponto).map(v => `<div class="msg ${v.ok ? 'ok' : 'aviso'}">${v.ok ? '✔' : '✖'} ${esc(v.t)}</div>`).join('') : ''}`); mapaSolturas($('#dlgMapa'), l, x.soltura.ponto); };
  }
  // mostrar/ocultar blocos do destino
  const atualizarDestino = () => {
    const t = $('[data-k="destino.tipo"]').value;
    $$('[data-dest]').forEach(d => d.classList.toggle('oculto', !d.dataset.dest.split(' ').includes(t)));
    const col = $('[data-k="colecao.destinado"]'); $('[data-col]').classList.toggle('oculto', !col.checked);
  };
  $('[data-k="destino.tipo"]').onchange = atualizarDestino; $('[data-k="colecao.destinado"]').onchange = atualizarDestino; atualizarDestino();
  if (!original) $('[data-k="dataCaptura"]').addEventListener('change', e => { const c = proximoCodigo(e.target.value); if (c) $('#codPrev').textContent = c; });
  $('[data-k="marcacao.tipo"]').addEventListener('change', e => { if (e.target.value === 'Sem marcação') $('[data-k="marcacao.numero"]').value = ''; });

  // fotos
  const fotosBox = $('#fotos');
  const desenharFotos = async () => {
    const salvas = original ? await DB.byIndex('fotos', 'rid', original.id) : [];
    fotosBox.innerHTML = '';
    for (const f of [...salvas, ...fotosNovas]) { const i = document.createElement('img'); i.src = URL.createObjectURL(f.blob); i.title = f.uid + (f.geo ? ` · ${f.geo.lat.toFixed(5)}, ${f.geo.lon.toFixed(5)} (${f.geo.origem})` : ' · sem posição'); fotosBox.appendChild(i); }
    const todas = [...salvas, ...fotosNovas];
    if (todas.length) fotosBox.insertAdjacentHTML('beforeend', `<p class="suave" style="width:100%;margin:4px 0 0">📍 ${todas.filter(f => f.geo).length} de ${todas.length} foto(s) com posição${fotosNovas.some(f => !f.geo) ? ' · as sem posição recebem o ponto da captura ao salvar' : ''}</p>`);
  };
  /* Cada foto guarda onde e quando foi tirada: posição/data originais do arquivo, se houver;
     senão o GPS do celular na hora (câmera); senão, na gravação, o ponto da captura */
  const addFotos = async e => {
    const daCamera = e.target.id === 'fCam', arqs = [...e.target.files]; e.target.value = '';
    const posAgora = daCamera ? gpsAgora() : Promise.resolve(null);
    for (const arq of arqs) {
      try {
        const orig = await Exif.ler(arq), blob = await comprimirFoto(arq);
        let geo = null, quando = new Date();
        if (orig.data) { const m = orig.data.match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/); if (m) quando = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]); }
        if (isFinite(orig.lat)) geo = { lat: orig.lat, lon: orig.lon, prec: null, origem: 'foto' };
        else { const p = await posAgora; if (p) geo = { ...p, origem: 'gps' }; }
        fotosNovas.push({ uid: `${S.disp.devId}-F${Date.now().toString(36)}${uidAleatorio(3)}`, blob, ts: quando.toISOString(), geo });
      } catch { toast('Não foi possível ler uma das fotos.'); }
    }
    desenharFotos();
  };
  $('#fCam').onchange = addFotos; $('#fGal').onchange = addFotos; desenharFotos();

  function lerForm() {
    const x = clone(r);
    x.captura = wCap.valor(); x.soltura.ponto = wSol.valor();
    $$('[data-k]').forEach(i => {
      let v = i.type === 'checkbox' ? i.checked : i.value;
      if (i.type === 'number') v = v === '' ? '' : Number(v);
      gravarCaminho(x, i.dataset.k, v);
    });
    if (x.marcacao.tipo === 'Sem marcação') x.marcacao.numero = '';
    x.biometria.valores = {};
    if (x.biometria.realizada === 'Sim') { for (const i of $$('[data-bio]')) if (i.value !== '') x.biometria.valores[i.dataset.bio] = i.dataset.sn ? i.value : Number(i.value); x.biometria.justificativa = ''; x.biometria.obs = ''; }
    if (!x.colecao.destinado) x.colecao = { destinado: false, tombo: '', instituicao: '', dataEntrega: '' };
    return x;
  }
  const inicial = JSON.stringify(lerForm());
  mostrarProximas();
  saidaPendente = async () => (JSON.stringify(lerForm()) === inicial && !fotosNovas.length) ? true : confirmar('Há dados não salvos neste formulário. Sair mesmo assim?', 'Sair sem salvar');
  saidaPendente.hash = location.hash;

  if (original) desenharHistorico(original.id);

  $('#btAnular') && ($('#btAnular').onclick = async () => {
    let motivo = '';
    const ok = await dialogo(`<h3>Anular ${esc(rotuloCompleto(original))}</h3><p>O registro não é apagado: fica marcado como anulado, com o motivo, e sai da planilha.</p>${L('Motivo', true)}<textarea id="mAn"></textarea>`,
      [{ t: 'Cancelar', v: false }, { t: 'Anular', v: true, perigo: true, antes: () => { motivo = $('#mAn').value.trim(); if (motivo.length < 5) { toast('Escreva o motivo.'); return false; } } }]);
    if (!ok) return;
    const snap = { ...clone(original), anulado: true, atualizadoEm: new Date().toISOString(), atualizadoPor: u.id };
    await registrarEvento({ tipo: 'anular', rid: original.id, snap, antes: original, mud: [{ campo: 'anulado', rotulo: 'Anulado', de: false, para: true }], motivo });
    saidaPendente = null; toast(`${rotulo(original)} anulado.`); Sync.tentarAutomatico(); rotear();
  });

  $('#btSalvar') && ($('#btSalvar').onclick = async () => {
    const x = lerForm();
    const { erros, avisos } = validar(x);
    if (erros.length) {
      $('#errosForm').innerHTML = `<div class="msg erro"><b>Não é possível salvar:</b><ul style="margin:6px 0 0;padding-left:18px">${erros.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
      $("#errosForm").scrollIntoView({ block: "center" }); return;
    }
    $('#errosForm').innerHTML = '';
    const mud = original ? diferencas(original, x) : [];
    if (original && !mud.length && !fotosNovas.length) return toast('Nada mudou.');
    const corr = mud.filter(m => m.preenchido);
    const anteriores = new Map((original?.avisos || []).map(a => [a.cod, a.justificativa]));
    let motivo = '';
    if (avisos.length || corr.length) {
      const html = `${avisos.length ? `<h3>Confira antes de salvar</h3><p class="suave">Estes pontos são improváveis. Se estiverem certos, justifique; se não, volte e corrija.</p>` +
        avisos.map((a, i) => `<div class="msg aviso">${esc(a.texto)}</div><textarea data-j="${i}" placeholder="Justificativa">${esc(anteriores.get(a.cod) || '')}</textarea>`).join('') : ''}
        ${corr.length ? `<h3>Correção de dados já lançados</h3><table>${corr.map(m => `<tr><td>${esc(m.rotulo)}</td><td>${esc(valorLegivel(m.campo, m.de))} → <b>${esc(valorLegivel(m.campo, m.para))}</b></td></tr>`).join('')}</table>${L('Motivo da correção', true)}<textarea id="mCor"></textarea>` : ''}`;
      const ok = await dialogo(html, [{ t: 'Voltar e corrigir', v: false }, {
        t: 'Salvar', v: true, pri: true, antes: () => {
          for (const t of $$('[data-j]', $('#dlg'))) if (t.value.trim().length < 5) { toast('Escreva a justificativa de cada aviso.'); t.focus(); return false; }
          if (corr.length && $('#mCor').value.trim().length < 5) { toast('Escreva o motivo da correção.'); $('#mCor').focus(); return false; }
        }
      }]);
      if (!ok) return;
      $$('[data-j]', $('#dlg')).forEach(t => avisos[Number(t.dataset.j)].justificativa = t.value.trim());
      motivo = corr.length ? $('#mCor').value.trim() : '';
    }
    try {
      const agora = new Date().toISOString();
      if (!original) { S.disp.ultimo = { campanha: x.campanha, frenteId: x.frenteId, metodo: x.metodo, fitofisionomia: x.fitofisionomia }; x.id = await reservarCodigo(x.dataCaptura); x.dev = S.disp.devId; x.criadoEm = agora; x.criadoPor = u.id; x.criadoPorNome = u.nome; }
      x.atualizadoEm = agora; x.atualizadoPor = u.id;
      for (const f of fotosNovas) {
        const geo = f.geo || (x.captura ? { lat: x.captura.lat, lon: x.captura.lon, prec: x.captura.prec, origem: 'ponto da captura' } : null);
        const desc = `${x.id} - ${espR(x).cientifico || ''}${geo && geo.origem === 'ponto da captura' ? ' (posicao = ponto da captura)' : ''}`;
        let blob = f.blob; try { blob = await Exif.gravar(f.blob, { ...(geo || {}), quando: new Date(f.ts), descricao: desc }); } catch { }
        await DB.put('fotos', { uid: f.uid, rid: x.id, blob, ts: f.ts, geo, enviado: false }); x.fotos.push(f.uid);
      }
      x.avisos = avisos.map(a => ({ ...a, por: u.id, em: agora }));
      x._ref = refsDe(x);
      const mud2 = original ? diferencas(original, x).map(({ campo, rotulo, de, para }) => ({ campo, rotulo, de, para })) : [];
      await registrarEvento({ tipo: original ? 'alterar' : 'criar', rid: x.id, snap: x, antes: original, mud: mud2, motivo, avisos: x.avisos });
      wCap.parar(); wSol.parar(); saidaPendente = null;
      Sync.tentarAutomatico();
      if (!original) await dialogo(`<p style="text-align:center">Registro salvo neste celular.</p><p style="text-align:center;font-size:34px;font-weight:700;margin:8px 0;color:var(--verde);letter-spacing:1px">${esc(x.id)}</p><p style="text-align:center" class="suave">Escreva este número na etiqueta do saco ou da caixa.</p>`);
      else toast(`${rotulo(x)} atualizado.`);
      location.hash = '#animal/' + encodeURIComponent(x.id);
      if (original) rotear();
    } catch (e) { dialogo(`<div class="msg erro">${esc(e.message)}</div>`); }
  });
}

async function desenharHistorico(rid) {
  const evs = (await DB.byIndex('eventos', 'rid', rid)).sort((a, b) => a.ts.localeCompare(b.ts));
  const nomes = { criar: 'Cadastro', alterar: 'Alteração', anular: 'Anulação', soltura: 'Soltura' };
  if (!$('#hist')) return;
  $('#hist').innerHTML = evs.map(e => `<div class="hist"><b>${nomes[e.tipo] || e.tipo}</b> · ${fmtDataHora(e.ts)} · ${esc(e.porNome || e.por)} <span class="suave">(${esc(e.devNome || e.dev)}${e.enviado ? '' : ', não enviado'})</span>
    ${e.mud?.length ? `<br>${e.mud.map(m => `${esc(m.rotulo)}: ${esc(valorLegivel(m.campo, m.de))} → ${esc(valorLegivel(m.campo, m.para))}`).join('<br>')}` : ''}
    ${e.motivo ? `<br><b>Motivo:</b> ${esc(e.motivo)}` : ''}</div>`).join('');
}

/* =========================================================
   Ficha clínica veterinária
   (modelo "Ficha de Atendimento Médico-Veterinário – Mina Saivá")
   A ficha fica dentro do registro do animal: herda os dados, vai no mesmo
   histórico e no mesmo envio, e a condição final atualiza o destino.
   ========================================================= */
const CONDICOES_FINAIS = ['Em tratamento', 'Recuperado', 'Saudável', 'Óbito (descarte)', 'Óbito (colecionamento)'];
const PROGNOSTICOS = ['Favorável', 'Reservado', 'Desfavorável'];
const ROTULOS_FICHA = {
  'ficha.dataAtendimento': 'Ficha – data do atendimento', 'ficha.condicaoInicial': 'Ficha – condição inicial', 'ficha.anamnese': 'Ficha – anamnese e condição clínica',
  'ficha.diagnostico': 'Ficha – diagnóstico', 'ficha.prognostico': 'Ficha – prognóstico', 'ficha.tratamento': 'Ficha – tratamento', 'ficha.semTratamento': 'Ficha – sem tratamento',
  'ficha.prescricoes': 'Ficha – prescrições', 'ficha.evolucoes': 'Ficha – evolução', 'ficha.observacoes': 'Ficha – observações', 'ficha.condicaoFinal': 'Ficha – condição final',
  'ficha.dataDesfecho': 'Ficha – data do desfecho', 'ficha.causaObito': 'Ficha – causa do óbito', 'ficha.obitoManejo': 'Ficha – óbito ligado ao manejo',
  'ficha.eutanasia.realizada': 'Ficha – eutanásia', 'ficha.eutanasia.protocolo': 'Ficha – protocolo de eutanásia', 'ficha.eutanasia.planoAnestesico': 'Ficha – plano anestésico confirmado',
  'ficha.eutanasia.confirmacaoObito': 'Ficha – confirmação do óbito', 'ficha.eutanasia.motivo': 'Ficha – motivo da eutanásia', 'ficha.fechada': 'Ficha – assinada', 'ficha.numFicha': 'Nº da ficha (FC)', 'ficha.vetId': 'Ficha – veterinário'
};
const ehVet = () => usuario()?.perfil === 'vet';
const fichaObito = f => /^Óbito/.test(f?.condicaoFinal || '');
const rotuloFicha = r => r.ficha?.numFicha ? `FC${String(r.ficha.numFicha).padStart(2, '0')}` : 'Ficha sem nº';
const massaG = r => { const v = Number(r.biometria?.valores?.['Massa (g)']); return v > 0 ? v : null; };
const ehKCl = t => /cloreto de pot|\bkcl\b/i.test(t || '');
function farmacosLista() { return (S.cad.listas.farmacos || []).map(t => { const [n, c] = t.split('|'); return { nome: (n || '').trim(), conc: Number(String(c || '').replace(',', '.')) || '' }; }).filter(f => f.nome); }
function volumeML(p, massa) { const peso = Number(p.pesoG) || massa; return (p.dose > 0 && p.conc > 0 && peso > 0) ? p.dose * (peso / 1000) / p.conc : null; }
const fmtVol = v => v == null ? '—' : (v < 0.01 ? v.toFixed(4) : v.toFixed(3)).replace('.', ',') + ' mL';
function resumoPrescricao(p, massa) { const v = volumeML(p, massa); return `${p.farmaco} ${p.conc} mg/mL – ${p.dose} mg/kg ${p.via}${p.freq ? ' ' + p.freq : ''} (${Number(p.pesoG) || massa || '?'} g → ${fmtVol(v)})`; }

function novaFicha(vetId) {
  return {
    vetId, abertaEm: new Date().toISOString(), dataAtendimento: hojeISO(), condicaoInicial: '', anamnese: '', diagnostico: '', prognostico: '',
    semTratamento: false, tratamento: '', prescricoes: [], evolucoes: [], observacoes: '',
    eutanasia: { realizada: 'Não', protocolo: [], planoAnestesico: false, confirmacaoObito: '', motivo: '' },
    condicaoFinal: 'Em tratamento', dataDesfecho: '', causaObito: '', obitoManejo: '', fechada: false, fechadaEm: '', fechadaPor: '', numFicha: null, avisos: []
  };
}

function validarFicha(r, fechar) {
  const E = [], A = [], f = r.ficha, hoje = hojeISO(), ok = v => v !== undefined && v !== null && String(v).trim() !== '';
  if (!ok(f.dataAtendimento)) E.push('Informe a data do atendimento.');
  else { if (r.dataCaptura && f.dataAtendimento < r.dataCaptura) E.push('O atendimento não pode ser anterior à captura.'); if (f.dataAtendimento > hoje) E.push('A data do atendimento não pode ser no futuro.'); }
  const vet = pessoa(f.vetId);
  if (!vet || vet.perfil !== 'vet') E.push('A ficha precisa de um veterinário responsável do cadastro.');
  const massa = massaG(r);
  const checaLinhas = (l, nome) => l.forEach((p, i) => {
    const q = `${nome} ${i + 1}`;
    if (!ok(p.farmaco)) E.push(`${q}: informe o fármaco.`);
    if (!(Number(p.conc) > 0)) E.push(`${q}: informe a concentração em mg/mL.`);
    if (!(Number(p.dose) > 0)) E.push(`${q}: informe a dose em mg/kg.`);
    if (!ok(p.via)) E.push(`${q}: informe a via.`);
    if (!(Number(p.pesoG) > 0) && !massa) E.push(`${q}: sem massa na biometria do animal; informe o peso (estimado) em gramas.`);
  });
  checaLinhas(f.prescricoes || [], 'Prescrição');
  const eu = f.eutanasia || {};
  if (eu.realizada === 'Sim') {
    if (!fichaObito(f)) E.push('Com eutanásia, a condição final precisa ser Óbito (descarte ou colecionamento).');
    if (!(eu.protocolo || []).length) E.push('Eutanásia: registre o protocolo (fármacos, doses e via).');
    checaLinhas(eu.protocolo || [], 'Protocolo de eutanásia');
    if ((eu.protocolo || []).some(p => ehKCl(p.farmaco)) && !eu.planoAnestesico) E.push('Eutanásia com cloreto de potássio exige confirmar o animal em plano anestésico geral (Res. CFMV nº 1.000/2012).');
    if (!ok(eu.motivo)) E.push('Eutanásia: informe o motivo.');
    if (!ok(eu.confirmacaoObito)) E.push('Eutanásia: informe como o óbito foi confirmado.');
    if (r.condicao === 'Saudável' || /saud[aá]vel|sem altera/i.test(f.condicaoInicial + ' ' + f.diagnostico))
      A.push({ cod: 'eutanasia_saudavel', texto: 'Eutanásia de animal registrado como saudável. A Autorização Ambiental só prevê colecionar espécimes que vierem a óbito: a ficha ficará marcada para revisão da coordenação.' });
  }
  if (fichaObito(f)) {
    if (!ok(f.dataDesfecho)) E.push('Informe a data do óbito.');
    else { if (f.dataDesfecho < (f.dataAtendimento || '')) E.push('O óbito não pode ser anterior ao atendimento.'); if (f.dataDesfecho > hoje) E.push('A data do óbito não pode ser no futuro.'); }
    if (!ok(f.causaObito)) E.push('Informe a causa (provável) do óbito.');
    if (!ok(f.obitoManejo)) E.push('Informe se o óbito tem relação com a contenção ou o manejo.');
  } else if (['Recuperado', 'Saudável'].includes(f.condicaoFinal) && ['obito', 'eutanasia'].includes(r.destino.tipo))
    E.push(`A ficha diz "${f.condicaoFinal}", mas o animal está com destino ${DESTINOS[r.destino.tipo]}. Corrija um dos dois.`);
  if (fechar) {
    if (!ok(f.condicaoInicial)) E.push('Para assinar: descreva a condição inicial.');
    if (!ok(f.anamnese)) E.push('Para assinar: preencha a anamnese e condição clínica.');
    if (!ok(f.diagnostico)) E.push('Para assinar: preencha o diagnóstico.');
    if (!ok(f.prognostico)) E.push('Para assinar: escolha o prognóstico.');
    if (!f.semTratamento && !ok(f.tratamento) && !(f.prescricoes || []).length) E.push('Para assinar: descreva o tratamento ou marque "Não foram necessários tratamentos".');
    if (f.condicaoFinal === 'Em tratamento') E.push('Para assinar: informe a condição final (a ficha é assinada no desfecho).');
    const u = usuario();
    if (u?.perfil !== 'vet') E.push('Só um veterinário pode assinar a ficha.');
    else { const st = situacaoPessoa(u, f.dataAtendimento || hoje); if (!st.ok) E.push(`Assinatura bloqueada: ${st.prob.join('; ')}.`); if (!u.registro) E.push('Seu CRMV não está no cadastro da equipe.'); }
    if (f.dataAtendimento && diasEntre(f.dataAtendimento, hoje) > 2) A.push({ cod: 'ficha_tardia', texto: `Ficha assinada ${diasEntre(f.dataAtendimento, hoje)} dias depois do atendimento (${fmtData(f.dataAtendimento)}).` });
  }
  // textos repetidos de outras fichas (revisão: FC33 e FC34 copiavam a FC02)
  const norm = t => (t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  for (const campo of ['anamnese', 'tratamento', 'diagnostico']) {
    const t = norm(f[campo]); if (t.length < 60) continue;
    const igual = S.animais.find(a => a.id !== r.id && a.ficha && norm(a.ficha[campo]) === t);
    if (igual) A.push({ cod: 'texto_repetido_' + campo, texto: `O texto de ${campo === 'tratamento' ? 'tratamento' : campo === 'anamnese' ? 'anamnese' : 'diagnóstico'} é idêntico ao da ficha de ${rotulo(igual)}. A avaliação deve ser individual.` });
  }
  return { erros: E, avisos: A };
}

/* A condição final da ficha manda no destino do animal: não há como divergir */
function aplicarFichaAoAnimal(x) {
  const f = x.ficha;
  if (fichaObito(f) && f.dataDesfecho) {
    const eut = f.eutanasia?.realizada === 'Sim';
    x.destino = { ...x.destino, tipo: eut ? 'eutanasia' : 'obito', data: f.dataDesfecho };
    x.obito = { causa: f.causaObito };
    if (eut) x.eutanasia = { metodo: (f.eutanasia.protocolo || []).map(p => `${p.farmaco} ${p.dose} mg/kg ${p.via}`).join(' + '), motivo: f.eutanasia.motivo, responsavelId: f.vetId };
    if (f.condicaoFinal === 'Óbito (colecionamento)') x.colecao = { ...x.colecao, destinado: true, instituicao: x.colecao.instituicao || (S.cad.listas.instituicoes || [])[0] || '' };
    else x.colecao = { destinado: false, tombo: '', instituicao: '', dataEntrega: '' };
  } else if (x.destino.tipo === 'aberto') {
    x.destino = { ...x.destino, tipo: 'atendimento' }; x.atendimento = { dataEntrada: x.atendimento?.dataEntrada || f.dataAtendimento };
  }
  return x;
}

/* Componente de linhas de prescrição (também usado no protocolo de eutanásia) */
function linhasPrescricao(cont, lista, massa, ro, aoMudar) {
  const fs = farmacosLista(), vias = S.cad.listas.vias || [];
  const desenhar = () => {
    cont.innerHTML = lista.map((p, i) => `<div class="cartao" style="padding:10px;margin:8px 0;background:#faf9f5">
      <div class="linha"><div style="flex:2">${L('Fármaco', true)}<input data-i="${i}" data-c="farmaco" list="dlFarm" value="${esc(p.farmaco || '')}" ${ro}></div><div>${L('Conc. (mg/mL)', true)}<input data-i="${i}" data-c="conc" type="number" step="any" inputmode="decimal" value="${esc(p.conc ?? '')}" ${ro}></div></div>
      <div class="linha"><div>${L('Dose (mg/kg)', true)}<input data-i="${i}" data-c="dose" type="number" step="any" inputmode="decimal" value="${esc(p.dose ?? '')}" ${ro}></div><div>${L('Via', true)}<select data-i="${i}" data-c="via" ${ro}>${opcoes(vias, p.via)}</select></div></div>
      <div class="linha"><div>${L('Frequência / duração')}<input data-i="${i}" data-c="freq" value="${esc(p.freq || '')}" placeholder="ex.: SID 5 dias" ${ro}></div><div>${L(massa ? `Peso (g) – biometria: ${String(massa).replace('.', ',')}` : 'Peso estimado (g)', !massa)}<input data-i="${i}" data-c="pesoG" type="number" step="any" inputmode="decimal" value="${esc(p.pesoG ?? '')}" placeholder="${massa ? 'usa a biometria' : ''}" ${ro}></div></div>
      <p style="margin:8px 0 0"><b>Volume: <span data-vol="${i}">${fmtVol(volumeML(p, massa))}</span></b> ${ro ? '' : `<button type="button" class="etq" data-rm="${i}" style="border:0;float:right">remover</button>`}</p></div>`).join('') +
      (ro ? '' : `<button type="button" class="btn bloco" data-add>＋ Adicionar fármaco</button>`) + `<datalist id="dlFarm">${fs.map(f => `<option value="${esc(f.nome)}">`).join('')}</datalist>`;
    $$('[data-i]', cont).forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const p = lista[el.dataset.i], c = el.dataset.c;
      p[c] = ['conc', 'dose', 'pesoG'].includes(c) ? (el.value === '' ? '' : Number(el.value)) : el.value;
      if (c === 'farmaco') { const f = fs.find(x => x.nome === el.value); if (f && f.conc) { p.conc = f.conc; $(`[data-i="${el.dataset.i}"][data-c="conc"]`, cont).value = f.conc; } }
      $(`[data-vol="${el.dataset.i}"]`, cont).textContent = fmtVol(volumeML(p, massa)); aoMudar?.();
    }));
    $$('[data-rm]', cont).forEach(b => b.onclick = () => { lista.splice(Number(b.dataset.rm), 1); desenhar(); aoMudar?.(); });
    $('[data-add]', cont) && ($('[data-add]', cont).onclick = () => { lista.push({ farmaco: '', conc: '', dose: '', via: '', freq: '', pesoG: '' }); desenhar(); aoMudar?.(); });
  };
  desenhar();
}

async function telaFicha(id) {
  const u = usuario(), el = $('#tela');
  if (!u) { location.hash = '#inicio'; return; }
  const original = S.animais.find(a => a.id === id);
  if (!original) { el.innerHTML = `<div class="msg erro">Animal ${esc(id)} não encontrado neste aparelho. Consolide os pacotes ou importe o arquivo do dia de quem fez a captura.</div>`; return; }
  const r = clone(original), e = espR(r), massa = massaG(r);
  $('#titulo').textContent = r.ficha ? rotuloFicha(r) : 'Ficha clínica';
  if (!r.ficha) {
    if (!ehVet()) { el.innerHTML = `<div class="msg info">${esc(rotuloCompleto(r))} ainda não tem ficha clínica. Só um veterinário abre a ficha.</div>`; return; }
    const st = situacaoPessoa(u); if (!st.ok) { el.innerHTML = `<div class="msg erro">Ficha bloqueada para ${esc(u.nome)}: ${esc(st.prob.join('; '))}.</div>`; return; }
    r.ficha = novaFicha(u.id);
  }
  const f = r.ficha; f.eutanasia ??= { realizada: 'Não', protocolo: [], planoAnestesico: false, confirmacaoObito: '', motivo: '' };
  const ro = ehVet() ? '' : 'disabled';
  const vet = pessoa(f.vetId) || {};
  const coord = p => p && isFinite(p.lat) ? (u => `${u.zona}${u.letra} ${u.E} ${u.N}`)(Geo.paraUTM(p.lat, p.lon)) : '—';
  const bioTxt = r.biometria?.realizada === 'Sim' ? Object.entries(r.biometria.valores || {}).map(([k, v]) => `${k}: ${String(v).replace('.', ',')}`).join(' · ') : r.biometria?.realizada === 'Não' ? `não realizada – ${r.biometria.justificativa}` : 'não informada';
  const campoF = (k, rot, tipo = 'text', ob = false, extra = '') => `${L(rot, ob)}<input data-f="${k}" type="${tipo}" value="${esc(lerCaminho(f, k) ?? '')}" ${extra} ${ro}>`;
  const texto = (k, rot, ob = false) => `${L(rot, ob)}<textarea data-f="${k}" ${ro}>${esc(lerCaminho(f, k) || '')}</textarea>`;
  const selF = (k, rot, ops, ob = false) => `${L(rot, ob)}<select data-f="${k}" ${ro}>${opcoes(ops, lerCaminho(f, k))}</select>`;
  el.innerHTML = `${f.fechada ? `<div class="msg ok">Assinada eletronicamente por <b>${esc(pessoa(f.fechadaPor)?.nome || '')}</b> – ${esc(pessoa(f.fechadaPor)?.conselho || 'CRMV')} ${esc(pessoa(f.fechadaPor)?.registro || '')}, em ${fmtDataHora(f.fechadaEm)}. Alterações agora exigem motivo e ficam no histórico.</div>` : ''}
  ${(f.avisos || []).some(a => a.cod === 'eutanasia_saudavel') ? '<div class="msg erro">Ficha marcada para revisão da coordenação: eutanásia de animal registrado como saudável.</div>' : ''}
  <div id="errosFicha"></div>
  <div class="cartao"><h2>Identificação <span class="suave">(vem do registro do animal)</span></h2>
    <table><tr><td>Nº da ficha</td><td><b>${esc(rotuloFicha(r))}</b> <span class="suave">(o número FC é dado na consolidação)</span></td></tr>
    <tr><td>ID de campo</td><td>${esc(rotuloCompleto(r))}</td></tr><tr><td>Espécie</td><td><i>${esc(e.cientifico || '')}</i> – ${esc(e.popular || '')}</td></tr>
    <tr><td>Captura</td><td>${fmtData(r.dataCaptura)} · ${coord(r.captura)}</td></tr><tr><td>Soltura</td><td>${r.destino.tipo === 'soltura' ? `${fmtData(r.destino.data)} · ${coord(r.soltura?.ponto)}` : '—'}</td></tr>
    <tr><td>Resgate</td><td>${esc(nomeP(r.coletorId, r._ref?.coletor))}</td></tr><tr><td>Idade · Sexo</td><td>${esc(r.faixaEtaria)} · ${esc(r.sexo)}</td></tr>
    <tr><td>Biometria</td><td>${esc(bioTxt)}</td></tr><tr><td>Veterinário</td><td>${esc(vet.nome || '')} ${vet.registro ? `– ${esc(vet.conselho)} ${esc(vet.registro)}` : ''}</td></tr></table>
    <p class="suave">Para corrigir espécie, datas, coordenadas ou biometria, edite o registro do animal: a ficha acompanha.</p></div>
  <div class="cartao"><h2>Atendimento</h2>
    ${campoF('dataAtendimento', 'Data do atendimento', 'date', true, `max="${hojeISO()}"`)}
    ${texto('condicaoInicial', 'Condição inicial (ferido, estressado, em óbito…)', true)}
    ${texto('anamnese', 'Anamnese e condição clínica', true)}
    ${texto('diagnostico', 'Diagnóstico', true)}
    ${selF('prognostico', 'Prognóstico', PROGNOSTICOS, true)}</div>
  <div class="cartao"><h2>Tratamento e procedimentos</h2>
    <label class="chk"><input type="checkbox" data-f="semTratamento" ${f.semTratamento ? 'checked' : ''} ${ro}> Não foram necessários tratamentos ou procedimentos</label>
    ${texto('tratamento', 'Procedimentos realizados')}
    <h3>Prescrições <span class="suave">(dose em mg/kg; o app calcula o volume)</span></h3><div id="presc"></div></div>
  <div class="cartao"><h2>Evolução</h2><div id="evol"></div>
    ${ro ? '' : `<div class="linha"><div>${L('Data')}<input id="evD" type="date" value="${hojeISO()}" max="${hojeISO()}"></div></div>${L('Registro do dia')}<textarea id="evT"></textarea><button type="button" class="btn bloco" id="evAdd">＋ Adicionar à evolução</button>`}</div>
  <div class="cartao"><h2>Desfecho</h2>
    ${selF('condicaoFinal', 'Condição final', CONDICOES_FINAIS, true)}
    <div id="blObito">${campoF('dataDesfecho', 'Data do óbito', 'date', true, `max="${hojeISO()}"`)}${texto('causaObito', 'Causa (provável) do óbito', true)}${selF('obitoManejo', 'O óbito tem relação com a contenção ou o manejo?', ['Não', 'Sim', 'Não é possível afirmar'], true)}
      ${selF('eutanasia.realizada', 'Houve eutanásia?', ['Não', 'Sim'], true)}
      <div id="blEut"><h3>Procedimento de eutanásia</h3><div id="proto"></div>
        <label class="chk"><input type="checkbox" data-f="eutanasia.planoAnestesico" ${f.eutanasia.planoAnestesico ? 'checked' : ''} ${ro}> Animal confirmado em plano anestésico geral antes do agente final</label>
        ${texto('eutanasia.confirmacaoObito', 'Como o óbito foi confirmado (ex.: ausência de batimentos, reflexos…)', true)}
        ${texto('eutanasia.motivo', 'Motivo da eutanásia', true)}</div></div>
    ${texto('observacoes', 'Observações')}</div>
  ${ro ? '' : `<button class="btn bloco" id="fSalvar">💾 Salvar (rascunho)</button><button class="btn pri bloco" id="fAssinar">✍ ${f.fechada ? 'Salvar alterações da ficha assinada' : 'Assinar e fechar a ficha'}</button>`}
  <button class="btn bloco" id="fPdf">🖨 Imprimir / salvar em PDF</button>
  <a class="btn bloco" href="#animal/${encodeURIComponent(r.id)}">← Voltar ao registro do animal</a>`;

  const presc = clone(f.prescricoes || []), proto = clone(f.eutanasia.protocolo || []), evol = clone(f.evolucoes || []);
  linhasPrescricao($('#presc'), presc, massa, ro); linhasPrescricao($('#proto'), proto, massa, ro);
  const desenharEvol = () => { $('#evol').innerHTML = evol.length ? evol.map(v => `<div class="hist"><b>${fmtData(v.data)}</b> · ${esc(pessoa(v.por)?.nome || '')}<br>${esc(v.texto)}</div>`).join('') : '<p class="suave">Sem registros de evolução.</p>'; };
  desenharEvol();
  $('#evAdd') && ($('#evAdd').onclick = () => { const t = $('#evT').value.trim(), d = $('#evD').value; if (!t || !d) return toast('Escreva o registro e a data.'); if (d < (r.dataCaptura || '')) return toast('Data anterior à captura.'); evol.push({ data: d, texto: t, por: u.id, em: new Date().toISOString() }); evol.sort((a, b) => a.data.localeCompare(b.data)); $('#evT').value = ''; desenharEvol(); });
  const vis = () => {
    const ob = /^Óbito/.test($('[data-f="condicaoFinal"]').value); $('#blObito').classList.toggle('oculto', !ob);
    $('#blEut').classList.toggle('oculto', !(ob && $('[data-f="eutanasia.realizada"]').value === 'Sim'));
  };
  $('[data-f="condicaoFinal"]').addEventListener('change', vis); $('[data-f="eutanasia.realizada"]').addEventListener('change', vis); vis();

  const lerFicha = () => {
    const x = clone(r), g = x.ficha;
    $$('[data-f]').forEach(i => gravarCaminho(g, i.dataset.f, i.type === 'checkbox' ? i.checked : i.value));
    g.prescricoes = clone(presc); g.eutanasia.protocolo = clone(proto); g.evolucoes = clone(evol);
    if (!/^Óbito/.test(g.condicaoFinal)) { g.dataDesfecho = ''; g.causaObito = ''; g.obitoManejo = ''; g.eutanasia = { realizada: 'Não', protocolo: [], planoAnestesico: false, confirmacaoObito: '', motivo: '' }; }
    else if (g.eutanasia.realizada !== 'Sim') g.eutanasia = { realizada: 'Não', protocolo: [], planoAnestesico: false, confirmacaoObito: '', motivo: '' };
    return x;
  };
  const inicial = JSON.stringify(lerFicha().ficha);
  saidaPendente = async () => JSON.stringify(lerFicha().ficha) === inicial ? true : confirmar('Há alterações não salvas na ficha. Sair mesmo assim?', 'Sair sem salvar');
  saidaPendente.hash = location.hash;

  async function salvar(fechar) {
    const x = lerFicha(), g = x.ficha;
    if (fechar && !g.fechada) { g.fechada = true; g.fechadaEm = new Date().toISOString(); g.fechadaPor = u.id; g.vetId = u.id; }
    aplicarFichaAoAnimal(x);
    const vf = validarFicha(x, fechar || g.fechada), va = validar(x);
    const erros = [...vf.erros, ...va.erros];
    if (erros.length) { $('#errosFicha').innerHTML = `<div class="msg erro"><b>Não é possível salvar:</b><ul style="margin:6px 0 0;padding-left:18px">${erros.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`; $('#errosFicha').scrollIntoView({ block: 'center' }); return; }
    $('#errosFicha').innerHTML = '';
    const mud = diferencas(original, x);
    if (original.ficha && !mud.length) return toast('Nada mudou.');
    const corr = original.ficha?.fechada ? mud.filter(m => m.preenchido) : [];
    const anteriores = new Map([...(original.ficha?.avisos || []), ...(original.avisos || [])].map(a => [a.cod, a.justificativa]));
    const avisosF = vf.avisos, avisosA = va.avisos.filter(a => !(original.avisos || []).some(b => b.cod === a.cod));
    const todos = [...avisosF, ...avisosA];
    let motivo = '';
    if (todos.length || corr.length) {
      const ok = await dialogo(`${todos.length ? '<h3>Confira antes de salvar</h3>' + todos.map((a, i) => `<div class="msg aviso">${esc(a.texto)}</div><textarea data-j="${i}" placeholder="Justificativa">${esc(anteriores.get(a.cod) || '')}</textarea>`).join('') : ''}
        ${corr.length ? `<h3>Correção de ficha assinada</h3><table>${corr.map(m => `<tr><td>${esc(m.rotulo)}</td><td>${esc(valorLegivel(m.campo, m.de))} → <b>${esc(valorLegivel(m.campo, m.para))}</b></td></tr>`).join('')}</table>${L('Motivo da correção', true)}<textarea id="mCor"></textarea>` : ''}`,
        [{ t: 'Voltar', v: false }, { t: 'Salvar', v: true, pri: true, antes: () => { for (const t of $$('[data-j]', $('#dlg'))) if (t.value.trim().length < 5) { toast('Justifique cada aviso.'); return false; } if (corr.length && $('#mCor').value.trim().length < 5) { toast('Escreva o motivo da correção.'); return false; } } }]);
      if (!ok) { if (fechar && !original.ficha?.fechada) { g.fechada = false; } return; }
      $$('[data-j]', $('#dlg')).forEach(t => todos[Number(t.dataset.j)].justificativa = t.value.trim());
      motivo = corr.length ? $('#mCor').value.trim() : '';
    }
    const agora = new Date().toISOString();
    g.avisos = [...(original.ficha?.avisos || []).filter(a => !avisosF.some(b => b.cod === a.cod)), ...avisosF.map(a => ({ ...a, por: u.id, em: agora }))];
    x.avisos = [...(original.avisos || []), ...avisosA.map(a => ({ ...a, por: u.id, em: agora }))];
    x.atualizadoEm = agora; x.atualizadoPor = u.id; x._ref = refsDe(x);
    const mud2 = diferencas(original, x).map(({ campo, rotulo, de, para }) => ({ campo, rotulo, de, para }));
    await registrarEvento({ tipo: 'alterar', rid: x.id, snap: x, antes: original, mud: mud2, motivo: motivo || (fechar && !original.ficha?.fechada ? 'Ficha assinada' : !original.ficha ? 'Ficha clínica aberta' : ''), avisos: g.avisos });
    saidaPendente = null; Sync.tentarAutomatico();
    toast(fechar && !original.ficha?.fechada ? 'Ficha assinada.' : 'Ficha salva.');
    rotear();
  }
  $('#fSalvar') && ($('#fSalvar').onclick = () => salvar(false));
  $('#fAssinar') && ($('#fAssinar').onclick = () => salvar(true));
  $('#fPdf').onclick = () => imprimirFicha(lerFicha());
}

/* Impressão no modelo da ficha (Imprimir › Salvar como PDF) */
function imprimirFicha(r) {
  const f = r.ficha, e = espR(r), massa = massaG(r), vet = pessoa(f.fechadaPor || f.vetId) || {};
  const coord = p => p && isFinite(p.lat) ? (u => `${u.zona}${u.letra} ${u.E} ${u.N}`)(Geo.paraUTM(p.lat, p.lon)) : '';
  const x = (cond) => cond ? 'X' : '&nbsp;';
  const idade = r.faixaEtaria || '', sexo = r.sexo || '';
  const bio = r.biometria?.realizada === 'Sim' ? Object.entries(r.biometria.valores || {}).map(([k, v]) => `${k}: ${String(v).replace('.', ',')}`).join('; ') : r.biometria?.realizada === 'Não' ? `Biometria não realizada: ${r.biometria.justificativa}${r.biometria.obs ? ' – ' + r.biometria.obs : ''}` : '';
  const trat = [f.semTratamento ? 'Não foram necessários tratamentos ou procedimentos específicos.' : '', f.tratamento, ...(f.prescricoes || []).map(p => resumoPrescricao(p, massa))].filter(Boolean).join('<br>');
  const eut = f.eutanasia?.realizada === 'Sim' ? `${(f.eutanasia.protocolo || []).map(p => resumoPrescricao(p, massa)).join('<br>')}<br>Plano anestésico geral confirmado: ${f.eutanasia.planoAnestesico ? 'sim' : 'não'}<br>Confirmação do óbito: ${esc(f.eutanasia.confirmacaoObito)}<br>Motivo: ${esc(f.eutanasia.motivo)}` : 'Não se aplica.';
  const box = $('#impressao');
  box.innerHTML = `<div class="fc"><p class="c"><b>MINA SAIVÁ (RIO BRANCO DO SUL, PR)</b><br><b>FICHA DE ATENDIMENTO MÉDICO-VETERINÁRIO</b></p>
    <table><tr><td><b>N° da ficha:</b> ${esc(f.numFicha ? rotuloFicha(r) : '(a numerar)')}</td><td><b>ID de campo:</b> ${esc(r.numCampo ? 'ID ' + padID(r.numCampo) : '')} <small>(${esc(r.id)})</small></td></tr>
    <tr><td><b>Data captura:</b> ${fmtData(r.dataCaptura)}</td><td><b>Data soltura:</b> ${r.destino.tipo === 'soltura' ? fmtData(r.destino.data) : ''}</td></tr>
    <tr><td><b>Responsável pelo resgate:</b> ${esc(nomeP(r.coletorId, r._ref?.coletor))}</td><td><b>Responsável veterinário:</b> ${esc(vet.nome || '')}</td></tr>
    <tr><td><b>Espécie:</b> <i>${esc(e.cientifico || '')}</i></td><td><b>Data do atendimento:</b> ${fmtData(f.dataAtendimento)}</td></tr>
    <tr><td colspan="2"><b>Idade:</b> (${x(idade === 'Filhote')}) Filhote (${x(idade === 'Jovem')}) Juvenil (${x(idade === 'Adulto')}) Adulto (${x(!['Filhote', 'Jovem', 'Adulto'].includes(idade))}) Indeterm. &nbsp; <b>Sexo:</b> (${x(sexo === 'Macho')}) M (${x(sexo === 'Fêmea')}) F</td></tr>
    <tr><td><b>Coordenada captura:</b> ${coord(r.captura)}</td><td><b>Coordenada soltura:</b> ${r.destino.tipo === 'soltura' ? coord(r.soltura?.ponto) : ''}</td></tr></table>
    <p><b>Biometria:</b> ${esc(bio)}</p>
    <p><b>Condição inicial (ferido, estressado, em óbito, etc.):</b> ${esc(f.condicaoInicial)}</p>
    <p><b>Anamnese e condição clínica:</b> ${esc(f.anamnese)}</p>
    <p><b>Diagnóstico e prognóstico:</b> ${esc(f.diagnostico)} Prognóstico: ${esc(f.prognostico)}.</p>
    <p><b>Tratamento e procedimentos realizados:</b><br>${trat}</p>
    ${(f.evolucoes || []).length ? `<p><b>Evolução:</b><br>${f.evolucoes.map(v => `${fmtData(v.data)} – ${esc(v.texto)}`).join('<br>')}</p>` : ''}
    <p><b>Observações:</b> ${esc(f.observacoes)}${fichaObito(f) ? `<br>Óbito em ${fmtData(f.dataDesfecho)}. Causa: ${esc(f.causaObito)}. Relação com contenção/manejo: ${esc(f.obitoManejo)}.` : ''}</p>
    <p><b>Procedimento de eutanásia:</b> ${eut}</p>
    <p><b>Condição final:</b> (${x(f.condicaoFinal === 'Recuperado')}) Recuperado (${x(f.condicaoFinal === 'Saudável')}) Saudável (${x(f.condicaoFinal === 'Óbito (descarte)')}) Óbito (descarte) (${x(f.condicaoFinal === 'Óbito (colecionamento)')}) Óbito (colecionamento)</p>
    <p><b>ASSINATURA MÉDICO VETERINÁRIO:</b> ${f.fechada ? `Assinado eletronicamente no aplicativo por ${esc(vet.nome || '')} – ${esc(vet.conselho || 'CRMV')} ${esc(vet.registro || '')} em ${fmtDataHora(f.fechadaEm)}.` : '<i>ficha não assinada (rascunho)</i>'}</p>
    <p class="suave">Gerado pelo app Resgate de Fauna v${VERSAO_APP} em ${fmtDataHora(new Date().toISOString())}. Fotos: pasta do animal no OneDrive.</p></div>`;
  window.print();
}

/* Índice consolidado das fichas (como o Anexo da revisão do setor de veterinária) */
function linhasFichas() {
  const rows = [['Ficha', 'ID', 'Código', 'Data atendimento', 'Espécie', 'Veterinário', 'CRMV', 'Condição final', 'Data do óbito', 'Causa do óbito', 'Óbito ligado ao manejo', 'Eutanásia', 'Massa (g)', 'Assinada', 'Assinada em', 'Avisos justificados']];
  const fs = S.animais.filter(a => a.ficha && !a.anulado).sort((a, b) => (a.ficha.numFicha || 1e9) - (b.ficha.numFicha || 1e9) || (a.ficha.dataAtendimento || '').localeCompare(b.ficha.dataAtendimento || ''));
  for (const r of fs) {
    const f = r.ficha, v = pessoa(f.fechadaPor || f.vetId) || {};
    rows.push([f.numFicha ? rotuloFicha(r) : '', r.numCampo ? `ID ${padID(r.numCampo)}` : '', r.id, fmtData(f.dataAtendimento), espR(r).cientifico, v.nome, v.registro, f.condicaoFinal, fmtData(f.dataDesfecho), f.causaObito, f.obitoManejo, f.eutanasia?.realizada, massaG(r) ?? '',
      f.fechada ? 'Sim' : 'Não', fmtDataHora(f.fechadaEm), (f.avisos || []).map(a => `${a.texto} Justificativa: ${a.justificativa}`).join(' | ')]);
  }
  return rows;
}
async function atribuirNumFicha() {
  const P = S.cad.parametros, u = usuario();
  let n = Math.max(Number(P.proximoNumFicha) || 1, ...S.animais.map(a => (a.ficha?.numFicha || 0) + 1));
  const fila = S.animais.filter(a => a.ficha && !a.ficha.numFicha && !a.anulado && !a.conflito).sort((a, b) => (a.ficha.dataAtendimento + a.ficha.abertaEm).localeCompare(b.ficha.dataAtendimento + b.ficha.abertaEm));
  for (const a of fila) {
    const snap = clone(a); snap.ficha.numFicha = n; snap.atualizadoEm = new Date().toISOString(); snap.atualizadoPor = u.id;
    await registrarEvento({ tipo: 'alterar', rid: a.id, snap, antes: a, mud: [{ campo: 'ficha.numFicha', rotulo: 'Nº da ficha (FC)', de: '', para: `FC${String(n).padStart(2, '0')}` }], motivo: 'Numeração da ficha na consolidação' });
    n++;
  }
  P.proximoNumFicha = n; await salvarCad();
  return fila.length;
}

/* =========================================================
   Ajustes e cadastros
   ========================================================= */
let abaConfig = 'aparelho';
async function telaConfig(arg) {
  if (arg) abaConfig = arg;
  $('#titulo').textContent = 'Ajustes';
  const abas = [['aparelho', 'Aparelho'], ['equipe', 'Equipe'], ['especies', 'Espécies'], ['areas', 'Áreas'], ['listas', 'Listas e limites'], ['dados', 'Dados']];
  $('#tela').innerHTML = `<div class="abas">${abas.map(([v, t]) => `<button data-aba="${v}" class="${abaConfig === v ? 'at' : ''}">${t}</button>`).join('')}</div><div id="conteudo"></div>`;
  $$('[data-aba]').forEach(b => b.onclick = () => { abaConfig = b.dataset.aba; history.replaceState(null, '', '#config/' + abaConfig); telaConfig(); });
  const f = { aparelho: cfgAparelho, equipe: cfgEquipe, especies: cfgEspecies, areas: cfgAreas, listas: cfgListas, dados: cfgDados }[abaConfig] || cfgAparelho;
  await f($('#conteudo'));
}
const avisoSoCoord = () => ehCoordTec() ? '' : `<div class="msg info">Somente o coordenador técnico altera os cadastros. Os cadastros chegam a este celular pelo OneDrive (aba Envio) ou por arquivo.</div>`;

async function cfgAparelho(el) {
  const vez = S.vez;
  const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  if (vez !== S.vez || !el.isConnected) return;
  const cv = S.disp.convite;
  el.innerHTML = `<div class="cartao"><h2>Usuário e modo deste aparelho</h2>
    <p><b>${esc(usuario()?.nome || '')}</b> · ${MODO_TESTE ? '<span class="etq aberto">MODO DE TESTE</span>' : '<span class="etq fim">uso real</span>'}</p>
    ${cv ? `<p class="suave">Liberado por convite de ${esc(cv.por || '')} (${fmtDataHora(cv.em)}), aplicado em ${fmtDataHora(cv.aplicadoEm)}.</p>` : ''}
    ${ehCoordTec() ? `<p class="suave">Como coordenador técnico, você define pessoa e modo dos aparelhos da equipe em Ajustes › Equipe › Gerar convites.</p>
      ${L('Usar este aparelho como (só para conferir telas de outros perfis)')}<select id="cU">${opcoes(S.cad.equipe.filter(p => p.ativo).map(p => [p.id, `${p.nome} – ${PERFIS[p.perfil]}`]), S.disp.usuarioId)}</select>
      <button class="btn bloco" id="cUs">Trocar usuário</button>
      ${L(usuario()?.pinHash ? 'Alterar meu PIN de coordenador' : 'Definir meu PIN de coordenador (4 a 8 números)')}<input id="pinN" type="password" inputmode="numeric" autocomplete="off"><button class="btn bloco" id="pinS">Salvar PIN</button>`
    : `<p class="suave">Pessoa e modo são definidos pelo coordenador técnico. Para mudar, peça um novo convite.</p>
      <button class="btn bloco" id="cvP2">📋 Colar novo convite (texto)</button>
      <label class="btn bloco">📨 Abrir novo convite (arquivo)<input id="cvF2" type="file" accept=".json,application/json" class="oculto"></label>
      <details><summary class="suave">Coordenador técnico</summary>${L('PIN')}<input id="pinV" type="password" inputmode="numeric" autocomplete="off"><select id="selV">${opcoes(S.cad.equipe.filter(p => p.ativo && p.perfil === 'coordTec').map(p => [p.id, p.nome]), '')}</select><button class="btn bloco" id="pinE">Entrar como coordenador</button></details>`}</div>
  <div class="cartao"><h2>Identificação do aparelho</h2>
    ${L('Nome do aparelho')}<input id="cN" value="${esc(S.disp.nome)}" placeholder="ex.: Celular da equipe 1">
    <p class="suave">Código interno: <b>${esc(S.disp.devId)}</b> · ${S.disp.seq || 0} lançamento(s) feitos aqui</p>
    <button class="btn bloco" id="cNs">Salvar nome</button></div>
  <div class="cartao"><h2>Código dos animais</h2>
    <p>Próximo código neste celular: <b>${esc(proximoCodigo(hojeISO()) || 'defina a sigla do usuário')}</b></p>
    <p class="suave">Formato: SIGLA-DDMMAA-NN (sigla de quem lança, data da captura e sequência do dia). É gerado no celular, sem sinal, e não se repete entre pessoas. O Nº de campo contínuo da planilha do IAT (ID 212, ID 213…) é dado pelo coordenador técnico na consolidação.</p>
  </div>
  ${!ehCoordTec() ? '' : `<div class="cartao" style="${MODO_TESTE ? 'border-color:#b35c00' : ''}"><h2>Modo de teste deste aparelho</h2>
    ${MODO_TESTE ? `<p><b>Este aparelho está em MODO DE TESTE.</b> Os lançamentos ficam num banco separado e, no OneDrive, na pasta TESTE.</p>
      <button class="btn bloco" id="tSair">Sair do modo de teste (voltar aos dados reais)</button>
      <button class="btn perigo bloco" id="tApagar">Apagar todos os dados de teste</button>`
    : `<p class="suave">Para treinar a equipe ou experimentar o app sem misturar com os registros oficiais. O modo de teste começa com uma cópia dos cadastros (equipe, espécies, áreas) e usa um banco separado. Os dados reais continuam intactos.</p>
      <button class="btn bloco" id="tEntrar">Entrar no modo de teste</button>`}
    <p class="suave">Os aparelhos da equipe mudam de modo só por convite (Ajustes › Equipe › Gerar convites).</p></div>`}
  <div class="cartao"><h2>Segurança dos dados neste celular</h2>
    <p>Armazenamento permanente: <b>${Persist.estado === true ? 'garantido' : Persist.estado === false ? 'NÃO garantido' : 'não informado pelo navegador'}</b>${est ? ` · em uso: ${(est.usage / 1048576).toFixed(1)} MB` : ''}</p>
    <p class="suave">No iPhone, abra pelo Safari e use Compartilhar › Adicionar à Tela de Início. No Android, use o menu do Chrome › Instalar app. Sempre abra pelo ícone instalado: é lá que os dados ficam guardados.</p>
    <p class="suave">Versão do app: ${VERSAO_APP}</p></div>`;
  $('#cUs') && ($('#cUs').onclick = async () => {
    const v = $('#cU').value; if (!v) return;
    if (pessoa(v)?.perfil !== 'coordTec' && !temPinCoord()) return dialogo('<div class="msg aviso">Defina antes o seu PIN de coordenador (logo abaixo). Sem ele, você não consegue voltar ao perfil de coordenador neste aparelho.</div>');
    S.disp.usuarioId = v; S.disp.travado = pessoa(v)?.perfil !== 'coordTec'; await salvarDisp(); atualizarCabecalho(); toast('Usuário trocado.'); telaConfig();
  });
  $('#pinS') && ($('#pinS').onclick = async () => {
    const pin = $('#pinN').value.trim(); if (!/^\d{4,8}$/.test(pin)) return toast('O PIN deve ter de 4 a 8 números.');
    usuario().pinHash = await hashPin(pin); await salvarCad(); toast('PIN salvo. Ele vai junto nos convites e cadastros.'); telaConfig();
  });
  $('#cvP2') && ($('#cvP2').onclick = colarConvite);
  $('#cvF2') && ($('#cvF2').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) abrirConvite(f); });
  $('#pinE') && ($('#pinE').onclick = async () => {
    const p = pessoa($('#selV').value); if (!p) return toast('Escolha o coordenador.');
    if (!p.pinHash || !(await conferirPin(p, $('#pinV').value))) return toast('PIN incorreto.');
    S.disp.usuarioId = p.id; S.disp.travado = false; await salvarDisp(); toast('Entrou como coordenador.'); telaConfig();
  });
  $('#cNs').onclick = async () => { S.disp.nome = $('#cN').value.trim(); await salvarDisp(); atualizarCabecalho(); toast('Nome salvo.'); };
  const trocarModo = v => { try { v ? localStorage.setItem('resgate-modo-teste', '1') : localStorage.removeItem('resgate-modo-teste'); } catch { return toast('Este navegador não permite trocar o modo.'); } location.hash = '#inicio'; location.reload(); };
  $('#tEntrar') && ($('#tEntrar').onclick = async () => { if (await confirmar('Entrar no modo de teste? Os registros reais ficam guardados e voltam quando você sair do modo de teste.', 'Entrar')) trocarModo(true); });
  $('#tSair') && ($('#tSair').onclick = async () => { if (await confirmar('Voltar aos dados reais? Os dados de teste continuam guardados até você apagá-los.', 'Voltar')) trocarModo(false); });
  $('#tApagar') && ($('#tApagar').onclick = async () => {
    if (!(await confirmar('Apagar TODOS os dados de teste deste aparelho (lançamentos, fotos e configurações de teste)? Os dados reais não são afetados. Isso não pode ser desfeito.', 'Apagar dados de teste'))) return;
    const db = DB.db; DB.db = null; db.close(); const r = indexedDB.deleteDatabase('resgate-fauna-teste');
    r.onsuccess = r.onerror = r.onblocked = () => trocarModo(false);
  });
}

function dlgPessoa(p) {
  const n = p ? clone(p) : { id: 'P' + Date.now().toString(36), nome: '', sigla: '', funcao: '', conselho: '', registro: '', ctfValidade: '', artValidade: '', naAA: false, perfil: 'campo', ativo: true };
  const html = `<h3>${p ? 'Editar' : 'Nova'} pessoa</h3>
    ${L('Nome completo', true)}<input id="pN" value="${esc(n.nome)}">
    ${L('Sigla (2 ou 3 letras, única – vai no código dos animais)', true)}<input id="pS" value="${esc(n.sigla || '')}" maxlength="3" autocapitalize="characters" style="text-transform:uppercase">
    ${L('Função')}<input id="pF" value="${esc(n.funcao)}">
    <div class="linha"><div>${L('Conselho')}<select id="pC">${opcoes(['CRBio', 'CRMV', 'Outro', 'Nenhum'], n.conselho)}</select></div><div>${L('Nº do registro')}<input id="pR" value="${esc(n.registro)}"></div></div>
    <div class="linha"><div>${L('Validade do certificado CTF')}<input id="pCtf" type="date" value="${esc(n.ctfValidade)}"></div><div>${L('Validade da ART')}<input id="pArt" type="date" value="${esc(n.artValidade)}"></div></div>
    <label class="chk"><input id="pAA" type="checkbox" ${n.naAA ? 'checked' : ''}> Incluído(a) na Autorização Ambiental</label>
    ${L('Perfil de acesso')}<select id="pP">${opcoes(Object.entries(PERFIS), n.perfil, '')}</select>
    <label class="chk"><input id="pAt" type="checkbox" ${n.ativo ? 'checked' : ''}> Ativo(a) na equipe</label>`;
  return dialogo(html, [{ t: 'Cancelar', v: null }, {
    t: 'Salvar', pri: true, v: n, antes: () => {
      n.nome = $('#pN').value.trim().replace(/\s+/g, ' ');
      if (n.nome.split(' ').length < 2) { toast('Use o nome completo (nome e sobrenome).'); return false; }
      const dup = S.cad.equipe.find(x => x.id !== n.id && x.nome.toLowerCase() === n.nome.toLowerCase()); if (dup) { toast('Já existe uma pessoa com esse nome.'); return false; }
      n.sigla = $('#pS').value.trim().toUpperCase();
      if (!/^[A-Z]{2,3}$/.test(n.sigla)) { toast('Sigla com 2 ou 3 letras, sem acento.'); return false; }
      const ds = S.cad.equipe.find(x => x.id !== n.id && (x.sigla || '').toUpperCase() === n.sigla); if (ds) { toast(`A sigla ${n.sigla} já é de ${ds.nome}.`); return false; }
      Object.assign(n, { funcao: $('#pF').value.trim(), conselho: $('#pC').value, registro: $('#pR').value.trim(), ctfValidade: $('#pCtf').value, artValidade: $('#pArt').value, naAA: $('#pAA').checked, perfil: $('#pP').value, ativo: $('#pAt').checked });
      if (n.perfil === 'vet' && (n.conselho !== 'CRMV' || !n.registro)) { toast('Veterinário precisa de CRMV e número.'); return false; }
    }
  }]);
}
async function cfgEquipe(el) {
  el.innerHTML = avisoSoCoord() + `<div class="cartao"><h2>Equipe (${S.cad.equipe.length})</h2>${S.cad.equipe.map(p => {
    const s = situacaoPessoa(p);
    return `<div class="item" data-p="${esc(p.id)}"><div><b>${esc(p.nome)}</b> ${p.sigla ? `<span class="etq">${esc(p.sigla)}</span>` : '<span class="etq conf">sem sigla</span>'}<br><span class="suave">${esc(PERFIS[p.perfil])} · ${esc(p.conselho)} ${esc(p.registro)} · CTF ${fmtData(p.ctfValidade) || '—'} · ART ${fmtData(p.artValidade) || '—'}</span></div>
      <span class="etq ${!p.ativo ? 'anulado' : s.ok ? (s.alerta.length ? 'aberto' : 'fim') : 'conf'}">${!p.ativo ? 'inativo' : s.ok ? (s.alerta.length ? 'a vencer' : 'regular') : 'irregular'}</span></div>`;
  }).join('')}${ehCoordTec() ? '<button class="btn pri bloco" id="pNovo">＋ Adicionar pessoa</button><button class="btn bloco" id="pConv">📨 Gerar convites para os aparelhos</button>' : ''}</div>`;
  if (!ehCoordTec()) return;
  $('#pConv').onclick = dlgConvites;
  $('#pNovo').onclick = async () => { const n = await dlgPessoa(); if (n) { S.cad.equipe.push(n); await salvarCad(); telaConfig(); } };
  $$('[data-p]').forEach(i => i.onclick = async () => { const p = pessoa(i.dataset.p); const n = await dlgPessoa(p); if (n) { Object.assign(p, n); await salvarCad(); telaConfig(); } });
}

async function cfgEspecies(el) {
  el.innerHTML = avisoSoCoord() + `<div class="cartao"><h2>Espécies (${S.cad.especies.length})</h2>
    <input id="eQ" placeholder="Buscar">
    <div id="eL"></div>
    ${ehCoordTec() ? `<button class="btn pri bloco" id="eNova">＋ Adicionar espécie</button>
    <label class="btn bloco">Importar lista (CSV)<input id="eCsv" type="file" accept=".csv,text/csv" class="oculto"></label>
    <p class="suave">Colunas do CSV, nesta ordem: nome científico; nome popular; grupo (Anfíbios, Répteis, Aves, Mamíferos…); status nacional; status estadual (PR); IUCN; nativa/exótica. A primeira linha (cabeçalho) é ignorada. Espécies já existentes são atualizadas pelo nome científico.</p>` : ''}</div>`;
  const des = () => {
    const q = $('#eQ').value.toLowerCase();
    const l = S.cad.especies.filter(e => (e.cientifico + ' ' + e.popular).toLowerCase().includes(q)).sort((a, b) => a.cientifico.localeCompare(b.cientifico));
    $('#eL').innerHTML = l.slice(0, 200).map(e => `<div class="item" data-e="${esc(e.id)}"><div><i>${esc(e.cientifico)}</i><br><span class="suave">${esc(e.popular)} · ${esc(e.grupo)} · ${esc(e.origem || '')} · BR ${esc(e.ameacaBR || '—')} · PR ${esc(e.ameacaPR || '—')} · IUCN ${esc(e.iucn || '—')}</span></div></div>`).join('') + (l.length > 200 ? `<p class="suave">… e mais ${l.length - 200}. Refine a busca.</p>` : '');
    if (ehCoordTec()) $$('[data-e]').forEach(i => i.onclick = () => editarEsp(especie(i.dataset.e)));
  };
  $('#eQ').oninput = des; des();
  if (!ehCoordTec()) return;
  async function editarEsp(e) {
    const n = e ? clone(e) : { id: 'E' + Date.now().toString(36), cientifico: '', popular: '', grupo: '', origem: 'Nativa', ameacaBR: '', ameacaPR: '', iucn: '' };
    const ok = await dialogo(`<h3>${e ? 'Editar' : 'Nova'} espécie</h3>${L('Nome científico', true)}<input id="xC" value="${esc(n.cientifico)}">${L('Nome popular')}<input id="xP" value="${esc(n.popular)}">
      <div class="linha"><div>${L('Grupo', true)}<select id="xG">${opcoes(GRUPOS, n.grupo)}</select></div><div>${L('Nativa/Exótica', true)}<select id="xO">${opcoes(['Nativa', 'Exótica'], n.origem, '')}</select></div></div>
      <div class="linha"><div>${L('Status nacional')}<input id="xB" value="${esc(n.ameacaBR)}"></div><div>${L('Status PR')}<input id="xR" value="${esc(n.ameacaPR)}"></div><div>${L('IUCN')}<input id="xI" value="${esc(n.iucn)}"></div></div>`,
      [{ t: 'Cancelar', v: false }, { t: 'Salvar', v: true, pri: true, antes: () => { if (!$('#xC').value.trim() || !$('#xG').value) { toast('Nome científico e grupo são obrigatórios.'); return false; } Object.assign(n, { cientifico: $('#xC').value.trim().replace(/\s+/g, ' '), popular: $('#xP').value.trim(), grupo: $('#xG').value, origem: $('#xO').value, ameacaBR: $('#xB').value.trim(), ameacaPR: $('#xR').value.trim(), iucn: $('#xI').value.trim() }); } }]);
    if (!ok) return;
    if (!e && S.cad.especies.some(x => x.cientifico.toLowerCase() === n.cientifico.toLowerCase())) return toast('Essa espécie já está na lista.');
    if (e) Object.assign(e, n); else S.cad.especies.push(n);
    await salvarCad(); telaConfig();
  }
  $('#eNova').onclick = () => editarEsp(null);
  $('#eCsv').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    const rows = lerCSV(await f.text()).slice(1); let novas = 0, atual = 0;
    for (const [c, p, g, b, r, i, o] of rows) {
      const cientifico = (c || '').trim().replace(/\s+/g, ' '); if (!cientifico) continue;
      const ex = S.cad.especies.find(x => x.cientifico.toLowerCase() === cientifico.toLowerCase());
      const dados = { cientifico, popular: (p || '').trim(), grupo: (g || '').trim(), origem: /ex[oó]t/i.test(o || '') ? 'Exótica' : 'Nativa', ameacaBR: (b || '').trim(), ameacaPR: (r || '').trim(), iucn: (i || '').trim() };
      if (ex) { Object.assign(ex, dados); atual++; } else { S.cad.especies.push({ id: 'E' + Date.now().toString(36) + novas, ...dados }); novas++; }
    }
    await salvarCad(); toast(`${novas} nova(s), ${atual} atualizada(s).`); telaConfig();
  };
}

async function cfgAreas(el) {
  const fitos = S.cad.areas.filter(a => a.tipo === 'fitofisionomia'), mapas = [...new Set(fitos.map(a => a.origem))];
  el.innerHTML = avisoSoCoord() + `${mapas.length ? `<div class="cartao"><h2>Mapa de vegetação</h2>${mapas.map(m => { const l = fitos.filter(a => a.origem === m); return `<div class="item" style="cursor:default"><div><b>${esc(m)}</b><br><span class="suave">${l.length} polígono(s) · ${[...new Set(l.map(a => a.classe))].map(esc).join(', ')}</span></div>${ehCoordTec() ? `<button class="etq" data-rmapa="${esc(m)}" style="border:0">remover</button>` : ''}</div>`; }).join('')}</div>` : ''}
  <div class="cartao"><h2>Áreas (${S.cad.areas.length - fitos.length})</h2>
    ${S.cad.areas.filter(a => a.tipo !== 'fitofisionomia').map(a => `<div class="item" data-a="${esc(a.id)}"><div><b>${esc(a.nome)}</b><br><span class="suave">${esc(TIPOS_AREA[a.tipo])}${a.etapa ? ' · ' + esc(a.etapa) : ''} · ${a.poligonos.length} polígono(s)</span></div><span class="etq ${a.ativo === false ? 'anulado' : 'fim'}">${a.ativo === false ? 'inativa' : 'ativa'}</span></div>`).join('') || '<p class="suave">Nenhuma área cadastrada.</p>'}
    ${ehCoordTec() ? `<h3>Importar polígonos (KML ou KMZ do Google Earth)</h3>
      ${L('Tipo das áreas do arquivo')}<select id="aT">${opcoes(Object.entries(TIPOS_AREA), 'supressao', '')}</select>
      ${L('Etapa (opcional)')}<input id="aE" placeholder="ex.: Etapa 2">
      <label class="btn pri bloco">Escolher arquivo KML/KMZ<input id="aF" type="file" accept=".kml,.kmz" class="oculto"></label>
      <p class="suave">Cada polígono (Placemark) do arquivo vira uma área, com o nome que tem no Google Earth. Toque em uma área para ativar/desativar ou renomear.</p>
      <p class="suave"><b>Mapa de vegetação:</b> escolha o tipo "Fitofisionomia". Se o mapa estiver em shapefile (.shp), abra no Google Earth Pro ou no QGIS e salve como KMZ/KML; o app pergunta de qual campo vem a classe.</p>` : ''}</div>`;
  if (!ehCoordTec()) return;
  $$('[data-rmapa]').forEach(b => b.onclick = async () => { if (!(await confirmar(`Remover o mapa de vegetação "${esc(b.dataset.rmapa)}"? A lista de fitofisionomias não muda.`, 'Remover'))) return; S.cad.areas = S.cad.areas.filter(a => !(a.tipo === 'fitofisionomia' && a.origem === b.dataset.rmapa)); await salvarCad(); telaConfig(); });
  $('#aF').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const textos = /\.kmz$/i.test(f.name) ? await Geo.lerKMZ(await f.arrayBuffer()) : [await f.text()];
      const l = textos.flatMap(t => Geo.lerKML(t));
      if (!l.length) return dialogo(`<div class="msg erro">Nenhuma área encontrada em ${esc(f.name)}.</div><p>O app procura polígonos e caminhos fechados (com pelo menos 3 pontos). Se o arquivo tiver só pontos (alfinetes), mande-o para ajuste.</p>`);
      const linhas = l.filter(a => a.deLinha).map(a => a.nome), tipo = $('#aT').value, etapa = $('#aE').value.trim();
      if (tipo === 'fitofisionomia') {
        // escolher de qual campo vem a classe de vegetação
        const campos = ['(nome do polígono)', ...new Set(l.flatMap(a => Object.keys(a.atributos || {})))];
        const amostra = c => [...new Set(l.map(a => c === '(nome do polígono)' ? a.nome : a.atributos?.[c]).filter(Boolean))];
        const sugerido = campos.find(c => /fito|veget|classe|uso|cobert/i.test(c)) || campos[0];
        const ok = await dialogo(`<h3>Mapa de vegetação</h3><p>${l.length} polígono(s) em ${esc(f.name)}. De qual campo vem a fitofisionomia?</p>
          <select id="fCampo">${opcoes(campos.map(c => [c, `${c} – ex.: ${amostra(c).slice(0, 3).join(', ')}`]), sugerido, '')}</select>
          <p class="suave">As classes encontradas entram na lista de fitofisionomias. Ao ler o ponto de captura, o app preenche a fitofisionomia pelo polígono em que o ponto cai.</p>`, [{ t: 'Cancelar', v: false }, { t: 'Importar', v: true, pri: true }]);
        if (!ok) return;
        const campo = $('#fCampo').value, classes = new Set();
        S.cad.areas = S.cad.areas.filter(a => !(a.tipo === 'fitofisionomia' && a.origem === f.name)); // reimportar o mesmo arquivo substitui
        for (const a of l) {
          const classe = (campo === '(nome do polígono)' ? a.nome : a.atributos?.[campo] || '').trim(); if (!classe) continue;
          classes.add(classe);
          S.cad.areas.push({ id: 'A' + Date.now().toString(36) + uidAleatorio(3), nome: classe, classe, tipo, etapa, poligonos: a.poligonos, ativo: true, origem: f.name });
        }
        const novas = [...classes].filter(c => !S.cad.listas.fitofisionomias.includes(c)); S.cad.listas.fitofisionomias.push(...novas);
        await salvarCad();
        await dialogo(`<p>${l.length} polígono(s) importado(s), ${classes.size} classe(s): ${[...classes].map(esc).join(', ')}.</p>${novas.length ? `<p class="suave">Incluídas na lista de fitofisionomias: ${novas.map(esc).join(', ')}.</p>` : ''}`);
        return telaConfig();
      }
      for (const a of l) S.cad.areas.push({ id: 'A' + Date.now().toString(36) + uidAleatorio(2), nome: a.nome, tipo, etapa, poligonos: a.poligonos, ativo: true, origem: f.name });
      await salvarCad(); toast(`${l.length} área(s) importada(s).`, 4000);
      if (linhas.length) await dialogo(`<p>${l.length} área(s) importada(s).</p><div class="msg aviso">${linhas.length} delas estavam desenhadas como <b>caminho</b> (linha) e foram fechadas automaticamente: ${linhas.map(esc).join(', ')}. Confira no mapa de solturas se ficaram certas.</div>`);
      telaConfig();
    } catch (e) { dialogo(`<div class="msg erro">Não foi possível ler o arquivo: ${esc(e.message)}</div>`); }
  };
  $$('[data-a]').forEach(i => i.onclick = async () => {
    const a = area(i.dataset.a);
    const ok = await dialogo(`<h3>Área</h3>${L('Nome')}<input id="aN" value="${esc(a.nome)}">${L('Tipo')}<select id="aTT">${opcoes(Object.entries(TIPOS_AREA), a.tipo, '')}</select>${L('Etapa')}<input id="aEE" value="${esc(a.etapa || '')}"><label class="chk"><input id="aAt" type="checkbox" ${a.ativo !== false ? 'checked' : ''}> Ativa</label>`,
      [{ t: 'Cancelar', v: false }, { t: 'Salvar', v: true, pri: true }]);
    if (!ok) return;
    Object.assign(a, { nome: $('#aN').value.trim() || a.nome, tipo: $('#aTT').value, etapa: $('#aEE').value.trim(), ativo: $('#aAt').checked });
    await salvarCad(); telaConfig();
  });
}

async function cfgListas(el) {
  const c = S.cad, P = c.parametros, ro = ehCoordTec() ? '' : 'disabled';
  const nomes = { campanhas: 'Campanhas / fases (coluna "Número da campanha")', metodologias: 'Metodologias empregadas', fitofisionomias: 'Fitofisionomias', condicoes: 'Condições na captura', marcacoes: 'Tipos de marcação', instituicoes: 'Instituições de coleção', justificativasBiometria: 'Justificativas para biometria não realizada', farmacos: 'Fármacos da ficha clínica ("Nome | concentração em mg/mL")', vias: 'Vias de administração', metodosEutanasia: 'Métodos de eutanásia (vazio = texto livre)' };
  el.innerHTML = avisoSoCoord() + `<div class="cartao"><h2>Limites dos avisos</h2>
    <div class="linha"><div>${L('Tolerância fora da frente de supressão (m)')}<input id="tC" type="number" value="${P.tolCapturaM}" ${ro}></div><div>${L('Tolerância fora da área de soltura (m)')}<input id="tS" type="number" value="${P.tolSolturaM}" ${ro}></div></div>
    <div class="linha"><div>${L('Espaçamento mínimo entre solturas da mesma espécie (m)')}<input id="tE" type="number" value="${P.espacamentoSolturaM}" ${ro}></div><div>${L('Precisão de GPS aceitável (m)')}<input id="tG" type="number" value="${P.precisaoGpsM}" ${ro}></div></div>
    ${L('Alerta de documentos (dias antes)')}<input id="tD" type="number" value="${P.diasAlertaDoc}" ${ro}>
    <h3>Colunas fixas da planilha do IAT</h3>
    <div class="linha"><div>${L('Empreendimento')}<input id="iE" value="${esc(P.empreendimento)}" ${ro}></div><div>${L('Fase de licenciamento')}<input id="iF" value="${esc(P.faseLicenciamento)}" ${ro}></div></div>
    <div class="linha"><div>${L('Tipo de estudo')}<input id="iT" value="${esc(P.tipoEstudo)}" ${ro}></div><div>${L('Bacia hidrográfica')}<input id="iB" value="${esc(P.bacia)}" ${ro}></div></div>
    <div class="linha"><div>${L('Município')}<input id="iM" value="${esc(P.municipio)}" ${ro}></div><div>${L('Próximo Nº de campo (ID)')}<input id="iN" type="number" value="${P.proximoNumCampo}" ${ro}></div></div>
    <h3>Sazonalidade por mês (Seca/Úmida)</h3><div class="grade" style="grid-template-columns:repeat(3,1fr)">${[...Array(12)].map((_, i) => `<div><label>${['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'][i]}</label><select data-saz="${i + 1}" ${ro}>${opcoes(['Seca', 'Úmida'], P.sazonalidade?.[i + 1] || '', '—')}</select></div>`).join('')}</div></div>
  <div class="cartao"><h2>Listas de escolha</h2><p class="suave">Um item por linha. Itens já usados em registros não devem ser renomeados: crie um novo e deixe o antigo.</p>
    ${Object.entries(nomes).map(([k, t]) => `${L(t)}<textarea data-lista="${k}" rows="5" ${ro}>${esc((c.listas[k] || []).join('\n'))}</textarea>`).join('')}
    <h3>Medidas da biometria por grupo</h3>
    <p class="suave">Uma medida por linha, com a unidade entre parênteses. Termine com * as obrigatórias. Use "(s/n)" para respostas Sim/Não.</p>
    ${GRUPOS.map(g => `${L(g)}<textarea data-med="${esc(g)}" rows="4" ${ro}>${esc((c.listas.medidas?.[g] || []).join('\n'))}</textarea>`).join('')}
    ${ehCoordTec() ? '<button class="btn pri bloco" id="lS">Salvar listas e limites</button>' : ''}</div>`;
  $('#lS') && ($('#lS').onclick = async () => {
    const n = id => Math.max(0, Number($(id).value) || 0);
    Object.assign(P, { tolCapturaM: n('#tC'), tolSolturaM: n('#tS'), espacamentoSolturaM: n('#tE'), precisaoGpsM: n('#tG') || 30, diasAlertaDoc: n('#tD'),
      empreendimento: $('#iE').value.trim(), faseLicenciamento: $('#iF').value.trim(), tipoEstudo: $('#iT').value.trim(), bacia: $('#iB').value.trim(), municipio: $('#iM').value.trim(), proximoNumCampo: n('#iN') || P.proximoNumCampo });
    $$('[data-saz]').forEach(i => P.sazonalidade[i.dataset.saz] = i.value.trim());
    $$('[data-lista]').forEach(t => c.listas[t.dataset.lista] = [...new Set(t.value.split('\n').map(s => s.trim()).filter(Boolean))]);
    c.listas.medidas ??= {}; $$('[data-med]').forEach(t => c.listas.medidas[t.dataset.med] = [...new Set(t.value.split('\n').map(s => s.trim()).filter(Boolean))]);
    if (!c.listas.marcacoes.includes('Sem marcação')) c.listas.marcacoes.unshift('Sem marcação');
    if (!c.listas.condicoes.includes('Não avaliado')) c.listas.condicoes.push('Não avaliado');
    await salvarCad(); toast('Salvo.');
  });
}

async function cfgDados(el) {
  const pendNum = S.animais.filter(a => !a.anulado && !a.conflito && !a.externo && !a.numCampo), rep = numCampoRepetidos();
  const ontem = dataLocalISO(new Date(Date.now() - 86400000));
  el.innerHTML = `${ehCoordTec() ? `<div class="cartao"><h2>Nº de campo (ID da planilha do IAT)</h2>
    ${rep.length ? `<div class="msg erro">Nº de campo repetido: ${rep.map(([n, l]) => `ID ${padID(n)} em ${l.map(esc).join(' e ')}`).join('; ')}. Isso acontece quando dois aparelhos atribuem números. Anule ou corrija.</div>` : ''}
    <p><b>${pendNum.length}</b> animal(is) sem Nº de campo. O próximo será <b>ID ${padID(Math.max(Number(S.cad.parametros.proximoNumCampo) || 1, ...S.animais.map(a => (a.numCampo || 0) + 1)))}</b>.</p>
    <p class="suave">Faça isto só neste aparelho (o do coordenador técnico) e depois de consolidar os pacotes de todos os celulares. Os números seguem a ordem de captura e nunca mudam depois de dados.</p>
    ${L('Atribuir para capturas até a data')}<input id="nAte" type="date" value="${ontem}" max="${hojeISO()}">
    <button class="btn pri bloco" id="nAt" ${pendNum.length ? '' : 'disabled'}>Atribuir Nº de campo</button>
    <h3>Fichas clínicas (FC)</h3>
    <p><b>${S.animais.filter(a => a.ficha && !a.ficha.numFicha && !a.anulado).length}</b> ficha(s) sem número. A próxima será <b>FC${Math.max(Number(S.cad.parametros.proximoNumFicha) || 1, ...S.animais.map(a => (a.ficha?.numFicha || 0) + 1))}</b>, em ordem de atendimento.</p>
    <button class="btn bloco" id="nFc">Numerar fichas clínicas</button></div>` : ''}
  <div class="cartao"><h2>Planilhas</h2>
    <p class="suave">Com os registros deste aparelho (no aparelho do coordenador, inclui os pacotes consolidados). Abrem no Excel.</p>
    <button class="btn pri bloco" id="dI1">⤓ Padrão IAT – aba VERTEBRADOS</button>
    <button class="btn bloco" id="dI2">⤓ Padrão IAT – aba Coleção</button>
    <button class="btn bloco" id="dP">⤓ Planilha completa de conferência</button>
    <button class="btn bloco" id="dF">⤓ Índice das fichas clínicas</button></div>
  <div class="cartao"><h2>Backup e transferência manual</h2>
    <p class="suave">Use quando não houver sinal por vários dias: gera um arquivo com todos os lançamentos e fotos deste celular para enviar por WhatsApp, e-mail ou cabo. O coordenador importa o arquivo no celular ou computador dele.</p>
    <button class="btn pri bloco" id="dD">⤓ Arquivo do dia (o que falta enviar)</button>
    <button class="btn bloco" id="dB">⤓ Gerar backup completo deste celular</button>
    ${ehCoordTec() || ehVet() ? `<label class="btn bloco">⤒ Importar pacote(s) de outro aparelho<input id="dI" type="file" accept=".json,application/json" multiple class="oculto"></label>` : '<p class="suave">Importar pacotes de outros aparelhos: só coordenador técnico e veterinários.</p>'}</div>
  <div class="cartao"><h2>Cadastros</h2>
    <p class="suave">Versão ${S.cad.versao} · atualizada em ${fmtDataHora(S.cad.atualizadoEm)} por ${esc(S.cad.atualizadoPor)}</p>
    ${ehCoordTec() ? `<button class="btn bloco" id="dCe">⤓ Exportar cadastros</button>
    <label class="btn bloco">⤒ Importar cadastros<input id="dCi" type="file" accept=".json,application/json" class="oculto"></label>` : '<p class="suave">Os cadastros deste aparelho chegam pelo convite do coordenador técnico ou pelo OneDrive.</p>'}</div>`;
  $('#dP').onclick = () => baixar(`conferencia_resgate_${hojeISO()}.csv`, csv(linhasPlanilha(S.animais)), 'text/csv;charset=utf-8');
  $('#dF').onclick = () => baixar(`indice_fichas_${hojeISO()}.csv`, csv(linhasFichas()), 'text/csv;charset=utf-8');
  $('#nFc') && ($('#nFc').onclick = async () => { if (!(await confirmar('Numerar as fichas clínicas sem número, em ordem de atendimento? Faça isso só neste aparelho e depois de consolidar.', 'Numerar'))) return; const t = await atribuirNumFicha(); toast(`${t} ficha(s) numerada(s).`); Sync.tentarAutomatico(); telaConfig(); });
  $('#dI1').onclick = () => baixar(`IAT_VERTEBRADOS_${hojeISO()}.csv`, csv(linhasIAT(S.animais)), 'text/csv;charset=utf-8');
  $('#dI2').onclick = () => baixar(`IAT_COLECAO_${hojeISO()}.csv`, csv(linhasIAT(S.animais, true)), 'text/csv;charset=utf-8');
  $('#nAt') && ($('#nAt').onclick = async () => {
    const ate = $('#nAte').value || ontem;
    const n = S.animais.filter(a => !a.anulado && !a.conflito && !a.numCampo && a.dataCaptura <= ate).length;
    if (!n) return toast('Nenhum animal sem número até essa data.');
    if (!(await confirmar(`Atribuir Nº de campo a ${n} animal(is) capturado(s) até ${fmtData(ate)}, em ordem de captura? Os pacotes de todos os celulares até essa data já foram consolidados?`, 'Atribuir'))) return;
    const t = await atribuirNumCampo(ate); toast(`${t} número(s) atribuído(s).`); Sync.tentarAutomatico(); telaConfig();
  });
  $('#dD').onclick = gerarArquivoDoDia;
  $('#dB').onclick = async () => { toast('Gerando…'); const p = await pacoteCompleto(); await compartilharOuBaixar(`backup_${S.disp.devId}_${hojeISO()}.json`, JSON.stringify(p), 'application/json'); };
  $('#dI') && ($('#dI').onchange = async ev => {
    let tot = { novos: 0, conflitos: 0, registros: 0, cadNovo: 0 };
    for (const f of ev.target.files) { try { const r = await importarPacote(JSON.parse(await f.text())); for (const k of ['novos', 'conflitos', 'registros']) tot[k] += r[k]; tot.cadNovo = Math.max(tot.cadNovo, r.cadNovo); } catch (e) { toast(`${f.name}: ${e.message}`, 5000); } }
    dialogo(`<p>${tot.novos} lançamento(s) novo(s) em ${tot.registros} registro(s).${tot.conflitos ? `<br><b style="color:var(--erro)">${tot.conflitos} conflito(s) de numeração</b> – veja na tela inicial.` : ''}${tot.cadNovo ? `<br><b>Os pacotes usam cadastros mais novos (v${tot.cadNovo}) que os deste aparelho (v${S.cad.versao}).</b> Atualize os cadastros.` : ''}</p>`);
  });
  $('#dCe') && ($('#dCe').onclick = async () => { if (ehCoordTec()) { atualizarSolturasEquipe(); await salvarCad(); } baixar(`cadastros_v${S.cad.versao}.json`, JSON.stringify(S.cad, null, 1), 'application/json'); });
  $('#dCi') && ($('#dCi').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try { const c = JSON.parse(await f.text()); if (!c.equipe || !c.especies || !c.listas) throw new Error('arquivo não é de cadastros'); if (!(await confirmar(`Substituir os cadastros deste celular pela versão ${c.versao} (${fmtDataHora(c.atualizadoEm)})?`))) return; S.cad = c; await DB.put('kv', c, 'cadastros'); toast('Cadastros importados.'); telaConfig(); }
    catch (e) { toast('Erro: ' + e.message, 5000); }
  });
}

/* =========================================================
   OneDrive (Microsoft Graph) – login PKCE, envio confirmado
   ========================================================= */
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const Sync = {
  ocupado: false,
  AUTORIDADE: 'https://login.microsoftonline.com/consumers/oauth2/v2.0',
  ESCOPOS: 'Files.ReadWrite.All User.Read offline_access',
  redirect: () => location.origin + location.pathname,
  configurado: () => !!(S.od.clientId && S.od.shareUrl),
  conectado: () => !!S.od.tokens?.refresh,

  async login() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = uidAleatorio(12);
    await DB.put('kv', { verifier, state }, 'pkce');
    const q = new URLSearchParams({ client_id: S.od.clientId, response_type: 'code', redirect_uri: this.redirect(), scope: this.ESCOPOS, code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account' });
    location.href = `${this.AUTORIDADE}/authorize?${q}`;
  },
  async tratarRetorno() {
    const q = new URLSearchParams(location.search);
    if (!q.get('code') && !q.get('error')) return;
    history.replaceState(null, '', location.pathname + '#sync');
    if (q.get('error')) { toast('Login não concluído: ' + (q.get('error_description') || q.get('error')), 6000); return; }
    const pk = await DB.get('kv', 'pkce');
    if (!pk || pk.state !== q.get('state')) { toast('Retorno de login inválido. Tente de novo.'); return; }
    await this.pedirToken({ grant_type: 'authorization_code', code: q.get('code'), code_verifier: pk.verifier, redirect_uri: this.redirect() });
    await DB.put('kv', null, 'pkce');
    try { const me = await this.graph('/me'); S.od.conta = me.userPrincipalName || me.mail || me.displayName; await salvarOD(); } catch { }
    toast('Conta Microsoft conectada.');
  },
  async pedirToken(params) {
    const r = await fetch(`${this.AUTORIDADE}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: S.od.clientId, scope: this.ESCOPOS, ...params }) });
    const j = await r.json();
    if (!r.ok) { if (params.grant_type === 'refresh_token') { S.od.tokens = null; await salvarOD(); } throw new Error('Login Microsoft: ' + (j.error_description || j.error || r.status).toString().split('\n')[0]); }
    S.od.tokens = { access: j.access_token, refresh: j.refresh_token || S.od.tokens?.refresh, exp: Date.now() + (j.expires_in - 120) * 1000 };
    await salvarOD();
  },
  async token() {
    if (!S.od.tokens) throw new Error('Conecte a conta Microsoft (aba Envio).');
    if (Date.now() > S.od.tokens.exp) await this.pedirToken({ grant_type: 'refresh_token', refresh_token: S.od.tokens.refresh });
    return S.od.tokens.access;
  },
  async graph(caminho, opt = {}) {
    const r = await fetch(caminho.startsWith('http') ? caminho : 'https://graph.microsoft.com/v1.0' + caminho, { ...opt, headers: { Authorization: 'Bearer ' + await this.token(), ...(opt.headers || {}) } });
    if (!r.ok) { let m = r.status; try { m = (await r.json()).error?.message || m; } catch { } throw new Error(`OneDrive (${r.status}): ${m}`); }
    return r.status === 204 ? null : r.json();
  },
  async pasta() {
    if (S.od.driveId && S.od.folderId && S.od.pastaDe === S.od.shareUrl) return;
    const enc = 'u!' + b64url(new TextEncoder().encode(S.od.shareUrl.trim()));
    const it = await this.graph(`/shares/${enc}/driveItem`);
    if (!it.folder) throw new Error('O link compartilhado não é de uma pasta.');
    S.od.driveId = it.parentReference.driveId; S.od.folderId = it.id; S.od.pastaNome = it.name; S.od.pastaDe = S.od.shareUrl; await salvarOD();
  },
  caminhoItem: c => `/drives/${S.od.driveId}/items/${S.od.folderId}:/${((MODO_TESTE ? 'TESTE/' : '') + c).split('/').map(encodeURIComponent).join('/')}:`,
  async subir(caminho, corpo, tipo) {
    const it = await this.graph(this.caminhoItem(caminho) + '/content', { method: 'PUT', headers: { 'Content-Type': tipo }, body: corpo });
    const tam = corpo instanceof Blob ? corpo.size : new TextEncoder().encode(corpo).length;
    if (it.size !== tam) throw new Error(`Envio incompleto de ${caminho} (${it.size} de ${tam} bytes).`);
    return it;
  },
  async baixarJSON(caminho) {
    let it; try { it = await this.graph(this.caminhoItem(caminho)); } catch (e) { if (/\(404\)/.test(e.message)) return null; throw e; }
    return (await fetch(it['@microsoft.graph.downloadUrl'])).json();
  },
  nomeDev: () => `${S.disp.devId}${S.disp.nome ? '_' + S.disp.nome.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') : ''}`,

  /* Envia: um pacote por dia deste aparelho; marca como enviado só depois da confirmação */
  async enviar(silencioso = false) {
    if (this.ocupado) return; this.ocupado = true; atualizarCabecalho();
    const log = []; const st = m => { log.push(m); const b = $('#syncLog'); if (b) b.innerHTML = log.map(esc).join('<br>'); };
    try {
      await this.pasta();
      const todos = (await DB.all('eventos')).filter(e => e.dev === S.disp.devId);
      const dias = [...new Set(todos.filter(e => !e.enviado).map(e => e.dia))].sort();
      for (const dia of dias) {
        const p = await montarPacote(dia);
        const incluidos = new Set(p.eventos.map(e => e.uid));
        await this.subir(`pacotes/${dia}/${dia}_${this.nomeDev()}.json`, JSON.stringify(p), 'application/json');
        await DB.tx(['eventos'], 'readwrite', t => { const os = t.objectStore('eventos'); for (const e of todos) if (incluidos.has(e.uid) && !e.enviado) { e.enviado = true; e.enviadoEm = new Date().toISOString(); os.put(e); } });
        st(`✔ ${fmtData(dia)}: ${p.eventos.length} lançamento(s) confirmados no OneDrive`);
      }
      const fotos = (await DB.all('fotos')).filter(f => !f.enviado);
      for (const f of fotos) {
        await this.subir(`fotos/${f.rid}/${f.uid}.jpg`, f.blob, 'image/jpeg');
        f.enviado = true; await DB.put('fotos', f);
      }
      if (fotos.length) st(`✔ ${fotos.length} foto(s) enviadas`);
      // cadastros: o celular de campo recebe a versão mais nova
      const c = await this.baixarJSON('cadastros.json');
      if (c && (c.versao || 0) > (S.cad.versao || 0)) { S.cad = c; await DB.put('kv', c, 'cadastros'); st(`✔ Cadastros atualizados para a versão ${c.versao}`); }
      S.od.ultimoEnvio = new Date().toISOString(); await salvarOD();
      if (!dias.length && !fotos.length) st('Nada pendente de envio.');
      if (!silencioso) toast('Envio concluído.');
    } catch (e) {
      st('✖ ' + e.message + ' Os dados continuam guardados neste celular.');
      if (!silencioso) toast('Envio interrompido. Nada foi perdido.', 4000);
    } finally { this.ocupado = false; await atualizarPendentes(); }
    return log;
  },
  async tentarAutomatico() {
    // navigator.onLine pode dizer "com sinal" num Wi-Fi sem internet: a tentativa falha sem perder nada e repete depois
    if (!navigator.onLine || !this.configurado() || !this.conectado() || this.ocupado) return;
    try { await this.enviar(true); } catch { }
  },
  async garantirPasta(pai, nome) {
    try { return await this.graph(this.caminhoItem(`${pai}/${nome}`)); } catch (e) { if (!/\(404\)/.test(e.message)) throw e; }
    const p = await this.graph(this.caminhoItem(pai));
    return this.graph(`/drives/${S.od.driveId}/items/${p.id}/children`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nome, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) });
  },
  /* Coordenador: move as fotos de fotos/<código>/ para fotos/ID212 - Espécie/, no padrão das pastas da Etapa 1 */
  async organizarFotos(prog) {
    await this.pasta(); let mov = 0;
    for (const a of S.animais.filter(a => a.numCampo && !a.anulado)) {
      let itens;
      try { itens = (await this.graph(this.caminhoItem(`fotos/${a.id}`) + '/children?$top=200')).value.filter(i => i.file); } catch (e) { if (/\(404\)/.test(e.message)) continue; throw e; }
      if (!itens.length) continue;
      const nome = `ID${padID(a.numCampo)} - ${espR(a).cientifico || 'sem espécie'}`.replace(/[\\/:*?"<>|]/g, '');
      prog?.(`Organizando ${nome}…`);
      const dest = await this.garantirPasta('fotos', nome);
      for (const it of itens) {
        await this.graph(`/drives/${S.od.driveId}/items/${it.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parentReference: { id: dest.id }, name: `${a.id}_${it.name}` }) });
        mov++;
      }
    }
    return mov;
  },
  async publicarCadastros() {
    await this.pasta();
    atualizarSolturasEquipe(); await salvarCad();
    await this.subir('cadastros.json', JSON.stringify(S.cad), 'application/json');
    await this.subir(`cadastros_historico/cadastros_v${S.cad.versao}.json`, JSON.stringify(S.cad), 'application/json');
  },
  /* Coordenador: baixa os pacotes de todos os aparelhos e junta neste */
  async consolidar(prog) {
    await this.pasta();
    const vistos = (await DB.get('kv', 'pacotesImportados')) || {};
    const listar = async c => { let url = this.caminhoItem(c) + '/children?$top=200', out = []; while (url) { let j; try { j = await this.graph(url); } catch (e) { if (/\(404\)/.test(e.message)) return []; throw e; } out.push(...j.value); url = j['@odata.nextLink']; } return out; };
    let tot = { novos: 0, conflitos: 0, registros: 0, arquivos: 0, cadNovo: 0 };
    for (const d of (await listar('pacotes')).filter(x => x.folder)) {
      for (const f of (await listar('pacotes/' + d.name)).filter(x => x.file && /\.json$/.test(x.name))) {
        if (vistos[f.id] === f.eTag) continue;
        prog?.(`Lendo ${f.name}…`);
        const p = await (await fetch(f['@microsoft.graph.downloadUrl'])).json();
        const r = await importarPacote(p); for (const k of ['novos', 'conflitos', 'registros']) tot[k] += r[k]; tot.arquivos++;
        vistos[f.id] = f.eTag; await DB.put('kv', vistos, 'pacotesImportados');
      }
    }
    return tot;
  }
};

async function telaSync() {
  $('#titulo').textContent = 'Envio ao OneDrive';
  const vez = S.vez;
  const naoEnv = (await DB.all('eventos')).filter(e => !e.enviado && e.dev === S.disp.devId);
  const fotosNE = (await DB.all('fotos')).filter(f => !f.enviado).length;
  if (vez !== S.vez) return;
  const el = $('#tela');
  el.innerHTML = `<div class="cartao"><h2>Situação</h2>
    <p><b>${naoEnv.length}</b> lançamento(s) e <b>${fotosNE}</b> foto(s) aguardando envio.<br>
    <span class="suave">${S.od.ultimoEnvio ? 'Último envio confirmado: ' + fmtDataHora(S.od.ultimoEnvio) : 'Nenhum envio feito ainda.'} · ${navigator.onLine ? 'com sinal' : 'sem sinal agora'}</span></p>
    <p class="suave">Tudo fica guardado neste celular até o OneDrive confirmar o recebimento. Com sinal, o envio também acontece sozinho depois de cada lançamento.</p>
    ${Sync.configurado() ? (Sync.conectado() ? `<p>Conta: <b>${esc(S.od.conta || 'conectada')}</b>${S.od.pastaNome ? ` · pasta <b>${esc(S.od.pastaNome)}</b>` : ''}</p><button class="btn pri bloco" id="sE" ${navigator.onLine ? '' : 'disabled'}>⇅ Enviar agora</button>` : `<button class="btn pri bloco" id="sL" ${navigator.onLine ? '' : 'disabled'}>Entrar com a conta Microsoft</button>`) : '<div class="msg aviso">O envio ao OneDrive ainda não foi configurado (abaixo).</div>'}
    <div id="syncLog" class="suave" style="margin-top:8px"></div></div>
  <div class="cartao"><h2>Plano B: sem sinal por muito tempo</h2>
    <p class="suave">Gera um arquivo com tudo o que este celular ainda não enviou (lançamentos e fotos) para mandar por WhatsApp, e-mail ou cabo ao coordenador. Os dados continuam aqui e seguem para o OneDrive quando houver sinal; o coordenador pode importar o arquivo antes, sem duplicar nada.</p>
    <button class="btn pri bloco" id="sB">⤓ Gerar arquivo do dia</button></div>
  ${ehCoord() || ehVet() ? `<div class="cartao"><h2>${ehCoord() ? 'Coordenação' : 'Animais da equipe'}</h2>
    <p class="suave">Junta neste aparelho os pacotes enviados por todos os celulares. Depois exporte a planilha em Ajustes › Dados.</p>
    <button class="btn bloco" id="sC" ${Sync.conectado() && navigator.onLine ? '' : 'disabled'}>⤓ Consolidar pacotes da equipe</button>
    ${ehCoordTec() ? `<button class="btn bloco" id="sF" ${Sync.conectado() && navigator.onLine ? '' : 'disabled'}>🗂 Organizar fotos em "ID### - Espécie"</button>` : ''}
    ${ehCoordTec() ? `<button class="btn bloco" id="sP" ${Sync.conectado() && navigator.onLine ? '' : 'disabled'}>⤒ Publicar cadastros (v${S.cad.versao}) para a equipe</button>` : ''}
    <div id="coordLog" class="suave" style="margin-top:8px"></div></div>` : ''}
  <div class="cartao"><h2>Configuração</h2>
    ${L('Link da pasta compartilhada no OneDrive')}<input id="sU" value="${esc(S.od.shareUrl)}" placeholder="https://1drv.ms/f/…" ${ehCoordTec() || !S.od.shareUrl ? '' : 'disabled'}>
    ${L('ID do aplicativo (registro Microsoft)')}<input id="sI" value="${esc(S.od.clientId)}" placeholder="00000000-0000-0000-0000-000000000000" ${ehCoordTec() || !S.od.clientId ? '' : 'disabled'}>
    <p class="suave">Os dois valores vêm do coordenador técnico (ver guia de instalação). Endereço de retorno a cadastrar no registro: <b>${esc(Sync.redirect())}</b></p>
    <button class="btn bloco" id="sS">Salvar configuração</button>
    ${Sync.conectado() ? '<button class="btn perigo bloco" id="sX">Desconectar conta</button>' : ''}</div>`;
  $('#sS').onclick = async () => { S.od.shareUrl = $('#sU').value.trim(); S.od.clientId = $('#sI').value.trim(); S.od.driveId = ''; await salvarOD(); toast('Configuração salva.'); telaSync(); };
  $('#sL') && ($('#sL').onclick = () => Sync.login());
  $('#sB').onclick = gerarArquivoDoDia;
  $('#sF') && ($('#sF').onclick = async () => { const lg = $('#coordLog'); try { const n = await Sync.organizarFotos(m => lg.textContent = m); lg.textContent = `✔ ${n} foto(s) organizada(s).`; } catch (e) { lg.textContent = '✖ ' + e.message; } });
  $('#sE') && ($('#sE').onclick = async () => { $('#sE').disabled = true; await Sync.enviar(); setTimeout(telaSync, 1500); });
  $('#sX') && ($('#sX').onclick = async () => { if (await confirmar('Desconectar a conta Microsoft deste celular? Os dados locais não são afetados.')) { S.od.tokens = null; S.od.conta = ''; await salvarOD(); telaSync(); } });
  $('#sC') && ($('#sC').onclick = async () => {
    const lg = $('#coordLog'); lg.textContent = 'Consolidando…';
    try { const t = await Sync.consolidar(m => lg.textContent = m); lg.innerHTML = `✔ ${t.arquivos} pacote(s) lido(s), ${t.novos} lançamento(s) novo(s), ${t.registros} registro(s) atualizado(s).${t.conflitos ? ` <b style="color:var(--erro)">${t.conflitos} conflito(s) de numeração.</b>` : ''}`; }
    catch (e) { lg.textContent = '✖ ' + e.message; }
  });
  $('#sP') && ($('#sP').onclick = async () => { try { await Sync.publicarCadastros(); toast('Cadastros publicados.'); } catch (e) { toast(e.message, 5000); } });
}

/* =========================================================
   Armazenamento permanente e inicialização
   ========================================================= */
const Persist = {
  estado: null,
  async pedir() {
    try { if (navigator.storage?.persist) this.estado = (await navigator.storage.persisted()) || (await navigator.storage.persist()); } catch { this.estado = null; }
  }
};

window.addEventListener('unhandledrejection', e => { if (!DB.db) e.preventDefault(); }); // ao trocar de modo, o banco fecha antes de recarregar
(async function iniciar() {
  try {
    await DB.abrir();
    await carregarEstado();
    await conviteNaInicializacao();
    await Persist.pedir();
    try { await Sync.tratarRetorno(); } catch (e) { toast(e.message, 6000); }
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch { } }
    await rotear();
    Sync.tentarAutomatico();
    atualizarPendentes();
    // envio automático: ao ganhar sinal, ao abrir o app, depois de cada lançamento e a cada 2 minutos
    setInterval(() => { if (S.pendentes) Sync.tentarAutomatico(); }, 2 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Sync.tentarAutomatico(); });
  } catch (e) {
    $('#tela').innerHTML = `<div class="msg erro">Não foi possível abrir o banco de dados do aparelho: ${esc(e.message)}. Não use o modo anônimo/privado do navegador.</div>`;
  }
})();
