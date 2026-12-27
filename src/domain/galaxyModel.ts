import { isEditorialMessage, isSystemMessage } from './editorialMessages.ts';
import type { Contact, Message } from './types';

/** A deterministic, display-oriented layout model for the personal galaxy. */
export interface GalaxyPoint {
  x: number;
  y: number;
  z: number;
}

export interface GalaxyMonthMemory {
  index: number;
  label: string;
  count: number;
}

/** A contact's cumulative state at the end of one month in the archive. */
export interface GalaxyEpoch {
  /** Messages in this conversation in the month represented by the index. */
  count: number;
  /** Messages in this conversation from the first month through this month. */
  total: number;
  /** Distinct active days from the first month through this month. */
  activeDays: number;
  /** Share of cumulative messages sent between 23:00 and 06:00. */
  nightRatio: number;
  /** Index of the latest active month, or -1 before the first message. */
  lastActive: number;
  /** Inactive months up to and including this one, after the first message. */
  quietMonths: number;
  /** A qualifying return gap ending in this month, in days, or 0. */
  returnDays: number;
  /** The contact has enough sustained activity to be considered an old connection. */
  veteran: boolean;
  /** The contact has a meaningful share of late-night messages. */
  nocturnal: boolean;
  /** This is the first month in which the contact appears. */
  newborn: boolean;
  /** Display-only orbital scale derived from history, constrained to a stable range. */
  orbitScale: number;
}

export interface GalaxyStar {
  id: string;
  contact: Contact;
  orbit: 0 | 1 | 2 | 3;
  strength: number;
  warmth: number;
  /** Normalized message volume used only for subtle core-size differences. */
  size: number;
  count: number;
  activeDays: number;
  selfMessages: number;
  otherMessages: number;
  firstMonth: number;
  lastMonth: number;
  activity: number[];
  memories: GalaxyMonthMemory[];
  history: GalaxyEpoch[];
  topics: string[];
  point: GalaxyPoint;
  angle: number;
  radius: number;
  seed: number;
}

export interface GalaxyNeighbor {
  id: string;
  topics: string[];
  weight: number;
}

export interface GalaxyEvent {
  arrivals: number;
  active: number;
  reunions: number;
  note: string;
  /** The star referenced in the caption, when there is one. */
  subject?: string;
}

export interface GalaxyModel {
  stars: GalaxyStar[];
  byId: Map<string, GalaxyStar>;
  neighbors: Map<string, GalaxyNeighbor[]>;
  months: string[];
  /** Absolute message counts, including zeroes, parallel to months. */
  monthTotals: number[];
  maxMessages: number;
  events: GalaxyEvent[];
}

interface MutableStar {
  contact: Contact;
  count: number;
  self: number;
  other: number;
  activeDays: Set<string>;
  monthCounts: Map<string, number>;
  terms: Map<string, number>;
  /** Sufficient statistics for replay without keeping copies of the messages. */
  monthly: Map<string, { first: number; last: number; nights: number; days: Set<string> }>;
  firstAt: string;
  lastAt: string;
}

const DAY = 86_400_000;
// Shared themes are deliberately curated instead of showing raw frequent words.
// A label means both conversations touch the theme; it never asserts that two contacts know each other.
const TOPIC_CATEGORIES: readonly [string, RegExp][] = [
  ['旅行', /旅行|旅游|出游|攻略|民宿|青旅|车票|机票|高铁|出发|自驾|海边|露营|青岛|西安|成都|重庆|云南|新疆/u],
  ['美食', /吃饭|吃什么|吃啥|外卖|食堂|火锅|拉面|烧烤|奶茶|面包|夜宵|餐厅|咖啡|美食|聚餐|好吃/u],
  ['游戏', /王者荣耀|英雄联盟|排位|开黑|上号|打野|游戏|五排|双排|电竞|推塔|开一把|再来一把/u],
  ['读书', /图书馆|小说|本书|读书|借书|看书|书单|书店|阅读/u],
  ['音乐', /音乐|演唱会|歌手|专辑|听歌|首歌|的歌|单曲循环|乐队|吉他|网易云/u],
  ['电影与展览', /电影|观影|影展|展览|看展|美术馆|博物馆|追剧|电视剧/u],
  ['运动', /跑步|散步|健身|羽毛球|足球|篮球|打球|打会儿球|骑行|绕湖|游泳|爬山/u],
  ['学业', /考研|学校|上课|期末|高数|作业|自习|复习|毕业|考试|论文|补课|答辩/u],
  ['工作', /加班|实习|面试|上班|下班|入职|工作|同事|通勤|招聘|简历/u],
  ['摄影', /照片|拍照|拍了张|拍的|合照|摄影|相机|镜头|晚霞|日落/u],
  ['宠物', /小猫|小狗|只猫|只狗|猫咪|狗狗|养猫|养狗|宠物|猫粮/u],
  ['深夜聊天', /晚安|睡不着|熬夜|失眠|凌晨|深夜|通宵/u],
];

