export const MAX_BOOSTS = 6;

export function parseBuild(value, bySlug) {
  const build = new Map();
  for (const part of (value || '').split(',')) {
    const [slug, raw] = part.split(':');
    const boost = bySlug.get(slug);
    if (!boost || build.has(slug)) continue;
    const copies = /^\d+$/.test(raw) ? Number(raw) : 1;
    build.set(slug, Math.max(1, Math.min(copies, boost.tiers.length)));
    if (build.size === MAX_BOOSTS) break;
  }
  return build;
}

export const buildValue = build => [...build].map(([slug, copies]) =>
  copies === 1 ? slug : `${slug}:${copies}`).join(',');

export function statValue(stat, index, language) {
  const value = stat.values[index];
  if (value == null) return '—';
  const suffix = stat.suffix[language];
  const separator = language === 'en' && suffix ? ' ' : '';
  return `${stat.valuePrefix?.[language] ?? stat.prefix}${value}${stat.unit[language]}${separator}${suffix}`;
}
