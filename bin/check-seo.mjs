#!/usr/bin/env node
/* ---------------------------------------------------------------------------
   check-seo.mjs — runs over dist/ after every build, forever, not once at
   migration. Five seconds. A missing title caught here beats a seven-minute
   Lighthouse run nobody waits for.

   The JSON.parse of every ld+json block is the whole point of the structured
   data half. Checking that a <script type="application/ld+json"> tag *exists*
   is a check that passes happily on a block Google has been discarding for
   years — one stray newline inside a JSON string literal and the entire block,
   every node in it, is thrown away with no error reported anywhere.
   --------------------------------------------------------------------------- */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/* The Cloudflare adapter puts the static output under dist/client; a plain
   static build puts it at dist/. robots.txt and the sitemap live at the root
   of whichever one it is. */
const distRoot = join(root, 'dist');
const dist = existsSync(join(distRoot, 'client')) ? join(distRoot, 'client') : distRoot;

if (!existsSync(dist)) {
  console.error('SEO LINT: no dist/ — run `astro build` first.');
  process.exit(1);
}

const walk = (d) =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : n.endsWith('.html') ? [p] : [];
  });

/* Attribute values arrive HTML-escaped: "Brian&#39;s Masonry" is 18 characters
   in the source and 15 in a search result. Decode before measuring anything, or
   every apostrophe on the site costs a phantom four characters — and a regex
   character class that excludes `'` silently stops matching at the entity. */
const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');

const attr = (html, re) => {
  const m = html.match(re);
  return m ? decode(m[1]).trim() : null;
};

const SITE = 'https://briansmasonry.net';

/* Pixel size from a PNG IHDR or a JPEG SOF marker; null for anything else. */
const imageSize = (b) => {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
};

const TITLE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const DESC = /<meta[^>]+name="description"[^>]+content="([^"]*)"/i;
const CANON = /<link[^>]+rel="canonical"[^>]+href="([^"]*)"/i;
const meta = (name, kind = 'property') =>
  new RegExp(`<meta[^>]+${kind}="${name.replace(/[:]/g, '[:]')}"[^>]+content="([^"]*)"`, 'i');

/* Presence-and-shape checks. Length bounds are handled separately, on decoded
   text, so a failure can say what the actual length was. */