function clamp(value: number, low = 0, high = 1) {
  return Math.min(high, Math.max(low, value));
}

function hashString(value: string, salt: number) {
  let hash = (2_166_136_261 ^ Math.imul(salt + 1, 3_745_177)) >>> 0;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2_246_822_519) >>> 0;
  hash ^= hash >>> 13;
  return hash >>> 0;
}

function unitHash(value: string, salt: number) {
  return hashString(value, salt) / 4_294_967_296;
}

export function monthLabel(month: string) {
  const [year, value] = month.split('-');
  return `${year}年${Number(value)}月`;
}

export function shortMonthLabel(month: string) {
  const [year, value] = month.split('-');
  return `${year.slice(2)}·${value}`;
}

function listMonths(first: string, last: string) {
  const months: string[] = [];
  if (!/^\d{4}-\d{2}$/.test(first) || !/^\d{4}-\d{2}$/.test(last)) return months;
  let [year, month] = first.split('-').map(Number);
  const [endYear, endMonth] = last.split('-').map(Number);
  // Guard against a malformed archive turning into an unbounded loop.
  for (let guard = 0; guard < 600; guard++) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    if (year === endYear && month === endMonth) break;
    month++;
    if (month > 12) { month = 1; year++; }
  }
  return months;
}

// Keep the angle anchored to this conversation, not its rank or the archive's
// largest contact. New contacts may change brightness but never rotate the old ones.
function spiralAnchor(stat: MutableStar, reciprocity: number) {
  const id = stat.contact.id;
  const volume = clamp(Math.log1p(stat.count) / Math.log1p(2_000));
  const visits = clamp(Math.log1p(stat.activeDays.size) / Math.log1p(365));
  const span = stat.count ? 1 + (Date.parse(stat.lastAt + 'Z') - Date.parse(stat.firstAt + 'Z')) / DAY : 1;
  const persistence = clamp(stat.activeDays.size / span) * Math.min(1, stat.activeDays.size / 7);
  const density = (.5 * volume + .34 * visits + .16 * persistence) * (.82 + .18 * reciprocity);
  const radius = clamp(.98 - .70 * density + (unitHash(id, 25) - .5) * .19, .24, 1.05);
  const arm = Math.floor(unitHash(id, 157) * 3);
  const width = unitHash(id, 11) > .86 ? 1.95 : .72;
  const angle = .5 + 2.05 * Math.log(radius / .45) + arm * Math.PI * 2 / 3 + (unitHash(id, 36) - .5) * width;
  const vertical = (unitHash(id, 47) - .5) * (.048 + radius * .075) + .025 * Math.sin(angle * 2 + radius);
  return { radius, angle, point: { x: Math.cos(angle) * radius, y: vertical, z: Math.sin(angle) * radius } };
}

