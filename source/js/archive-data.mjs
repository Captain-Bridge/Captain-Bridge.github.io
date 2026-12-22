function getEntryDisplayIconImage(entry) {
  if (!entry) return null;
  if (entry.iconImage) return entry.iconImage;

  const logs = getLogs(entry);
  if (logs.length > 0 && logs[0]?.image) {
    return logs[0].image;
  }

  return '/marathon-lore/assets/images/default_icon.webp';
}

function normalizeTagList(meta = []) {
  if (!Array.isArray(meta)) return [];
  // A game transcript can repeat a tag. Keep its spelling in the document,
  // but only show one chip and one hit for that log.
  const unique = new Map();
  for (const value of meta) {
    const tag = String(value || '').trim();
    const key = getTagKey(tag);
    if (key && !unique.has(key)) unique.set(key, tag);
  }
  return [...unique.values()];
}

function getTagKey(tag) {
  return String(tag || '').trim().toLowerCase();
}

// Keep matches aligned with the original text. Normalizing the whole log
// expands punctuation such as "…" to three characters and shifts highlights.
const searchable = value => getTagKey(value).replace(/[！-～]/g, ch => ch.normalize('NFKC'));

export function codexDocuments(index, texts) {
  if (index.records.length !== texts.length) throw new Error('Mismatched Codex indexes');
  const docs = index.records.map((record, i) => ({
    record, tags: [], text: texts[i], body: searchable(texts[i]),
    titles: [record.logTitle, record.entryTitle, record.sectionTitle, record.categoryTitle].map(searchable)
  }));
  for (const { tag, items } of index.groups) {
    for (const ref of items) docs[Array.isArray(ref) ? ref[0] : ref].tags.push(tag);
  }
  return docs;
}

// Search each document once, then offer tags as facets of those results.
// An exact tag/title match should precede incidental mentions in a transcript.
export function searchCodex(docs, query) {
  const phrase = searchable(query);
  if (!phrase) return [];
  const words = [...new Set(phrase.split(/\s+/))];
  const hits = [];
  for (const { record, tags, text, body, titles } of docs) {
    const labels = tags.map(searchable);
    const names = [...titles, ...labels];
    if (!words.every(word => names.some(name => name.includes(word)) || body.includes(word))) continue;
    const rank = titles[0] === phrase ? 0 : labels.includes(phrase) ? 1 :
      names.some(name => name.startsWith(phrase)) ? 2 : names.some(name => name.includes(phrase)) ? 3 :
      body.includes(phrase) ? 4 : 5;
    const term = body.includes(phrase) ? phrase : words.find(word => body.includes(word));
    let excerpt;
    if (term) {
      const at = body.indexOf(term);
      const start = Math.max(0, at - 34), end = at + term.length + 58;
      excerpt = [(start ? '…' : '') + text.slice(start, at), text.slice(at, at + term.length),
        text.slice(at + term.length, end) + (end < text.length ? '…' : '')];
    }
    const matching = tags.filter((tag, i) => words.some(word => labels[i].includes(word)));
    hits.push({ ...record, tags, rank, excerpt, tag: matching.join(' · ') });
  }
  if (!hits.length) return [];
  hits.sort((a, b) => a.rank - b.rank);
  const facets = new Map();
  for (const item of hits) {
    for (const tag of item.tags) {
      if (!facets.has(tag)) facets.set(tag, { tag, items: [], exact: searchable(tag) === phrase });
      facets.get(tag).items.push(item);
    }
  }
  return [{ tag: '', items: hits }, ...[...facets.values()].sort((a, b) =>
    Number(b.exact) - Number(a.exact) || b.items.length - a.items.length)];
}

function buildTagIndex(categoryData) {
  const map = new Map();

  for (const category of categoryData) {
    const sections = Array.isArray(category?.sections) ? category.sections : [];

    for (const section of sections) {
      const visit = (nodes, path = []) => {
        for (const node of nodes || []) {
          if (!node) continue;
          const children = getNodeChildren(node);
          if (children.length) {
            visit(children, [...path, node.id]);
          }

          if (!isDetailNode(node)) continue;

          const entry = normalizeEntryRecord(node);
          if (!entry) continue;

          const records = [...getLogs(entry)];
          if (entry.variantB || !records.length) records.push(entry.variantB || entry);

          for (const log of records) {
            if (!log) continue;
            const entryVariant = log === entry.variantB || log === entry ? 'b' : 'a';
            const tags = normalizeTagList(log.meta);
            for (const tag of tags) {
              const key = getTagKey(tag);
              if (!key) continue;

              if (!map.has(key)) {
                map.set(key, {
                  tag,
                  items: []
                });
              }

              map.get(key).items.push({
                tag,
                categoryId: category.id,
                categoryTitle: category.title,
                sectionId: section.id,
                sectionTitle: section.title,
                entryId: entry.id,
                nodePath: path.length ? [...path, entry.id] : [entry.id],
                entryTitle: entry.title,
                logId: entryVariant === 'a' ? log.id : null,
                logTitle: log.title || entry.title,
                entryVariant,
                resultKind: entryVariant === 'a' ? 'log' : 'entry',
                bodyFile: log.bodyFile || null,
                image: log.image || null,
                iconImage: log.iconImage || null
              });
            }
          }
        }
      };

      visit(getSectionItems(section));
    }
  }

  return [...map.values()]
    .map(item => ({
      tag: item.tag,
      items: item.items.sort((a, b) => {
        const left = `${a.categoryTitle}/${a.sectionTitle}/${a.entryTitle}/${a.logTitle}`;
        const right = `${b.categoryTitle}/${b.sectionTitle}/${b.entryTitle}/${b.logTitle}`;
        return left.localeCompare(right, 'zh-Hans-CN');
      })
    }))
    .sort((a, b) => {
      const countDiff = b.items.length - a.items.length;
      if (countDiff !== 0) return countDiff;
      return a.tag.localeCompare(b.tag, 'zh-Hans-CN');
    });
}

