// Parser puro para notícias do PCI Concursos (testável isoladamente).

const PCI_REGIONS = ['nacional', 'sudeste', 'sul', 'centrooeste', 'norte', 'nordeste'];

const decodeEntities = (s) =>
  String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(
      /&([a-z]+);/gi,
      (m, n) =>
        ({
          aacute: 'á',
          eacute: 'é',
          iacute: 'í',
          oacute: 'ó',
          uacute: 'ú',
          atilde: 'ã',
          otilde: 'õ',
          acirc: 'â',
          ecirc: 'ê',
          ocirc: 'ô',
          ccedil: 'ç',
          agrave: 'à',
          Aacute: 'Á',
          Eacute: 'É',
          Iacute: 'Í',
          Oacute: 'Ó',
          Uacute: 'Ú',
          Atilde: 'Ã',
          Ccedil: 'Ç',
          ordm: 'º',
          ordf: 'ª',
          ndash: '–',
          mdash: '—',
        }[n] || m),
    );

const PCI_PUB_RE =
  /(?:"datePublished"\s*:\s*"|<abbr[^>]*class=["']published["'][^>]*title=["']|<meta[^>]*property=["']article:published_time["'][^>]*content=["'])(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?([+-]\d{2}:?\d{2}|Z)?)?/i;

function parsePciPublished(text) {
  const m = PCI_PUB_RE.exec(String(text || ''));
  if (!m) return null;
  const [, yyyy, mm, dd, hh, mi, ss, tz] = m;
  const date = `${dd}/${mm}/${yyyy}`;
  const time = hh && mi ? `${hh}:${mi}` : undefined;
  const iso =
    hh && mi
      ? `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss || '00'}${tz || '-03:00'}`
      : `${yyyy}-${mm}-${dd}T00:00:00-03:00`;
  const parsed = Date.parse(iso);
  const publishedAt = Number.isFinite(parsed)
    ? parsed
    : Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh || 0), Number(mi || 0), Number(ss || 0));
  return { date, time, publishedAt };
}

function newsSortTimestamp(item) {
  if (typeof item.publishedAt === 'number' && Number.isFinite(item.publishedAt) && item.publishedAt > 0) {
    return item.publishedAt;
  }
  const dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(item.date || '');
  if (!dm) return 0;
  const tm = /^(\d{2}):(\d{2})$/.exec(item.time || '');
  const iso = `${dm[3]}-${dm[2]}-${dm[1]}T${tm ? `${tm[1]}:${tm[2]}` : '00:00'}:00-03:00`;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function extractPciDates(html) {
  const dateBySlug = new Map();
  const dateById = new Map();
  const parts = String(html || '').split(/<h2[^>]*class=["']principal["'][^>]*>/i);
  for (let i = 1; i < parts.length; i++) {
    const end = parts[i].indexOf('</h2>');
    if (end < 0) continue;
    const d = parts[i].slice(0, end).replace(/<[^>]+>/g, '').trim();
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(d)) continue;
    let body = parts[i].slice(end + 5);
    const listEnd = body.search(/<\/ul>/i);
    if (listEnd > 0) body = body.slice(0, listEnd);
    for (const m of body.matchAll(/href=["'](?:https?:\/\/[^"']+)?\/noticias\/([a-z0-9-]+)\/?["']/gi)) {
      const slug = m[1].toLowerCase().replace(/-+$/, '');
      if (slug && !dateBySlug.has(slug)) dateBySlug.set(slug, d);
    }
    for (const m of body.matchAll(/(?:data-noticia=["'](\d+)["']|\bclass=["'][^"']*\bn(\d+)\b[^"']*["'])/gi)) {
      const id = m[1] || m[2];
      if (id && !dateById.has(id)) dateById.set(id, d);
    }
  }
  return { dateBySlug, dateById };
}

function parsePciAnchors(htmlList, { baseUrl = 'https://www.pciconcursos.com.br', icons = new Map(), dateById = new Map(), metaMap = new Map() } = {}) {
  const bySlug = new Map();
  const byId = new Map();
  const allItems = [];
  const host = new URL(baseUrl).host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<a\\b([^>]*)href=["']((?:https?:\\/\\/${host})?\\/noticias\\/([a-z0-9-]+)\\/?)["']([^>]*)>([\\s\\S]*?)<\\/a>`, 'gi');

  for (const html of htmlList) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(html))) {
      const slug = m[3].toLowerCase().replace(/-+$/, '');
      if (!slug || PCI_REGIONS.includes(slug)) continue;
      const attrs = m[1] + ' ' + m[4];
      const inner = m[5];
      const title = decodeEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (title.length < 18) continue;
      const idMatch = attrs.match(/\bn(\d+)\b/);
      const id = idMatch ? idMatch[1] : undefined;
      const imgMatch = inner.match(/\b(?:data-src|src)=["'](https?:\/\/[^"']+)["']/i);
      const image = (id && icons.get(id)) || (imgMatch && imgMatch[1]) || undefined;
      const listDate = id ? dateById.get(id) : undefined;

      const existing = bySlug.get(slug) || (id ? byId.get(id) : undefined);
      if (existing) {
        if (!existing.id && id) { existing.id = id; byId.set(id, existing); }
        if (!existing.image && image) existing.image = image;
        if (!existing.date && listDate) existing.date = listDate;
        if (!bySlug.has(slug)) bySlug.set(slug, existing);
        continue;
      }

      const cached = metaMap.get(slug);
      const item = {
        id,
        url: `${baseUrl}/noticias/${slug}`,
        slug,
        title,
        date: cached?.date || listDate,
        time: cached?.time,
        publishedAt: cached?.publishedAt,
        image,
      };
      bySlug.set(slug, item);
      if (id) byId.set(id, item);
      allItems.push(item);
    }
  }
  return allItems;
}

module.exports = {
  PCI_REGIONS,
  decodeEntities,
  parsePciPublished,
  newsSortTimestamp,
  extractPciDates,
  parsePciAnchors,
};