// Resolve crowding radially without changing the arm or the stable azimuth.
// A grid bounds the search to nearby dots even when many contacts have one message.
function separateStars(stars: GalaxyStar[]) {
  const step = Math.min(.105, 1.03 / Math.sqrt(Math.max(1, stars.length)));
  const stride = Math.ceil(3 / step) + 3;
  const grid = new Map<number, GalaxyPoint[]>();
  const key = (x: number, z: number) => x * stride + z;
  const ordered = [...stars].sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const star of ordered) {
    const cos = Math.cos(star.angle), sin = Math.sin(star.angle);
    const desired = star.radius;
    const direction = star.seed > .5 ? 1 : -1;
    let best = -1;
    for (let attempt = 0; attempt <= 32; attempt++) {
      const offset = Math.ceil(attempt / 2) * (attempt % 2 ? direction : -direction) * step * .26;
      const radius = desired + offset;
      if (radius < .24 || radius > 1.05) continue;
      const x = cos * radius, z = sin * radius;
      const gx = Math.floor(x / step), gz = Math.floor(z / step);
      let distance = step * step;
      for (let i = gx - 1; i <= gx + 1; i++) {
        for (let j = gz - 1; j <= gz + 1; j++) {
          const others = grid.get(key(i, j));
          if (others) for (const p of others) distance = Math.min(distance, (p.x - x) ** 2 + (p.z - z) ** 2);
        }
      }
      if (distance > best) {
        best = distance;
        star.point.x = x;
        star.point.z = z;
        star.radius = radius;
      }
      if (distance >= step * step) break;
    }
    const cell = key(Math.floor(star.point.x / step), Math.floor(star.point.z / step));
    const bucket = grid.get(cell);
    if (bucket) bucket.push(star.point);
    else grid.set(cell, [star.point]);
  }
}

function isNightMessage(timestamp: number) {
  const hour = new Date(timestamp).getUTCHours();
  return hour >= 23 || hour < 6;
}

function buildStarHistory(stat: MutableStar, monthList: string[]): GalaxyEpoch[] {
  // A gap of 45 days always crosses a month boundary. Only each month's
  // endpoints are needed, even if imported chat messages arrive out of order.
  let previous = 0, activeDays = 0, total = 0, nightTotal = 0, monthsActive = 0;
  let lastActive = -1, firstActive = -1, quietMonths = 0;
  return monthList.map((month, index) => {
    const sample = stat.monthly.get(month);
    const count = stat.monthCounts.get(month) ?? 0;
    const gap = sample && lastActive >= 0 ? Math.floor((sample.first - previous) / DAY) : 0;
    if (sample) {
      previous = sample.last;
      activeDays += sample.days.size;
      nightTotal += sample.nights;
      total += count;
      monthsActive++;
      if (firstActive < 0) firstActive = index;
      lastActive = index;
      quietMonths = 0;
    } else if (firstActive >= 0) {
      quietMonths++;
    } else {
      // Months before a contact's first message are absence, not a cooling-off period.
      quietMonths = 0;
    }
    const elapsedMonths = firstActive >= 0 ? index - firstActive + 1 : 0;
    const activeDensity = elapsedMonths ? clamp(activeDays / (elapsedMonths * 18)) : 0;
    const volume = total ? clamp(Math.log1p(total) / Math.log1p(160)) : 0;
    const orbitScale = clamp(
      1.10 - .18 * volume - .08 * activeDensity + Math.min(.12, quietMonths * .025),
      .72,
      1.12,
    );
    return {
      count,
      total,
      activeDays,
      nightRatio: total ? nightTotal / total : 0,
      lastActive,
      quietMonths,
      returnDays: gap >= 45 ? gap : 0,
      veteran: monthsActive >= 6 && lastActive - firstActive >= 11,
      nocturnal: nightTotal >= 10 && activeDays >= 3 && nightTotal / total >= .3,
      newborn: count > 0 && firstActive === index,
      orbitScale,
    } satisfies GalaxyEpoch;
  });
}

