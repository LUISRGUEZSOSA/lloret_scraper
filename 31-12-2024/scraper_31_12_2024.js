// news-scraper-2024-12-31.js
// Busca SOLO noticias del 31/12/2024 (zona horaria Europe/Madrid) en:
// - Sitios locales (incluye Nova Ràdio Lloret, Canal Ajuntament, etc.)
// - TODO Internet vía DuckDuckGo HTML (sin APIs)
// Valida: pinta de noticia + términos + fecha exacta del día.
// Salida: links_2024-12-31.json + links_2024-12-31.tsv

"use strict";

const fs = require("fs");
const cheerio = require("cheerio");
const { default: pLimit } = require("p-limit");

// ----------------- CONFIG -----------------
const CONFIG = {
  USER_AGENT:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
  FETCH_TIMEOUT_MS: 20000,

  // Fecha anclada: TODO del 31/12/2024 (CET)
  ANCHOR_TZ: "Europe/Madrid",
  ANCHOR_YMD: "2024-12-31", // compare as YYYY-MM-DD
  // También comprobamos ventana de 24h por seguridad:
  ANCHOR_NOW_ISO: "2024-12-31T23:59:59+01:00",
  MAX_AGE_HOURS: 24,

  // Términos (normalizados, sin tildes)
  TERMS: "lloret de mar|lloret|adria lamelas|adria lamelas|adrià lamelas",

  // Concurrencia
  CONCURRENCY_FETCH: 5,

  // Salidas
  OUT_JSON: "links_2024-12-31.json",
  OUT_TSV: "links_2024-12-31.tsv",

  // Búsqueda global DuckDuckGo HTML
  GLOBAL_SEARCH_ENABLED: true,
  GLOBAL_SEARCH_MAX_RESULTS_PER_QUERY: 30,

  // Queries globales (mezcla cast/cat; fuerza el día)
  GLOBAL_QUERIES: [
    `"Lloret de Mar" "31 diciembre 2024"`,
    `"Lloret" "31 diciembre 2024"`,
    `"Lloret de Mar" "31 de desembre 2024"`,
    `"Lloret" "31 de desembre 2024"`,
    `"Adrià Lamelas" "31 de desembre 2024"`,
    `"Adria Lamelas" "31 diciembre 2024"`,
  ],
};