const need = {
  'og:title': { re: meta('og:title'), test: (v) => !!v },
  'og:description': { re: meta('og:description'), test: (v) => !!v },
  'og:image': { re: meta('og:image'), test: (v) => /^https?:\/\//.test(v ?? '') },
  'og:url': { re: meta('og:url'), test: (v) => /^https:\/\//.test(v ?? '') },
  'twitter:card': { re: meta('twitter:card', 'name'), test: (v) => !!v },
  'twitter:image': { re: meta('twitter:image', 'name'), test: (v) => /^https?:\/\//.test(v ?? '') },
};

const fails = [];
const warns = [];
let pages = 0;
let ldBlocks = 0;
let alt = 0;
let decorative = 0;
let noalt = 0;
let h1Total = 0;

const canonicals = new Set();
const titles = new Map();
const descriptions = new Map();

for (const f of walk(dist)) {
  const html = readFileSync(f, 'utf8');
  pages++;
  const rel = f.slice(dist.length + 1).split(sep).join('/');

  for (const [k, { re, test }] of Object.entries(need)) {
    if (!test(attr(html, re))) fails.push([rel, `missing or malformed ${k}`]);
  }

  const title = attr(html, TITLE);
  if (!title) fails.push([rel, 'no <title>']);
  else if (title.length < 10 || title.length > 60)
    fails.push([rel, `title is ${title.length} chars, wanted 10-60 — "${title}"`]);

  const desc = attr(html, DESC);
  if (!desc) fails.push([rel, 'no meta description']);
  else if (desc.length < 50 || desc.length > 160)
    fails.push([rel, `description is ${desc.length} chars, wanted 50-160`]);

  /* Exactly one H1 per page. The old homepage had zero — every heading on it
     was an <h2>, including the one that says what the business does. */
  const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  h1Total += h1s.length;
  if (h1s.length === 0) fails.push([rel, 'no <h1>']);
  if (h1s.length > 1) fails.push([rel, `${h1s.length} <h1> elements, expected exactly 1`]);

  /* Canonical must be self-referential and trailing-slash, matching the old
     site's addresses and this build's sitemap. */
  const canon = attr(html, CANON);
  if (!canon || !/^https:\/\//.test(canon)) {
    fails.push([rel, 'missing or non-absolute canonical']);
  } else {
    if (!canon.endsWith('/')) fails.push([rel, `canonical has no trailing slash — ${canon}`]);
    if (canonicals.has(canon)) fails.push([rel, `duplicate canonical — ${canon}`]);
    canonicals.add(canon);
    /* A share card that points somewhere other than the canonical splits
       likes and shares between two addresses. */
    const ogUrl = attr(html, meta('og:url'));
    if (ogUrl && ogUrl !== canon) fails.push([rel, `og:url ${ogUrl} does not match canonical ${canon}`]);
  }

  /* og:image dimensions, when given, must come as a numeric pair. */
  const ogW = attr(html, meta('og:image:width'));
  const ogH = attr(html, meta('og:image:height'));
  if ((ogW || ogH) && !(/^\d+$/.test(ogW ?? '') && /^\d+$/.test(ogH ?? '')))
    fails.push([rel, `og:image:width/height must both be whole numbers — got ${ogW} x ${ogH}`]);

  /* A share image served from this build must declare its size, and the size
     must be the file's real one. Read from the JPEG/PNG header in dist/, so a
     hand-typed width/height (seo.config.ts defaultOgImageSize) cannot drift
     from the picture it describes. */
  const ogImg = attr(html, meta('og:image'));
  if (ogImg?.startsWith(`${SITE}/`)) {
    const file = join(dist, decodeURIComponent(ogImg.slice(SITE.length + 1)));
    const size = existsSync(file) ? imageSize(readFileSync(file)) : null;
    if (!size) fails.push([rel, `og:image ${ogImg} — no such JPEG/PNG in this build`]);
    else if (ogW !== String(size.w) || ogH !== String(size.h))
      fails.push([rel, `og:image:width/height ${ogW} x ${ogH} — the file is ${size.w} x ${size.h}`]);
  }

  /* Duplicate titles and descriptions across pages are the classic thin-site
     signal. Report the collision, name both pages. */
  if (title) {
    if (titles.has(title)) fails.push([rel, `title duplicates ${titles.get(title)} — "${title}"`]);
    else titles.set(title, rel);
  }
  if (desc) {
    if (descriptions.has(desc)) fails.push([rel, `description duplicates ${descriptions.get(desc)}`]);
    else descriptions.set(desc, rel);
  }

  const blocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)];
  if (!blocks.length) fails.push([rel, 'no JSON-LD']);
  for (const b of blocks) {
    ldBlocks++;
    try {
      const parsed = JSON.parse(b[1]);
      const nodes = parsed['@graph'] ?? [parsed];
      for (const n of nodes) {
        if (!n['@type']) fails.push([rel, 'JSON-LD node with no @type']);
      }
      /* A {"@id": ...} pointer is only as good as the node it points at. Every
         reference must resolve to a node defined in the same block, or a
         parser that reads the block on its own sees a dangling link. */
      const ids = new Set(nodes.map((n) => n['@id']).filter(Boolean));
      const refs = [];
      const walk = (v) => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (v && typeof v === 'object') {
          const keys = Object.keys(v);
          if (keys.length === 1 && keys[0] === '@id') refs.push(v['@id']);
          else keys.forEach((k) => walk(v[k]));
        }
      };
      nodes.forEach((n) => Object.entries(n).forEach(([k, v]) => k !== '@id' && walk(v)));
      for (const r of refs) {
        if (!ids.has(r)) fails.push([rel, `JSON-LD references ${r}, which is not defined in the same block`]);
      }
    } catch (e) {
      fails.push([rel, `JSON-LD does not parse — ${e.message}`]);
    }
  }

  /* Three kinds of <img>, not two. Astro renders alt="" as a bare `alt`
     attribute (valid HTML, identical meaning), so the old test — "has a
     non-empty alt value" — counted every decorative hero slide as missing its
     alt and the lint warned about four images that were correct. Now:
       alt="text"          described
       alt / alt=""        decorative, deliberately silent to screen readers
       no alt attribute    a failure — the screen reader reads the file name,
                           and Google gets no description of the image */
  for (const img of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = img[0];
    if (/\salt\s*=\s*(["'])(?!\1)[\s\S]*?\1/i.test(tag) && !/\salt\s*=\s*(["'])\s*\1/i.test(tag)) alt++;
    else if (/\salt(?=[\s>\/=])/i.test(tag)) decorative++;
    else {
      noalt++;
      const src = (tag.match(/\ssrc\s*=\s*["']([^"']+)["']/i) ?? [])[1] ?? '(no src)';
      fails.push([rel, `<img> has no alt attribute — ${src}`]);
    }
    /* A file slug ("chimney-new", "trowel-1") is not alt text: a screen reader
       reads it aloud and image search learns nothing from it. Lowercase,
       hyphen-joined, no spaces is the shape WordPress leaves behind. */
    const a = img[0].match(/\salt\s*=\s*"([^"]*)"/i)?.[1];
    if (a && /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(a))
      fails.push([rel, `<img> alt looks like a filename — "${a}"`]);
  }

  /* A link whose only content is a decorative image has no accessible name:
     a screen reader announces it as "link" and nothing else, and the target
     gets no anchor text. Either the image needs alt text or the link needs an
     aria-label. */
  for (const a of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const [, attrs, inner] = a;
    if (!/<img\b/i.test(inner) || /\saria-label(ledby)?\s*=/i.test(attrs)) continue;
    const text = inner.replace(/<img\b[^>]*>/gi, '').replace(/<[^>]+>/g, '').trim();
    const imgAlts = [...inner.matchAll(/<img\b[^>]*>/gi)].map((m) => (m[0].match(/\salt\s*=\s*["']([^"']*)["']/i) ?? [])[1] ?? '');
    if (!text && !imgAlts.some((v) => v.trim())) {
      const href = (attrs.match(/\shref\s*=\s*["']([^"']*)["']/i) ?? [])[1] ?? '(no href)';
      fails.push([rel, `link to ${href} contains only a decorative image — no accessible name`]);
    }
  }

  /* Every click-to-call link must carry the country code and the business's
     one number, written one way. The header and thank-you page once used a
     bare tel:4162444113 while the footer used the +1 form, so the same page
     offered two different dial strings for one number. */
  const tels = new Set([...html.matchAll(/href\s*=\s*["'](tel:[^"']*)["']/gi)].map((m) => m[1]));
  for (const t of tels) {
    if (!/^tel:\+/.test(t)) fails.push([rel, `tel: link without +country code — ${t}`]);
  }
  if (tels.size > 1) fails.push([rel, `${tels.size} different tel: hrefs on one page — ${[...tels].join(', ')}`]);
}

/* The sitemap must exist and must list only addresses this build produced. */
const sitemapIndex = join(dist, 'sitemap-index.xml');
let sitemapUrls = [];
if (!existsSync(sitemapIndex)) {
  fails.push(['sitemap-index.xml', 'not generated']);
} else {
  for (const f of readdirSync(dist).filter((n) => /^sitemap-\d+\.xml$/.test(n))) {
    const xml = readFileSync(join(dist, f), 'utf8');
    sitemapUrls.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
    /* A lastmod stamped at build time claims every page changed on every
       deploy, which teaches crawlers to ignore the field. None is emitted
       (astro.config.mjs); if one comes back it must be a real edit date,
       i.e. not today's build date on every entry. */
    const mods = [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1].slice(0, 10));
    const today = new Date().toISOString().slice(0, 10);
    if (mods.length > 1 && mods.every((d) => d === today))
      fails.push([f, `every <lastmod> is the build date (${today}) — a build-time stamp, not an edit date`]);
  }
  for (const u of sitemapUrls) {
    if (!canonicals.has(u)) fails.push(['sitemap', `lists ${u}, which no page canonicalises to`]);
  }
  /* A noindexed address in the sitemap is a contradictory instruction. */
  for (const u of sitemapUrls) {
    const p = u.replace('https://briansmasonry.net', '');
    const file = join(dist, p === '/' ? 'index.html' : join(p, 'index.html'));
    if (existsSync(file) && /<meta[^>]+name=["']robots["'][^>]+noindex/i.test(readFileSync(file, 'utf8')))
      fails.push(['sitemap', `lists ${u}, which is noindexed`]);
  }
}

/* Internal links must land. Every same-site <a href> — relative, or absolute
   on https://briansmasonry.net — has to resolve to a page or file this build
   produced (or an on-demand route under /api/ or /admin/), and any #fragment
   has to match an id on the target page. The header and footer repeat their
   links on every page and the nav uses /#About and /#Services jump links, so
   one renamed section id or retired page breaks a link on all six pages at
   once, and nothing else here would notice. Image hosts and other origins are
   out of scope: they are not built here. */
const pageIds = new Map();
const pageLinks = [];
for (const f of walk(dist)) {
  const rel = f.slice(dist.length + 1).split(sep).join('/');
  const path = '/' + rel.replace(/index\.html$/, '');
  const html = readFileSync(f, 'utf8');
  pageIds.set(path, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => decode(m[1]))));
  for (const m of html.matchAll(/<a\b[^>]*\shref="([^"]*)"/gi)) pageLinks.push([rel, path, decode(m[1])]);
}
let internalLinks = 0;
for (const [rel, from, href] of pageLinks) {
  let target = href;
  if (target.startsWith('https://briansmasonry.net')) target = target.slice('https://briansmasonry.net'.length) || '/';
  else if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
  internalLinks++;
  const [pathAndQuery, frag] = target.split('#');
  const path = (pathAndQuery.split('?')[0] || from);
  if (/^\/(api|admin)\//.test(path)) continue;
  const resolved = path.startsWith('/') ? path : new URL(path, `https://x${from}`).pathname;
  const isPage = pageIds.has(resolved);
  if (!isPage && !existsSync(join(dist, decodeURIComponent(resolved)))) {
    fails.push([rel, `internal link to ${href} — no such page or file in this build`]);
    continue;
  }
  if (frag && isPage && !pageIds.get(resolved).has(frag)) {
    fails.push([rel, `internal link to ${href} — no id="${frag}" on ${resolved}`]);
  }
}

if (!existsSync(join(dist, 'robots.txt'))) fails.push(['robots.txt', 'not present in dist/']);
if (decorative) warns.push(`${decorative} decorative <img> (empty alt) — correct only for images that carry no information`);

const p = (l, n) => console.log(`  ${String(l).padEnd(32, '.')} ${n}`);
console.log('\nSEO LINT\n');
p('pages', pages);
p('JSON-LD blocks', ldBlocks);
p('H1 elements', h1Total);
p('sitemap addresses', sitemapUrls.length);
p('internal links checked', internalLinks);
p('images with alt text', alt);
p('decorative images (alt="")', decorative);
p('images missing alt', noalt);
p('failures', fails.length);

if (warns.length) {
  console.log('\nNOTES:');
  for (const w of warns) console.log(`  ${w}`);
}

if (fails.length) {
  console.log('\nFAILURES:');
  for (const [f, why] of fails) console.log(`  ${f}\n    ${why}`);
  console.log('\nSEO LINT FAILED.\n');
  process.exit(1);
}
console.log('\nSEO LINT PASSED.\n');