function buildGalaxyEvents(
  stats: Iterable<MutableStar>,
  monthList: string[],
  historyById: Map<string, GalaxyEpoch[]>,
) {
  const values = [...stats].sort((a, b) => a.contact.id.localeCompare(b.contact.id));
  const lastShown = new Map<string, number>();
  return monthList.map((month, index): GalaxyEvent => {
    let arrivals = 0, active = 0, reunions = 0;
    const options: { kind: string; score: number; note: string; subject?: string }[] = [];
    const names: string[] = [];
    let firstId: string | undefined;
    for (const stat of values) {
      const id = stat.contact.id;
      const epoch = historyById.get(id)?.[index];
      if (!epoch?.count) continue;
      active++;
      const name = stat.contact.name.trim() || '一位好友';
      const sample = stat.monthly.get(month)!;
      if (epoch.newborn) {
        arrivals++;
        firstId ??= id;
        if (names.length < 2) names.push(name);
      }
      if (epoch.returnDays) {
        reunions++;
        options.push({ kind: 'return', score: 8 + Math.min(3, epoch.returnDays / 90), subject: id,
          note: `隔了 ${epoch.returnDays} 天，你和${name}又聊上了。` });
      }
      if (sample.nights >= 10 && sample.nights / epoch.count >= .25) {
        options.push({ kind: 'night', score: 6 + Math.min(2, sample.nights / 100), subject: id,
          note: `这个月，你和${name}有 ${sample.nights} 条消息发在夜里 11 点到清晨 6 点之间。` });
      }
      if (sample.days.size >= 5) {
        options.push({ kind: 'days', score: 4 + sample.days.size / 10, subject: id,
          note: `这个月有 ${sample.days.size} 天，你和${name}的聊天框亮了起来。` });
      }
      if (epoch.veteran && !historyById.get(id)?.[index - 1]?.veteran) {
        options.push({ kind: 'ring', score: 9, subject: id,
          note: `${name}的星星多了一圈光环。有聊天记录的日子，已经攒了 ${epoch.activeDays} 天。` });
      }
      options.push({ kind: 'volume', score: 2 + Math.min(3, Math.log1p(epoch.count) / 3), subject: id,
        note: `这一个月，你和${name}的聊天记录又多了 ${epoch.count.toLocaleString('zh-CN')} 条。` });
    }
    if (arrivals) options.push({ kind: 'arrival', score: 6 + Math.min(2, arrivals / 4), subject: firstId,
      note: arrivals > 2 ? `${names.join('、')}等 ${arrivals} 位好友，第一次出现在记录里。`
        : `${names.join('、')}第一次出现在这份记录里。` });
    // Keep varied moments in a busy archive without making up a story for a quiet one.
    const score = (option: typeof options[number]) => {
      const age = index - (lastShown.get(option.kind) ?? -10);
      return option.score - (age === 1 ? 8 : age === 2 ? 4 : 0);
    };
    const best = options.reduce<typeof options[number] | undefined>((winner, item) =>
      !winner || score(item) > score(winner) ? item : winner, undefined);
    if (best) lastShown.set(best.kind, index);
    return { arrivals, active, reunions, note: best?.note ?? '这段时间，档案里没有留下新的消息。', subject: best?.subject };
  });
}