// ----------------- FUENTES -----------------
// Para cada dominio añadimos “entryPoints” de archivo (si existen) y queries por sitio.
// NOTA: estos entryPoints están basados en páginas reales de archivo/etiqueta o listados
// del propio medio (más robustos para fechas pasadas).
const SOURCES = [
  {
    name: "Nova Ràdio Lloret",
    key: "novaradiolloret.org",
    allowedHosts: ["novaradiolloret.org", "www.novaradiolloret.org"],
    entryPoints: [
      // Etiqueta anual 2024 con posts del 31/12 (confirmado)
      "https://www.novaradiolloret.org/tag/2024/",
    ], // :contentReference[oaicite:1]{index=1}
    siteQueries: [
      `site:novaradiolloret.org "31 de desembre 2024"`,
      `site:novaradiolloret.org "31 Desembre 2024"`,
      `site:novaradiolloret.org Lloret "31 de desembre"`,
    ],
  },
  {
    name: "Canal Ajuntament",
    key: "canalajuntament.cat",
    allowedHosts: ["canalajuntament.cat", "www.canalajuntament.cat"],
    entryPoints: [
      // Listado de blog por comarques/paginación donde aparece el 31/12/2024
      "https://www.canalajuntament.cat/blog.php?newlang=ca", // listado; se combinará con búsqueda por sitio
    ],
    siteQueries: [
      `site:canalajuntament.cat "31 Desembre 2024"`,
      `site:canalajuntament.cat Lloret "31 Desembre 2024"`,
      `site:canalajuntament.cat articles "31 Desembre 2024"`,
    ],
  },
  {
    name: "Diari de Girona",
    key: "diaridegirona.cat",
    allowedHosts: ["diaridegirona.cat", "www.diaridegirona.cat"],
    entryPoints: [
      // secciones locales; el filtrado por fecha hará el resto
      "https://www.diaridegirona.cat/selva/",
    ],
    siteQueries: [
      `site:diaridegirona.cat/selva "31 de desembre 2024" Lloret`,
      `site:diaridegirona.cat "31/12/2024" Lloret`,
      `site:diaridegirona.cat Lloret "31 de desembre"`,
    ],
  },
  {
    name: "Gerió",
    key: "gerio.cat",
    allowedHosts: ["gerio.cat", "www.gerio.cat"],
    entryPoints: ["https://www.gerio.cat/"],
    siteQueries: [
      `site:gerio.cat Lloret "31 de desembre 2024"`,
      `site:gerio.cat Lloret "31/12/2024"`,
    ],
  },
  {
    name: "ACN",
    key: "acn.cat",
    allowedHosts: ["acn.cat", "www.acn.cat"],
    entryPoints: ["https://www.acn.cat/"],
    siteQueries: [
      `site:acn.cat Lloret "31 de desembre 2024"`,
      `site:acn.cat/noticia "31 de desembre 2024" Lloret`,
    ],
  },
  {
    name: "CCMA/324",
    key: "ccma.cat",
    allowedHosts: [
      "ccma.cat",
      "3cat.cat",
      "324.cat",
      "www.ccma.cat",
      "www.3cat.cat",
      "www.324.cat",
    ],
    entryPoints: ["https://www.ccma.cat/324/"],
    siteQueries: [
      `site:ccma.cat/324 Lloret "31 de desembre 2024"`,
      `site:3cat.cat/324 Lloret "31 de desembre 2024"`,
    ],
  },
  {
    name: "El Punt Avui",
    key: "elpuntavui.cat",
    allowedHosts: ["elpuntavui.cat", "www.elpuntavui.cat"],
    entryPoints: ["https://www.elpuntavui.cat/"],
    siteQueries: [
      `site:elpuntavui.cat Lloret "31 de desembre 2024"`,
      `site:elpuntavui.cat "31/12/2024" Lloret`,
    ],
  },
  {
    name: "EFE",
    key: "efe.com",
    allowedHosts: ["efe.com", "www.efe.com"],
    entryPoints: ["https://efe.com/"],
    siteQueries: [
      `site:efe.com Lloret "2024-12-31"`,
      `site:efe.com Lloret "31 de diciembre de 2024"`,
    ],
  },
  {
    name: "La Vanguardia",
    key: "lavanguardia.com",
    allowedHosts: ["lavanguardia.com", "www.lavanguardia.com"],
    entryPoints: ["https://www.lavanguardia.com/"],
    siteQueries: [
      `site:lavanguardia.com Lloret 20241231`,
      `site:lavanguardia.com Lloret "31/12/2024"`,
    ],
  },
  {
    name: "Lloret Gaceta",
    key: "lloretgaceta.com",
    allowedHosts: ["lloretgaceta.com", "www.lloretgaceta.com"],
    entryPoints: ["https://lloretgaceta.com/"],
    siteQueries: [
      `site:lloretgaceta.com "31 de diciembre de 2024"`,
      `site:lloretgaceta.com Lloret "31/12/2024"`,
    ],
  },
  {
    name: "MSN (España)",
    key: "msn.com",
    allowedHosts: ["msn.com", "www.msn.com"],
    entryPoints: [],
    siteQueries: [
      `site:msn.com/es-es "Lloret de Mar" "31/12/2024"`,
      `site:msn.com/es-es viajes noticias "Lloret de Mar" "31 diciembre 2024"`,
    ],
  },
];

