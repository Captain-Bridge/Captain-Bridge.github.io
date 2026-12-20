export function introSpeaker(part, en) {
  return en && part.speakerEn ? part.speakerEn : part.speaker;
}

// Keep both halves of a sequence and the context of a matching signal together.
export function filterIntros(rows, group, query) {
  const term = query.trim().toLowerCase();
  return rows.filter(row => {
    if (group !== 'all' && (group === 'override' ? !row.override : group !== row.group)) return false;
    return !term || row.tracks?.some(track => track.no === term) || [...row.lines, ...(row.override || [])].some(part =>
      [part.zh, part.en, part.clip, part.speaker, part.speakerEn].some(text => text?.toLowerCase().includes(term)));
  });
}

export function introGroups(en) {
  const groups = {
    all: ['全部通讯', 'All groups'],
    common: ['通用', 'General'],
    challenge: ['挑战目标', 'Challenge objectives'],
    perimeter: ['外围区域', 'Perimeter'],
    'dire-marsh': ['恐怖沼泽', 'Dire Marsh'],
    'dire-marsh-night': ['恐怖沼泽 · 夜间', 'Dire Marsh · Night'],
    outpost: ['前哨', 'Outpost'],
    'cryo-archive': ['低温档案室', 'Cryo Archive'],
    override: ['异常信号 · 杜兰德尔', 'Durandal overrides'],
  };
  return Object.fromEntries(Object.entries(groups).map(([key, pair]) => [key, pair[en ? 1 : 0]]));
}
