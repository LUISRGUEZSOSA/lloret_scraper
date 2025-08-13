// news-scraper.js (STEP 2)
// Objetivo: visitar HOME (o reutilizar step1_links.json), extraer enlaces internos
// y filtrar por patrones de "pinta de noticia" por dominio.
// Resultado: step3_candidates.json (por medio) + log de muestra.
// Sin términos ni fechas todavía.

const fs = require("fs");
const cheerio = require("cheerio");
const { default: pLimit } = require("p-limit");

// -------- Config --------
const USER_AGENT =
  process.env.USER_AGENT ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
const CONCURRENCY = Number(process.env.CONCURRENCY_SEEDS || 4);
const FETCH_TIMEOUT_MS = 20000;
const USE_STEP1 = process.env.USE_STEP1 === "1";
const STEP1_FILE = process.env.STEP1_FILE || "step1_links.json";
const OUT_FILE = process.env.OUT_FILE || "step6_candidates.json";

// -------- Seeds (HOME) --------
const seeds = [
  {
    name: "Diari de Girona",
    seed: "https://www.diaridegirona.cat/",
    allowedHosts: ["diaridegirona.cat", "www.diaridegirona.cat"],
    key: "diaridegirona.cat",
  },
  {
    name: "ACN",
    seed: "https://www.acn.cat/",
    allowedHosts: ["acn.cat", "www.acn.cat"],
    key: "acn.cat",
  },
  {
    name: "Lloret Gaceta",
    seed: "https://lloretgaceta.com/",
    allowedHosts: ["lloretgaceta.com", "www.lloretgaceta.com"],
    key: "lloretgaceta.com",
  },
  // Importante: llevar a 324 para ver noticias
  {
    name: "CCMA",
    seed: "https://www.ccma.cat/324/",
    allowedHosts: [
      "ccma.cat",
      "www.ccma.cat",
      "3cat.cat",
      "www.3cat.cat",
      "324.cat",
      "www.324.cat",
    ],
    key: "ccma.cat",
  },
  {
    name: "El Punt Avui",
    seed: "https://www.elpuntavui.cat/",
    allowedHosts: ["elpuntavui.cat", "www.elpuntavui.cat"],
    key: "elpuntavui.cat",
  },
  {
    name: "EFE",
    seed: "https://efe.com/",
    allowedHosts: ["efe.com", "www.efe.com"],
    key: "efe.com",
  },
  {
    name: "La Vanguardia",
    seed: "https://www.lavanguardia.com/",
    allowedHosts: ["lavanguardia.com", "www.lavanguardia.com"],
    key: "lavanguardia.com",
  },
  {
    name: "El Gerió",
    seed: "https://www.gerio.cat/",
    allowedHosts: ["gerio.cat", "www.gerio.cat"],
    key: "gerio.cat",
  },
];