// ----------------- PATRONES “NOTICIA” -----------------
const PATS = {
  "diaridegirona.cat":
    /^(?!https?:\/\/[^/]+\/(?:opinio|oci\/agenda|on-catalunya|dominical|gironadelicia|vida-i-estil|fotos|videos)\/).*\/\d{4}\/\d{2}\/\d{2}\/[^/?#]+-\d+\.html$/i,
  "acn.cat":
    /(\/new\/[^/?#]+\/(?:texts|fotos|videos|audios)\/?$|\/noticia\/\d+\/[^/?#]+\/?$)/i,
  "lloretgaceta.com":
    /^\/(?!categoria\/|category\/|tag\/|etiqueta\/|author\/|wp-|page\/|feed\/|team\/|contacte\/|avis-legal\/|politica|comanda\/)(?!\d{4}\/\d{2}(?:\/\d{2})?\/?$)[^?#]+\/$/i,
  "ccma.cat": /\/324\/[^/?#]+\/noticia\/\d+\/?$/i,
  "elpuntavui.cat": /\/article\/[^/]+\/\d+-[^/?#]+\.html$/i,
  "efe.com": /\/\d{4}-\d{2}-\d{2}\/[^/?#]+\/?$/i,
  "lavanguardia.com":
    /\/(?:politica|internacional|vida|local|economia|dinero|sucesos|deportes|cultura|natural|ciencia|gente)\/\d{8}\/\d+\/[^/?#]+\.html$/i,
  "gerio.cat": /\/noticia\/\d+\/[^/?#]+\/?$/i,
  "novaradiolloret.org":
    /^\/(?!categoria\/|category\/|tag\/|etiqueta\/|author\/|wp-|page\/|feed\/|a-la-carta\/|link-a-la-bio)(?!\d{4}\/\d{2}(?:\/\d{2})?\/?$)[^?#]+\/$/i,
  "msn.com":
    /^https?:\/\/(?:www\.)?msn\.com\/es-es\/(?:viajes\/)?noticias\/[^?#]+\/ar-[A-Za-z0-9]+(?:\?.*)?$/i,
  "canalajuntament.cat":
    /^https?:\/\/(?:www\.)?canalajuntament\.cat\/ca\/(?:articles|noticies)\/[a-z0-9-]+-\d+\/?$/i,
};

// ----------------- HELPERS -----------------
const TERMS_NORM = CONFIG.TERMS.split("|")
  .map((s) => s.trim())
  .filter(Boolean)
  .map(normalize);

function normalize(s = "") {
  return s
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}
function termHit(hay = "") {
  const h = normalize(hay);
  return TERMS_NORM.find((t) => t && h.includes(t)) || null;
}

function simplify(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    u.search = "";
    return u.toString();
  } catch {
    return url;
  }
}
function abs(base, href) {
  try {
    if (!href) return "";
    if (/^(?:mailto:|javascript:|about:|#)/i.test(href)) return "";
    return new URL(href, base || "https://example.com/").href;
  } catch {
    return "";
  }
}
function host(u = "") {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}
function keepByPattern(u) {
  const k = host(u);
  const rx = PATS[k];
  if (!rx) return true; // si no hay patrón, no bloqueamos
  if (k === "lloretgaceta.com" || k === "novaradiolloret.org") {
    const path = u.replace(/^https?:\/\/[^/]+/i, "");
    return rx.test(path);
  }
  return rx.test(u);
}
function looksLikeArticle($) {
  if ($("article").length) return true;
  const og = $('meta[property="og:type"]').attr("content") || "";
  if (/article|news/i.test(og)) return true;
  const ld = $('script[type="application/ld+json"]').text() || "";
  if (/NewsArticle|Article/i.test(ld)) return true;
  return false;
}

const ANCHOR_NOW = new Date(CONFIG.ANCHOR_NOW_ISO).getTime();
function parseISOish(v) {
  if (!v || typeof v !== "string") return NaN;
  const t = Date.parse(v.trim());
  return Number.isNaN(t) ? NaN : t;
}
function dateFromUrl(url) {
  const k = host(url);
  const map = {
    "efe.com": /\/(\d{4})-(\d{2})-(\d{2})\//,
    "lavanguardia.com": /\/(\d{8})\/\d+\//, // YYYYMMDD
    "diaridegirona.cat": /\/(\d{4})\/(\d{2})\/(\d{2})\//,
  };
  const rx = map[k];
  if (!rx) return NaN;
  const m = url.match(rx);
  if (!m) return NaN;
  if (m[1] && m[2] && m[3])
    return Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  if (m[1] && m[1].length === 8) {
    const y = m[1].slice(0, 4),
      mo = m[1].slice(4, 6),
      d = m[1].slice(6, 8);
    return Date.parse(`${y}-${mo}-${d}T00:00:00Z`);
  }
  return NaN;
}
function extractDateFromHtml($) {
  // JSON-LD
  let dt = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).text());
      const arr = Array.isArray(json) ? json : json["@graph"] || [json];
      for (const n of arr) {
        const cand = n?.datePublished || n?.dateModified || n?.dateCreated;
        const t = parseISOish(cand);
        if (!Number.isNaN(t)) {
          dt = t;
          return false;
        }
      }
    } catch {}
  });
  if (dt) return dt;

  // Metas
  const metas = [
    'meta[property="article:published_time"]',
    'meta[property="og:published_time"]',
    'meta[name="article:published_time"]',
    'meta[itemprop="datePublished"]',
    'meta[name="date"]',
    'meta[property="article:modified_time"]',
    'meta[itemprop="dateModified"]',
  ];
  for (const sel of metas) {
    const v = $(sel).attr("content");
    const t = parseISOish(v);
    if (!Number.isNaN(t)) return t;
  }

  // <time datetime="">
  const tAttr = $("time[datetime]").attr("datetime");
  const t3 = parseISOish(tAttr);
  if (!Number.isNaN(t3)) return t3;

  return NaN;
}
function extractPublishedAt({ url, html, headers }) {
  const $ = cheerio.load(html);
  const fromHtml = extractDateFromHtml($);
  if (!Number.isNaN(fromHtml)) return { ts: fromHtml, source: "html" };
  // Last-Modified
  const lm = headers?.["last-modified"] || headers?.["Last-Modified"];
  const tLM = parseISOish(lm);
  if (!Number.isNaN(tLM)) return { ts: tLM, source: "last-modified" };
  // URL
  const tURL = dateFromUrl(url);
  if (!Number.isNaN(tURL)) return { ts: tURL, source: "url" };
  return { ts: NaN, source: "none" };
}
function sameDayEuropeMadrid(ts) {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: CONFIG.ANCHOR_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const ymd = fmt.format(new Date(ts)); // YYYY-MM-DD
    return ymd === CONFIG.ANCHOR_YMD;
  } catch {
    return false;
  }
}
function isFresh(ts) {
  if (Number.isNaN(ts)) return false;
  const ageH = (ANCHOR_NOW - ts) / 3600000;
  return ageH >= 0 && ageH <= CONFIG.MAX_AGE_HOURS;
}
function extractSearchText($, url) {
  const title =
    $('meta[property="og:title"]').attr("content") ||
    $('meta[name="og:title"]').attr("content") ||
    $('meta[name="twitter:title"]').attr("content") ||
    $("title").text() ||
    $("h1").first().text() ||
    "";
  const desc =
    $('meta[property="og:description"]').attr("content") ||
    $('meta[name="description"]').attr("content") ||
    $('meta[name="twitter:description"]').attr("content") ||
    "";
  let body =
    $("article").text().trim() ||
    $('[itemprop="articleBody"]').text().trim() ||
    $("main").text().trim() ||
    "";
  if (body.length > 2000) body = body.slice(0, 2000);
  const urlPath = url
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/[\/._-]+/g, " ");
  return [title, desc, body, urlPath].filter(Boolean).join(" • ");
}

// ----------------- NETWORK -----------------
async function fetchText(url, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), CONFIG.FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: {
        "user-agent": CONFIG.USER_AGENT,
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "es-ES,ca-ES;q=0.9,en;q=0.8",
        ...headers,
      },
      signal: ctrl.signal,
    });
    const body = await res.text();
    return {
      ok: res.ok && body.length > 0,
      status: res.status,
      url: res.url,
      headers: Object.fromEntries(res.headers),
      body,
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      url,
      headers: {},
      body: "",
      error: { name: e.name, message: e.message },
    };
  } finally {
    clearTimeout(t);
  }
}

async function ddgSearch(query, maxResults = 30) {
  const url = `https://duckduckgo.com/html/?q=${encodeURIComponent(
    query
  )}&kl=es-es`;
  const res = await fetchText(url, { referer: "https://duckduckgo.com/" });
  if (!res.ok) return [];
  const $ = cheerio.load(res.body);
  const out = new Set();
  $("a.result__a").each((_, el) => {
    const href = $(el).attr("href");
    if (href && /^https?:\/\//i.test(href)) out.add(simplify(href));
  });
  return [...out].slice(0, maxResults);
}

// ----------------- VALIDACIÓN -----------------
function validateDateAndTerms(url, html, headers) {
  const { ts } = extractPublishedAt({ url, html, headers });
  if (Number.isNaN(ts)) return { ok: false, reason: "no-date" };
  if (!sameDayEuropeMadrid(ts)) return { ok: false, reason: "not-31-12-2024" };
  if (!isFresh(ts)) return { ok: false, reason: "older-than-24h" };
  const $ = cheerio.load(html);
  const txt = extractSearchText($, url);
  const hit = termHit(txt);
  if (!hit) return { ok: false, reason: "no-term" };
  if (!looksLikeArticle($)) return { ok: false, reason: "not-article" };
  return { ok: true };
}

// ----------------- PIPELINE -----------------
async function collectFromEntryPoints(entryPoints) {
  const out = new Set();
  const limit = pLimit(CONFIG.CONCURRENCY_FETCH);
  await Promise.all(
    entryPoints.map((u) =>
      limit(async () => {
        const res = await fetchText(u);
        if (!res.ok) return;
        const $ = cheerio.load(res.body);
        $("a[href]").each((_, el) => {
          const href = $(el).attr("href");
          const absUrl = abs(res.url, href);
          if (absUrl) out.add(simplify(absUrl));
        });
      })
    )
  );
  return [...out];
}

async function collectFromSiteQueries(siteQueries) {
  let all = [];
  for (const q of siteQueries) {
    const hits = await ddgSearch(q, CONFIG.GLOBAL_SEARCH_MAX_RESULTS_PER_QUERY);
    all.push(...hits);
  }
  return [...new Set(all)];
}

async function collectGlobal() {
  if (!CONFIG.GLOBAL_SEARCH_ENABLED) return [];
  let all = [];
  for (const q of CONFIG.GLOBAL_QUERIES) {
    const hits = await ddgSearch(q, CONFIG.GLOBAL_SEARCH_MAX_RESULTS_PER_QUERY);
    all.push(...hits);
  }
  return [...new Set(all)];
}

// ----------------- MAIN -----------------
async function main() {
  const limit = pLimit(CONFIG.CONCURRENCY_FETCH);
  const resultsBySource = {};
  const allFinal = new Set();

  // 1) Por cada fuente: entryPoints + siteQueries
  for (const src of SOURCES) {
    const { name, key, allowedHosts, entryPoints = [], siteQueries = [] } = src;

    // Recolecta candidatos
    const fromIndex = await collectFromEntryPoints(entryPoints);
    const fromQueries = await collectFromSiteQueries(siteQueries);
    // Filtra por dominio permitido y patrón “noticia”
    const prelim = [...new Set([...fromIndex, ...fromQueries])]
      .filter((u) => {
        const h = host(u);
        return allowedHosts
          .map((x) => x.replace(/^www\./, "").toLowerCase())
          .includes(h);
      })
      .filter(keepByPattern);

    // Valida
    const kept = [];
    await Promise.all(
      prelim.map((u) =>
        limit(async () => {
          const res = await fetchText(u);
          if (!res.ok) return;
          const val = validateDateAndTerms(res.url, res.body, res.headers);
          if (val.ok) {
            kept.push(res.url);
            allFinal.add(res.url);
          }
        })
      )
    );

    resultsBySource[name] = kept;
  }

  // 2) Global (Internet completo)
  const globalRaw = await collectGlobal();
  const globalPre = globalRaw.filter(keepByPattern);
  const globalKept = [];
  await Promise.all(
    globalPre.map((u) =>
      limit(async () => {
        const res = await fetchText(u);
        if (!res.ok) return;
        const val = validateDateAndTerms(res.url, res.body, res.headers);
        if (val.ok) {
          globalKept.push(res.url);
          allFinal.add(res.url);
        }
      })
    )
  );

  // 3) Construye JSON final: por fuente + global + agregado
  const out = {
    date: CONFIG.ANCHOR_YMD,
    timezone: CONFIG.ANCHOR_TZ,
    by_source: resultsBySource,
    global_search: globalKept,
    all_links: [...allFinal],
  };

  fs.writeFileSync(CONFIG.OUT_JSON, JSON.stringify(out, null, 2), "utf8");

  // 4) TSV con una URL por línea (fácil para Sheets/grep)
  const tsv = ["FUENTE\tURL"].concat(
    Object.entries(resultsBySource)
      .flatMap(([src, arr]) => arr.map((u) => `${src}\t${u}`))
      .concat(globalKept.map((u) => `GLOBAL\t${u}`))
  );
  fs.writeFileSync(CONFIG.OUT_TSV, tsv.join("\n"), "utf8");

  console.log(`OK\n- JSON: ${CONFIG.OUT_JSON}\n- TSV:  ${CONFIG.OUT_TSV}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