/** Build the galaxy from a local archive, independently of message and contact order. */
export function buildGalaxyModel(contacts: Contact[], messages: readonly Message[]): GalaxyModel {
  const stats = new Map<string, MutableStar>();
  for (const contact of contacts) {
    stats.set(contact.id, {
      contact, count: 0, self: 0, other: 0, activeDays: new Set(), monthCounts: new Map(), terms: new Map(),
      monthly: new Map(),
      firstAt: '', lastAt: '',
    });
  }

  const totals = new Map<string, number>();
  let maxMessages = 0;
  let maxDays = 1;
  let latest = '';
  let earliest = '';
  for (const message of messages) {
    const stat = stats.get(message.contactId);
    if (!stat || isSystemMessage(message)) continue;
    const timestamp = Date.parse(message.at + 'Z');
    if (!Number.isFinite(timestamp)) continue;
    const month = message.at.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    stat.count++;
    if (message.sender === 'self') stat.self++; else stat.other++;
    stat.activeDays.add(message.at.slice(0, 10));
    stat.monthCounts.set(month, (stat.monthCounts.get(month) ?? 0) + 1);
    const sample = stat.monthly.get(month) ?? { first: timestamp, last: timestamp, nights: 0, days: new Set<string>() };
    sample.first = Math.min(timestamp, sample.first);
    sample.last = Math.max(timestamp, sample.last);
    sample.days.add(message.at.slice(8, 10));
    if (isNightMessage(timestamp)) sample.nights++;
    stat.monthly.set(month, sample);
    maxMessages = Math.max(maxMessages, stat.count);
    maxDays = Math.max(maxDays, stat.activeDays.size);
    totals.set(month, (totals.get(month) ?? 0) + 1);
    if (!stat.firstAt || message.at < stat.firstAt) stat.firstAt = message.at;
    if (message.at > stat.lastAt) stat.lastAt = message.at;
    if (!latest || message.at > latest) latest = message.at;
    if (!earliest || message.at < earliest) earliest = message.at;
    if (isEditorialMessage(message)) {
      for (const [label, pattern] of TOPIC_CATEGORIES) {
        if (pattern.test(message.text)) stat.terms.set(label, (stat.terms.get(label) ?? 0) + 1);
      }
    }
  }

  const firstMonth = earliest.slice(0, 7);
  const lastMonth = latest.slice(0, 7);
  const monthList = listMonths(firstMonth, lastMonth);
  const monthTotals = monthList.map(month => totals.get(month) ?? 0);
  const maxCount = Math.max(1, maxMessages);
  const values = [...stats.values()].filter(stat => stat.count > 0);

  const termsByContact = new Map<string, Map<string, number>>();
  const docFrequency = new Map<string, string[]>();
  for (const stat of values) {
    const top = new Map<string, number>();
    for (const [term, count] of [...stat.terms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))) {
      if (count < 2) break;
      top.set(term, count);
    }
    termsByContact.set(stat.contact.id, top);
    for (const term of top.keys()) {
      const entry = docFrequency.get(term) ?? [];
      entry.push(stat.contact.id);
      docFrequency.set(term, entry);
    }
  }
  // Terms present in too many unrelated contacts are usually generic ("可以", a shared workplace, etc.).
  const maxDocumentFrequency = Math.max(8, Math.ceil(Math.max(1, values.length) * .32));
  const pairTopics = new Map<string, { topics: Map<string, number>; weight: number }>();
  for (const [term, entry] of [...docFrequency].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))) {
    if (entry.length < 2 || entry.length > maxDocumentFrequency) continue;
    const ids = entry.sort();
    for (let left = 0; left < ids.length; left++) for (let right = left + 1; right < ids.length; right++) {
      const a = ids[left], b = ids[right];
      const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
      const record = pairTopics.get(key) ?? { topics: new Map(), weight: 0 };
      const strength = Math.min(termsByContact.get(a)?.get(term) ?? 0, termsByContact.get(b)?.get(term) ?? 0);
      record.topics.set(term, strength);
      record.weight += Math.log1p(strength);
      pairTopics.set(key, record);
    }
  }

  const neighbors = new Map<string, GalaxyNeighbor[]>();
  const addNeighbor = (from: string, to: string, record: { topics: Map<string, number>; weight: number }) => {
    const list = neighbors.get(from) ?? [];
    list.push({
      id: to,
      topics: [...record.topics.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([topic]) => topic),
      weight: record.weight,
    });
    neighbors.set(from, list);
  };
  for (const [key, record] of pairTopics) {
    if (record.weight < .8) continue;
    const [a, b] = key.split('\u0000');
    addNeighbor(a, b, record);
    addNeighbor(b, a, record);
  }
  for (const list of neighbors.values()) list.sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));

  const rawStrength = new Map<string, number>();
  for (const stat of values) {
    const frequency = Math.log1p(stat.count) / Math.log1p(maxCount);
    const days = Math.log1p(stat.activeDays.size) / Math.log1p(maxDays);
    const newest = Date.parse(stat.lastAt + 'Z');
    const recentScore = Number.isFinite(newest) ? Math.exp(-Math.max(0, Date.parse(latest + 'Z') - newest) / (DAY * 110)) : 0;
    const reciprocity = stat.count ? 1 - Math.abs(stat.self - stat.other) / stat.count : 0;
    const first = Date.parse(stat.firstAt + 'Z');
    const spanDays = Number.isFinite(first) && Number.isFinite(newest) ? Math.max(1, (newest - first) / DAY + 1) : 1;
    const continuity = clamp(stat.activeDays.size / spanDays);
    rawStrength.set(stat.contact.id, clamp(
      .37 * frequency + .26 * days + .16 * recentScore + .12 * reciprocity + .09 * continuity,
    ));
  }

  const ranked = [...values].sort((a, b) => (rawStrength.get(b.contact.id) ?? 0) - (rawStrength.get(a.contact.id) ?? 0)
    || a.contact.id.localeCompare(b.contact.id));
  const tiers = new Map<string, 0 | 1 | 2 | 3>();
  const total = ranked.length;
  ranked.forEach((stat, index) => {
    const strength = rawStrength.get(stat.contact.id) ?? 0;
    const position = (index + .5) / Math.max(1, total);
    let orbit: 0 | 1 | 2 | 3 = 3;
    if (strength > .08 && (index === 0 || position <= .15)) orbit = 0;
    else if (strength > .045 && position <= .43) orbit = 1;
    else if (strength > .015 && position <= .76) orbit = 2;
    tiers.set(stat.contact.id, orbit);
  });

  const historyById = new Map<string, GalaxyEpoch[]>();
  for (const stat of stats.values()) historyById.set(stat.contact.id, buildStarHistory(stat, monthList));
  const events = buildGalaxyEvents(stats.values(), monthList, historyById);

  const stars: GalaxyStar[] = contacts.map(contact => {
    const stat = stats.get(contact.id)!;
    const orbit = tiers.get(contact.id) ?? 3;
    const seedD = unitHash(contact.id, 71);
    const strength = rawStrength.get(contact.id) ?? 0;
    const volume = stat.count ? Math.log1p(stat.count) / Math.log1p(maxCount) : 0;
    const size = orbit === 3 ? .12 + volume * .25 : clamp(.22 + volume * .72 + (orbit === 0 ? .08 : 0), .15, 1);
    const affinity = typeof contact.affinity === 'number' && Number.isFinite(contact.affinity) ? clamp(contact.affinity / 100) : null;
    const reciprocity = stat.count ? 1 - Math.abs(stat.self - stat.other) / stat.count : 0;
    const { point, angle, radius } = spiralAnchor(stat, reciprocity);
    const warmth = clamp(affinity ?? (.35 + strength * .35 + reciprocity * .3));
    const activity = monthList.map(month => stat.monthCounts.get(month) ?? 0);
    const rawMax = Math.max(0, ...activity);
    const normalized = rawMax ? activity.map(count => count / rawMax) : activity;
    const monthCounts = monthList.map((month, index) => ({ index, label: month, count: activity[index] }));
    const months = monthCounts.filter(item => item.count > 0)
      .sort((a, b) => b.count - a.count || b.index - a.index)
      .slice(0, orbit === 3 ? 1 : orbit === 0 ? 4 : 3)
      .sort((a, b) => a.index - b.index)
      .map(item => ({ index: item.index, label: shortMonthLabel(item.label), count: item.count }));
    const activeIndexes = activity.map((count, index) => count > 0 ? index : -1).filter(index => index >= 0);
    return {
      id: contact.id, contact, orbit, strength, warmth, size, count: stat.count, activeDays: stat.activeDays.size,
      selfMessages: stat.self, otherMessages: stat.other,
      firstMonth: activeIndexes.length ? activeIndexes[0] : -1,
      lastMonth: activeIndexes.length ? activeIndexes[activeIndexes.length - 1] : -1,
      activity: normalized, memories: months, topics: [...(termsByContact.get(contact.id)?.keys() ?? [])].slice(0, 8),
      history: historyById.get(contact.id) ?? [],
      point, angle, radius, seed: seedD,
    };
  });
  separateStars(stars);
  const byId = new Map(stars.map(star => [star.id, star]));
  return { stars, byId, neighbors, months: monthList, monthTotals, maxMessages, events };
}