// -------- Patrones “pinta de noticia” por dominio --------
// Ajustados a lo que ya muestras en tu step1.
const PATS = {
  // Diari de Girona: noticia con fecha, excluyendo opinion/agenda/galerías/vídeo y otros no-noticia
  "diaridegirona.cat":
    /^(?!https?:\/\/[^/]+\/(?:opinio|oci\/agenda|on-catalunya|dominical|gironadelicia|vida-i-estil|fotos|videos)\/).*\/\d{4}\/\d{2}\/\d{2}\/[^/?#]+-\d+\.html$/i,

  // ACN: cable en /new/<slug>/texts
  "acn.cat": /\/new\/[^/?#]+\/texts\/?$/i,

  // Lloret Gaceta (WordPress):
  //  - excluye taxonomías y páginas estáticas típicas
  //  - excluye archivos por año/mes/día sin slug
  //  - permite posts con fecha (/YYYY/MM/DD/slug/) o slug simple (/mi-articulo/)
  "lloretgaceta.com":
    /^\/(?!categoria\/|category\/|tag\/|etiqueta\/|author\/|wp-|page\/|feed\/|team\/|contacte\/|avis-legal\/|politica|comanda\/)(?!\d{4}\/\d{2}(?:\/\d{2})?\/?$)[^?#]+\/$/i,
  // CCMA 324 / 3cat
  "ccma.cat": /\/324\/[^/?#]+\/noticia\/\d+\/?$/i,

  // El Punt Avui: acepta también prefijo de edición (barcelona, girona, etc.)
  "elpuntavui.cat": /\/article\/[^/]+\/\d+-[^/?#]+\.html$/i,
  // EFE
  "efe.com": /\/\d{4}-\d{2}-\d{2}\/[^/?#]+\/?$/i,

  // La Vanguardia: restringe a secciones informativas (evita comprar/podcast/participacion/opinion/magazine/comer…)
  "lavanguardia.com":
    /\/(?:politica|internacional|vida|local|economia|dinero|sucesos|deportes|cultura|natural|ciencia|gente)\/\d{8}\/\d+\/[^/?#]+\.html$/i,

  // Gerió
  "gerio.cat": /\/noticia\/\d+\/[^/?#]+\/?$/i,
};

// -------- Helpers --------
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
    if (/^(?:mailto:|javascript:|#)/i.test(href)) return "";
    return new URL(href, base || "https://example.com/").href;
  } catch {
    return "";
  }
}
function hostname(u = "") {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}
function isInternal(url, allowedHosts) {
  const h = hostname(url);
  const canon = allowedHosts.map((x) => x.replace(/^www\./, "").toLowerCase());
  return canon.includes(h);
}
async function fetchText(url, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: {
        "user-agent": USER_AGENT,
        accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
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
function extractLinks(html, base) {
  const $ = cheerio.load(html);
  const out = new Set();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    const url = abs(base, href);
    if (url) out.add(simplify(url));
  });
  $("[data-url]").each((_, el) => {
    const url = abs(base, $(el).attr("data-url"));
    if (url) out.add(simplify(url));
  });
  return [...out];
}
function keepByPattern(u, key) {
  const rx = PATS[key];
  if (!rx) return false;
  // Caso lloretgaceta: probamos sobre la ruta (más robusto)
  if (key === "lloretgaceta.com") {
    const path = u.replace(/^https?:\/\/[^/]+\//i, "");
    return rx.test("/" + path.replace(/^\/+/, "")); // asegura slash inicial
  }
  return rx.test(u);
}

// -------- Term search helpers --------
const REQUIRE_TERMS = process.env.REQUIRE_TERMS === "1";
const TERMS_ENV = (process.env.TERMS || "")
  .split("|")
  .map((s) => s.trim())
  .filter(Boolean);

// lower + strip diacritics (accent-insensitive)
function normalizeText(s = "") {
  return s
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, ""); // quita los diacríticos
}

// Normalizamos todos los términos una sola vez
const TERMS_NORM = TERMS_ENV.map((t) => normalizeText(t));

// Devuelve el término que “encaja” primero o null
function findTermHit(haystackNorm = "") {
  return TERMS_NORM.find((t) => t && haystackNorm.includes(t)) || null;
}

// Extrae texto “buscable” (título, descripción y un trozo de cuerpo) + ruta URL
function extractSearchText($, url) {
  const pick = (sel) =>
    $(sel).first().attr("content") || $(sel).first().text() || "";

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

  // Cuerpo: priorizamos <article>, luego itemprop y, si no, <main>
  let body =
    $("article").text().trim() ||
    $('[itemprop="articleBody"]').text().trim() ||
    $("main").text().trim() ||
    "";
  if (body.length > 2000) body = body.slice(0, 2000);

  const urlPath = url
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/[\/._-]+/g, " ");

  const combined = [title, desc, body, urlPath].filter(Boolean).join(" • ");
  return normalizeText(combined);
}

// -------------------HELPERS DE -24H -----------------

const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS || 24);
const CONCURRENCY_ARTICLES = Number(process.env.CONCURRENCY_ARTICLES || 3);
const limitArticles = pLimit(CONCURRENCY_ARTICLES);

function firstTruthy(arr) {
  return arr.find(Boolean);
}

function parseISOish(v) {
  if (!v || typeof v !== "string") return NaN;
  const t = Date.parse(v.trim());
  return Number.isNaN(t) ? NaN : t;
}

function dateFromUrl(url, key) {
  // Dominio→regex para sacar YYYY-MM-DD (o YYYYMMDD) de la URL
  const map = {
    "efe.com": /\/(\d{4})-(\d{2})-(\d{2})\//,
    "lavanguardia.com": /\/(\d{8})\/\d+\//, // YYYYMMDD
    "diaridegirona.cat": /\/(\d{4})\/(\d{2})\/(\d{2})\//,
  };
  const rx = map[key];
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
  // 1) JSON-LD (schema.org Article)
  let dt = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const json = JSON.parse($(el).text());
      const nodes = Array.isArray(json) ? json : json["@graph"] || [json];
      for (const n of nodes) {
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

  // 2) Meta Open Graph / itemprop / name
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

  // 3) <time datetime="...">
  const tAttr = $("time[datetime]").attr("datetime");
  const t3 = parseISOish(tAttr);
  if (!Number.isNaN(t3)) return t3;

  return NaN;
}

function extractPublishedAt({ url, key, html, headers }) {
  const $ = cheerio.load(html);
  const fromHtml = extractDateFromHtml($);
  if (!Number.isNaN(fromHtml)) return { ts: fromHtml, source: "html" };

  // Fallback: Last-Modified
  const lm = headers?.["last-modified"] || headers?.["Last-Modified"];
  const tLM = parseISOish(lm);
  if (!Number.isNaN(tLM)) return { ts: tLM, source: "last-modified" };

  // Fallback: patrón de URL para dominios que lo llevan
  const tURL = dateFromUrl(url, key);
  if (!Number.isNaN(tURL)) return { ts: tURL, source: "url" };

  return { ts: NaN, source: "none" };
}

function isFresh(ts, maxHours = MAX_AGE_HOURS) {
  if (Number.isNaN(ts)) return false;
  const ageH = (Date.now() - ts) / 3600000;
  return ageH >= 0 && ageH <= maxHours;
}

async function keepRecentCandidates(seedDef, candidates) {
  const out = [];
  let kept = 0,
    dropped = 0;

  await Promise.all(
    candidates.map((u) =>
      limitArticles(async () => {
        const res = await fetchText(u);
        if (!res.ok) {
          dropped++;
          return;
        }

        // 1) Fecha (lo que ya hacías)
        const { ts, source } = extractPublishedAt({
          url: res.url,
          key: seedDef.key,
          html: res.body,
          headers: res.headers,
        });
        if (!isFresh(ts)) {
          dropped++;
          console.log(`  ✗ old/unknown (${source})  ${u}`);
          return;
        }

        // 2) (Nuevo) Filtrado por términos si está habilitado
        if (REQUIRE_TERMS && TERMS_NORM.length > 0) {
          const $ = cheerio.load(res.body);
          const textNorm = extractSearchText($, res.url);
          const hit = findTermHit(textNorm);
          if (!hit) {
            dropped++;
            console.log(`  ✗ no-term  ${u}`);
            return;
          }
          kept++;
          out.push(u);
          console.log(`  ✓ <24h (${source}) + term="${hit}"  ${u}`);
        } else {
          // Si no se exige término, conserva por ser reciente
          kept++;
          out.push(u);
          console.log(`  ✓ <24h (${source})  ${u}`);
        }
      })
    )
  );

  console.log(
    `  -> recientes (y términos si aplica) = ${kept} / descartadas=${dropped}`
  );
  return out;
}

//------------------------------------

// -------- Main --------
async function main() {
  const limit = pLimit(CONCURRENCY);
  const result = {};

  if (USE_STEP1 && fs.existsSync(STEP1_FILE)) {
    // Reutiliza enlaces de step1_links.json
    const dump = JSON.parse(fs.readFileSync(STEP1_FILE, "utf8"));
    for (const s of seeds) {
      const block = dump[s.name];
      const links = Array.isArray(block?.internal_links)
        ? block.internal_links
        : [];
      const internal = links.filter((u) => isInternal(u, s.allowedHosts));
      const candidates = internal.filter((u) => keepByPattern(u, s.key));
      const recent = await keepRecentCandidates(s, [...new Set(candidates)]);

      result[s.name] = {
        seed: s.seed,
        key: s.key,
        total_internal: internal.length,
        candidates: recent,
      };

      console.log(
        `[${s.name}] filtrado por <${MAX_AGE_HOURS}h -> ${recent.length} candidatos`
      );
      for (const u of candidates.slice(0, 10)) console.log(`  - ${u}`);
    }
  } else {
    // Descarga HOME y filtra
    await Promise.all(
      seeds.map((s) =>
        limit(async () => {
          const res = await fetchText(s.seed);
          const internal = res.ok
            ? extractLinks(res.body, res.url).filter((u) =>
                isInternal(u, s.allowedHosts)
              )
            : [];
          const candidates = internal.filter((u) => keepByPattern(u, s.key));
          result[s.name] = {
            seed: s.seed,
            key: s.key,
            status: res.status,
            final_url: res.url,
            total_internal: internal.length,
            candidates: [...new Set(candidates)],
          };
          console.log(
            `\n[${s.name}] status=${res.status} internos=${internal.length} -> candidatos=${candidates.length}`
          );
          for (const u of candidates.slice(0, 10)) console.log(`  - ${u}`);
        })
      )
    );
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2), "utf8");
  console.log(`\nGuardado: ${OUT_FILE}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