function getSectionItems(section) {
  if (Array.isArray(section?.nodes)) return section.nodes;
  if (Array.isArray(section?.children)) return section.children;
  if (Array.isArray(section?.entries)) return section.entries;
  return [];
}

function getNodeChildren(node) {
  if (Array.isArray(node?.children)) return node.children;
  if (Array.isArray(node?.nodes)) return node.nodes;
  if (Array.isArray(node?.entries)) return node.entries;
  return [];
}

function isDetailNode(node) {
  if (!node) return false;
  if (getNodeChildren(node).length) return false;

  return Boolean(
    node.bodyFile ||
    node.image ||
    node.iconImage ||
    (Array.isArray(node.logs) && node.logs.length) ||
    node.summary ||
    node.status ||
    node.note
  );
}

function hasVariantAData(entry) {
  return Boolean(Array.isArray(entry?.logs) && entry.logs.length);
}

function hasVariantBData(entry) {
  if (!entry) return false;
  if (entry.bodyFile || entry.image || entry.iconImage) return true;

  return !hasVariantAData(entry) && Boolean(
    entry.summary ||
    entry.status ||
    entry.note ||
    (Array.isArray(entry.meta) && entry.meta.length)
  );
}

function normalizeEntryRecord(entry) {
  if (!entry) return null;

  const hasVariantA = hasVariantAData(entry);
  const hasVariantB = hasVariantBData(entry);
  const logs = hasVariantA ? entry.logs.map(item => ({ ...item, accent: 'green' })) : [];

  return {
    ...entry,
    hasVariantA,
    hasVariantB,
    iconImage: getEntryDisplayIconImage(entry),
    bodyFile: hasVariantB ? (entry.bodyFile || null) : null,
    image: hasVariantB ? (entry.image || null) : null,
    logs,
    variantA: hasVariantA ? {
      id: entry.id,
      title: entry.title,
      icon: entry.icon,
      count: entry.count,
      status: null,
      summary: null,
      meta: Array.isArray(entry.meta) ? entry.meta : [],
      logs,
      accent: 'green'
    } : null,
    variantB: hasVariantB ? {
      id: entry.id,
      title: entry.title,
      icon: entry.icon,
      count: entry.count,
      status: entry.status || null,
      summary: entry.summary || null,
      meta: Array.isArray(entry.meta) ? entry.meta : [],
      note: entry.note || null,
      bodyFile: entry.bodyFile || null,
      image: entry.image || null,
      iconImage: entry.iconImage || null,
      accent: 'blue'
    } : null
  };
}

function getLogs(entry) {
  if (Array.isArray(entry?.logs) && entry.logs.length) {
    return entry.logs;
  }

  if (!entry) {
    return [];
  }

  if (!entry.hasVariantA) {
    return [];
  }

  return entry.variantA?.logs || [];
}

function getPreviewBodyFile(item) {
  if (!item) return null;
  return item.variantB?.bodyFile || item.bodyFile || null;
}

function loreEntryUrl(categoryId, sectionId, nodePath) {
  return '/marathon-lore/entry/' + [categoryId, sectionId, ...nodePath].map(encodeURIComponent).join('/') + '/';
}

// Static URLs remain the stable keys used by the data exports and sitemap.
export function interactiveLoreUrl(url, logId, variant) {
  const base = url.replace('/marathon-lore/entry/', '/marathon-lore/#marathon-lore/').replace(/\/$/, '');
  if (logId) return base + '/__variant_a/' + encodeURIComponent(logId);
  return variant ? base + '/__variant_' + variant : base;
}

function collectLoreEntries(category) {
  const result = [];
  for (const section of category.sections || []) {
    function visit(nodes, parents = []) {
      for (const entry of nodes) {
        const nodePath = [...parents, entry.id];
        if (isDetailNode(entry)) {
          const url = loreEntryUrl(category.id, section.id, nodePath);
          const viewUrl = interactiveLoreUrl(url, null, hasVariantBData(entry) && hasVariantAData(entry) ? 'b' : null);
          result.push({ category, section, entry, nodePath, url, viewUrl });
        } else visit(getNodeChildren(entry), nodePath);
      }
    }
    visit(getSectionItems(section));
  }
  return result;
}

function packTagIndex(groups) {
  const records = [];
  const ids = new Map();
  return {
    records,
    groups: groups.map(group => ({
      tag: group.tag,
      items: group.items.map(({ tag, ...record }) => {
        const key = JSON.stringify(record);
        if (!ids.has(key)) { ids.set(key, records.length); records.push(record); }
        const id = ids.get(key);
        return tag === group.tag ? id : [id, tag];
      }),
    })),
  };
}

function unpackTagIndex(data) {
  return data.groups.map(group => ({
    tag: group.tag,
    items: group.items.map(value => {
      const [id, tag] = Array.isArray(value) ? value : [value, group.tag];
      return { ...data.records[id], tag };
    }),
  }));
}

export { getEntryDisplayIconImage, normalizeTagList, getTagKey, buildTagIndex, getSectionItems, getNodeChildren, isDetailNode, hasVariantAData, hasVariantBData, normalizeEntryRecord, getLogs, getPreviewBodyFile, loreEntryUrl, collectLoreEntries, packTagIndex, unpackTagIndex };
