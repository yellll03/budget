// Reading what someone typed to the assistant, in English, Tagalog or a mix: amounts, days, periods, and which
// category, account, bill or goal is meant. Nothing here answers or saves; it only says what the words hold.

import { addDays, addMonths, dayOf, dayOfWeek, isDate, startOfWeek } from './dates.js';
import { cycleAt } from './money.js';
import { shortDate } from './format.js';

const MOST = 10_000_000_000; // the server's limit, in centavos
const blank = (text, pattern) => text.replace(pattern, (found) => ' '.repeat(found.length));

/** Lower case, plain letters and straight quotes, with number words written as digits. */
export const plain = (text) => digits(text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-').replace(/\bnag-?pa-?load\b/g, 'bought load').replace(/\s+/g, ' ').trim());

// ---------- Numbers written as words ----------

const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  isang: 1, dalawang: 2, tatlong: 3, apat: 4, limang: 5, anim: 6, pitong: 7, walong: 8, siyam: 9, sampung: 10 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, bente: 20, trenta: 30, kwarenta: 40, singkwenta: 50, sisenta: 60, sitenta: 70, setenta: 70, otsenta: 80, nobenta: 90 };
const TIMES = { hundred: 100, daan: 100, raan: 100, daang: 100, raang: 100, thousand: 1000, libo: 1000, libong: 1000, million: 1000000, milyon: 1000000 };
const WHOLE = { sandaan: 100, sandaang: 100, limandaan: 500, sanlibo: 1000, sanlibong: 1000 };

/** "two thousand five hundred" -> "2500". A small number on its own stays a word unless a currency follows it. */
function digits(text) {
  const words = text.split(/(\s+|-(?=[a-z]))/);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    if (!/[a-z]/.test(words[i])) { out.push(words[i]); continue; }
    let total = 0; let part = 0; let seen = 0; let j = i; let last = i - 1;
    for (; j < words.length; j++) {
      const word = words[j];
      if (/^(\s+|-|)$/.test(word)) continue;
      if (word in WHOLE) part += WHOLE[word];
      else if (word in ONES) part += ONES[word];
      else if (word in TENS) part += TENS[word];
      else if (word in TIMES && (seen || word === 'hundred' || word === 'thousand')) { if (TIMES[word] === 100) part = (part || 1) * 100; else { total += (part || 1) * TIMES[word]; part = 0; } }
      else if (seen && /^(na|and|at)$/.test(word) && (words[j + 2] in TIMES || (/^(and|at)$/.test(word) && part >= 100 && part % 100 === 0 && (words[j + 2] in TENS || words[j + 2] in ONES)))) continue;
      else break;
      seen += 1; last = j;
    }
    const value = total + part;
    if (seen && (value >= 20 || /^(pesos?|piso|php)\b/.test(words.slice(last + 1).join('').trim()))) { out.push(String(value)); i = last; } else out.push(words[i]);
  }
  return out.join('');
}

// ---------- Days ----------

const MONTHS = [['jan', 'january', 'enero'], ['feb', 'february', 'pebrero'], ['mar', 'march', 'marso'], ['apr', 'april', 'abril'], ['may', 'mayo'], ['jun', 'june', 'hunyo'], ['jul', 'july', 'hulyo'], ['aug', 'august', 'agosto'],
  ['sep', 'sept', 'september', 'setyembre'], ['oct', 'october', 'oktubre'], ['nov', 'november', 'nobyembre'], ['dec', 'december', 'disyembre']];
const MONTH = MONTHS.flat().sort((a, b) => b.length - a.length).join('|');
const monthOf = (name) => MONTHS.findIndex((names) => names.includes(name)) + 1;
const WEEKDAYS = [['sunday', 'linggo'], ['monday', 'lunes'], ['tuesday', 'martes'], ['wednesday', 'miyerkules'], ['thursday', 'huwebes'], ['friday', 'biyernes'], ['saturday', 'sabado']];
const COUNT = { a: 1, an: 1, one: 1, isang: 1, two: 2, dalawang: 2, three: 3, tatlong: 3, four: 4, five: 5, six: 6, seven: 7 };
const two = (n) => String(n).padStart(2, '0');

/**
 * The day something happened. `given` is false when no day was mentioned, and then it is today.
 * `future` is a day that hasn't come, `vague` one like "last week", `wrong` one that doesn't exist. `rest` is the text without it.
 */
export function readDay(text, today) {
  const found = (pattern, more) => ({ date: today, given: true, rest: blank(text, pattern), ...more });
  const dated = (pattern, year, month, day) => {
    const make = (y) => `${y}-${two(month)}-${two(day)}`;
    const full = year && (year < 100 ? 2000 + year : year);
    const now = Number(today.slice(0, 4));
    if (!isDate(make(full || now)) && !isDate(make(full || now - 1))) return found(pattern, { wrong: true });
    if (full) return found(pattern, { date: make(full), future: make(full) > today });
    if (make(now) <= today) return found(pattern, { date: make(now) });
    // Without a year, "Dec 25" said in January is last month's; "Jan 20" said on the 14th is still to come.
    const before = make(now - 1);
    return isDate(before) && before >= addDays(today, -180) ? found(pattern, { date: before }) : found(pattern, { date: make(now), future: true });
  };
  let m;
  if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(text))) return dated(m[0], Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = new RegExp(`\\b(?:on |noong |nung )?(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?![\\d,.]*\\d|k\\b| ?(?:pesos?|php|piso))(?:,? (20\\d\\d))?\\b`).exec(text))) return dated(m[0], Number(m[3]), monthOf(m[1]), Number(m[2]));
  if ((m = new RegExp(`\\b(?:on |noong |nung )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH})\\b(?:,? (20\\d\\d))?`).exec(text)) && !(m[2] === 'may' && !/\d(st|nd|rd|th)| of /.test(m[0]))) return dated(m[0], Number(m[3]), monthOf(m[2]), Number(m[1]));
  if ((m = /\b(?:on )?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/.exec(text))) return dated(m[0], Number(m[3]), Number(m[1]), Number(m[2]));
  if ((m = /\b(?:in |after )(\d+|a|one|two|three|four|five|six|seven) (day|week|month)s?\b/.exec(text))) return found(m[0], { future: true });
  if ((m = /\b(day after tomorrow|tomorrow|tonight|next (?:week|month|payday|year)|later|bukas|mamaya|sa susunod(?: na \w+)?|sa makalawa)\b/.exec(text))) return found(m[0], { future: true, date: /tomorrow|bukas/.test(m[0]) ? addDays(today, 1) : today });
  if ((m = /\b(day before yesterday|kamakalawa|noong isang araw|nung isang araw)\b/.exec(text))) return found(m[0], { date: addDays(today, -2) });
  if ((m = /\b(yesterday|kahapon|last night|kagabi)\b/.exec(text))) return found(m[0], { date: addDays(today, -1) });
  if ((m = /\b(\d+|a|an|one|isang|two|dalawang|three|tatlong|four|five|six|seven) (days?|weeks?|araw|linggo)(?: ago| na ang nakalipas| ang nakalipas)\b/.exec(text))) {
    return found(m[0], { date: addDays(today, -(COUNT[m[1]] ?? Number(m[1])) * (/week|linggo/.test(m[2]) ? 7 : 1)) });
  }
  const day = WEEKDAYS.findIndex(([english, tagalog]) => new RegExp(tagalog === 'linggo' ? `\\b${english}\\b|\\b(?:noong|nung) linggo\\b` : `\\b(${english}|${tagalog})\\b`).test(text));
  if (day >= 0) {
    m = new RegExp(`\\b(?:(?:on|last|this past|this|next|noong|nung|darating na|sa) )*(?:${WEEKDAYS[day].join('|')})\\b`).exec(text);
    if (/\bnext\b|darating/.test(m[0])) return found(m[0], { future: true });
    const date = addDays(startOfWeek(today, 0), day);
    return found(m[0], { date: date > today ? addDays(date, -7) : date });
  }
  if ((m = new RegExp(`\\b(?:last|nakaraang|nakaraan na|noong isang|nung isang) (?:week|month|linggo|buwan)\\b|\\b(?:in|noong|nung|last) (?:${MONTH})\\b`).exec(text))) return found(m[0], { vague: true });
  if ((m = /\b(?:on |noong |nung )?(?:the |ika-?)(\d{1,2})(?:st|nd|rd|th)?\b(?! month)/.exec(text)) && Number(m[1]) >= 1 && Number(m[1]) <= 31) {
    let date = `${today.slice(0, 7)}-${two(m[1])}`;
    if (!isDate(date) || date > today) date = `${addMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-${two(m[1])}`;
    return isDate(date) ? found(m[0], { date }) : found(m[0], { wrong: true });
  }
  if ((m = /\b(?:earlier today|today|this (?:morning|afternoon|evening)|just now|ngayong araw|ngayon(?!g)|kanina|kaninang \w+)\b/.exec(text))) return found(m[0], {});
  return { date: today, given: false, rest: text };
}

/** The stretch of time a question is about, or null when none was said. */
export function readPeriod(text, state) {
  const { today, settings } = state;
  const month = `${today.slice(0, 7)}-01`;
  const span = (start, end, label) => ({ start, end, label });
  const whole = (start, label) => span(start, [addDays(addMonths(start, 1), -1), today].sort()[0], label);
  let m;
  if ((m = /\b(?:last|past|nakaraang) (\d{1,3}) (days?|araw|weeks?|linggo|months?|buwan)\b/.exec(text))) {
    const n = Math.max(1, Number(m[1]));
    return span(/month|buwan/.test(m[2]) ? addMonths(today, -n) : addDays(today, 1 - n * (/week|linggo/.test(m[2]) ? 7 : 1)), today, `in the last ${n} ${/month|buwan/.test(m[2]) ? 'month' : /week|linggo/.test(m[2]) ? 'week' : 'day'}${n === 1 ? '' : 's'}`);
  }
  const week = startOfWeek(today, settings.week_start ?? 1);
  if (/\b(last|previous|nakaraang|nakaraan na|noong isang|nung isang) (week|linggo)\b/.test(text)) return span(addDays(week, -7), addDays(week, -1), 'last week');
  if (/\b(this|ngayong) (week|linggo)\b/.test(text)) return span(week, today, 'this week');
  if (/\b(last|previous|nakaraang|nakaraan na|noong isang|nung isang) (month|buwan)\b/.test(text)) return whole(addMonths(month, -1), 'last month');
  if (/\b(this|ngayong|current) (month|buwan)\b/.test(text)) return span(month, today, 'this month');
  if (/\b(last|previous|nakaraang) (cycle|cut-?off|payday|sahod|sweldo)\b/.test(text)) { const cycle = lastCycle(state); return span(cycle.start, cycle.end, 'last cycle'); }
  if (/\b(this|ngayong|current) (cycle|cut-?off)\b/.test(text)) return { ...thisCycle(state), end: today };
  if (/\b(this|ngayong) (year|taon)\b/.test(text)) return span(`${today.slice(0, 4)}-01-01`, today, 'this year');
  if (/\b(last|nakaraang) (year|taon)\b/.test(text)) { const y = Number(today.slice(0, 4)) - 1; return span(`${y}-01-01`, `${y}-12-31`, 'last year'); }
  if (/\b(all time|overall|so far|ever|kabuuan)\b/.test(text)) return span('0000-01-01', today, 'so far');
  const day = readDay(text, today);
  if (day.given && !day.future && !day.wrong && !day.vague) return span(day.date, day.date, day.date === today ? 'today' : day.date === addDays(today, -1) ? 'yesterday' : `on ${shortDate(day.date)}`);
  if ((m = new RegExp(`\\b(?:in|for|noong|nung|last|sa|ng) (${MONTH})\\b`).exec(text))) {
    let start = `${today.slice(0, 4)}-${two(monthOf(m[1]))}-01`;
    if (start > today) start = addMonths(start, -12);
    return whole(start, `in ${shortDate(start, true)}`);
  }
  return null;
}

export function lastCycle(state) {
  const now = cycleAt(state.settings, state.today);
  if (now.type === 'custom' || now.type === 'irregular') return { start: addDays(now.start, -30), end: addDays(now.start, -1) };
  return cycleAt(state.settings, addDays(now.start, -1));
}
/** The text without months and "last 7 days", so they are not taken for the name of something bought. */
export const withoutTime = (text) => blank(blank(text, new RegExp(`\\b(?:${MONTH})\\b`, 'g')), /\b(?:last|past|nakaraang) \d+ \w+\b/g);
export const thisCycle = (state) => { const { start, end } = cycleAt(state.settings, state.today); return { start, end, label: 'this cycle' }; };

// ---------- Amounts ----------

const PAYMENTS = /\b(\d+|two|three|four|five|six|nine|twelve)[\s-]*(?:months?|monthly|payments?|gives|times|buwan|hulog)\b/;
/** How many monthly payments were asked for. 1 when none were mentioned, null when it isn't possible. */
export function readPayments(text) {
  const match = PAYMENTS.exec(text);
  if (!match) return 1;
  const count = { ...COUNT, nine: 9, twelve: 12 }[match[1]] ?? Number(match[1]);
  return count >= 1 && count <= 60 ? count : null;
}

// Words that come right before a price, and never before a model number such as "iPhone 15".
const BEFORE = /\b(for|at|worth|cost|costs|is|ng|nang|na|halagang|spent|spend|paid|pay|save|ipon|received|earned|got|price|total|to|of|about|around|only|add|transfer|send|budget|sahod|sweldo)\s*$/;
const NUMBER = /(₱|\$|€|£|¥|\bphp ?|\bp(?=\d))?\s*(-\s*)?(₱|\$|€|£|¥)?(\d[\d,.]*\d|\d)\s*(k\b|thousand\b|libo(?:ng)?\b|hundred\b|daan\b|million\b|milyon\b)?/g;

/** Every number in the text that could be an amount, the likeliest first, each with what is wrong with it, if anything. */
export function amountsIn(typed, today = '2000-01-15') {
  let text = readDay(plain(typed), today).rest;
  for (const pattern of [PAYMENTS, /\b13th month\b/, /\d+(?:\.\d+)? ?%/g, /\b\d{1,2}(?::\d\d)? ?[ap]\.?m\b/g, /\b\d{1,2}:\d\d\b/g, /\bevery (?:the )?\d{1,2}(?:st|nd|rd|th)?\b/g, /\b\d+(?:st|nd|rd|th)\b/g, /\b(?:\d+x|x\d+)\b/g]) text = blank(text, pattern);
  const list = [];
  for (const m of text.matchAll(NUMBER)) {
    const before = text.slice(0, m.index + m[0].search(/\S/));
    const after = text.slice(m.index + m[0].length);
    if (/[a-z]$/.test(before) && !m[1]) continue; // part of a name, such as B612
    const marked = Boolean(m[1] || m[3] || /^\s*(?:pesos?|piso|php|usd|dollars?|euros?|yen|pounds?)\b/.test(after));
    const whole = m[4].replace(/[.,]$/, '');
    const times = { k: 1000, thousand: 1000, libo: 1000, libong: 1000, hundred: 100, daan: 100, million: 1e6, milyon: 1e6 }[m[5]] ?? 1;
    const fine = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(whole);
    const value = fine ? Math.round(Number(whole.replace(/,/g, '')) * times * 100) : null;
    const negative = Boolean(m[2]) && !/[a-z\d]$/.test(before);
    const problem = !fine ? 'form' : negative ? 'negative' : value === 0 ? 'zero' : value > MOST ? 'large' : times === 1 && /\.\d{3,}$/.test(whole) ? 'decimals' : null;
    const small = fine && !marked && times === 1 && /^\d{1,3}$/.test(whole);
    const thing = /^\s*(?:pcs?|pieces?|kg|kilos?|liters?|litro|piraso|(?!pesos)[a-z]+s)\b/.test(after);
    const counted = small && thing && Number(whole) <= 20;
    const few = small && Number(whole) <= 10 && /^\s*[a-z]/.test(after); // "2 pandesal 20"
    list.push({ value, problem, counted, score: (marked ? 10 : 0) + (times > 1 ? 4 : 0) + (BEFORE.test(before) ? 3 : 0) + (/[,.]/.test(whole) ? 2 : 0) - (small && thing ? 5 : few ? 4 : 0) - (small && /[a-z]\s*$/.test(before) && !BEFORE.test(before) ? 2 : 0) });
  }
  return list.filter((a) => !a.counted).sort((a, b) => b.score - a.score || (b.value ?? 0) - (a.value ?? 0)); // "3 shirts" says how many, not how much
}
export const readAmount = (text, today) => { const [first] = amountsIn(text, today); return first && !first.problem ? first.value : null; };

// A currency written next to a number. $ and "dollars" fit any of the dollar currencies.
const near = (signs, words) => new RegExp(`(?:${signs})\\s*\\d|\\d[\\d,.]*\\s*k?\\s*(?:${words})\\b`, 'i');
const TYPED = [
  [['PHP'], near('₱|\\bphp', 'php|pesos?|piso')], [['USD', 'SGD', 'AUD', 'CAD'], near('\\$|\\b(?:usd|sgd|aud|cad)', 'usd|sgd|aud|cad|dollars?')],
  [['EUR'], near('€|\\beur', 'eur|euros?')], [['GBP'], near('£|\\bgbp', 'gbp|pounds?')], [['JPY'], near('¥|\\bjpy', 'jpy|yen')],
];
export const otherCurrency = (text, code) => { const found = TYPED.filter(([, pattern]) => pattern.test(text)); return found.length > 0 && !found.some(([codes]) => codes.includes(code)); };

// ---------- What kind of message it is ----------

const ASKS = /^(?:so |and |then |hey |hi |hello |montra,? |please |pls |eh |e )*(?:how|what|whats|what's|when|which|where|who|why|is|are|am|do|does|did|can|could|should|would|will|have|has|may i|any|magkano|ilan|ilang|kailan|ano|anong|alin|aling|saan|sino|bakit|paano|pwede|puwede|kaya|meron|kamusta|kumusta|check|show|list|tell me|give me|pakita|ipakita|tingnan)\b|\bba\b|\?\s*$/;
const PLEASE = /^(?:please |pls |hey |montra,? )*(?:can|could|would|pwede|puwede|paki\w*)\b.*\b(?:add|record|log|put|ilagay|lagay|itala|i-?record|i-?add)\b/;
export const isQuestion = (text) => ASKS.test(text) && !PLEASE.test(text);
export const isNo = (text) => /\b(?:didn'?t|did not|haven'?t|have not|hasn'?t|don'?t|do not|never|not yet|hindi|huwag|wag|di pa|wala pa)\b/.test(text);
export const saysSpent = (text) => /\b(?:spent|spend|bought|paid|pay|cost|ordered|used|gastos|gumastos|nagastos|ginastos|bumili|binili|nabili|bayad|nagbayad|binayaran|kumain|nag-?\s?(?:grab|jeep|taxi|angkas|order|load|lunch|dinner|coffee|kape))\b/.test(text);
export const saysPaid = (text) => /\b(?:paid|pay|settled|bayad|nagbayad|binayaran|nabayaran|bayaran|magbayad)\b/.test(text);
export const saysReceived = (text) => /\b(?:received|receive|earned|got paid|got my|salary|sahod|sumahod|sweldo|sumweldo|allowance|income|natanggap|nakatanggap|tumanggap|kinita|kumita|bonus|13th month|refund|refunded|cashback|gave me|sent me|binigyan ako|bigay ni|padala ni)\b/.test(text)
  && !/\b(?:spent|bought|gumastos|bumili|binili|ordered)\b/.test(text);

// ---------- Names the person uses ----------

const GENERIC = ['and', 'the', 'bill', 'bills', 'monthly', 'for', 'fund', 'account', 'bank', 'card', 'credit', 'wallet', 'savings', 'saving', 'family', 'hand', 'other', 'new', 'my'];
const wordsOf = (name) => plain(name).split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !GENERIC.includes(word));
const has = (text, word) => new RegExp(`\\b${word}`).test(text);
/** The item whose name is said most completely. */
function named(list, text, extra = () => null) {
  const scored = list.map((item) => {
    const words = wordsOf(item.name);
    const whole = plain(item.name).length > 2 && text.includes(plain(item.name));
    return [item, whole ? 100 : words.filter((word) => has(text, word)).length + (extra(item)?.test(text) ? 1 : 0)];
  }).filter(([, score]) => score > 0).sort((a, b) => b[1] - a[1]);
  return scored.map(([item]) => item);
}

export function findAccount(typed, accounts, asking = false) {
  const text = blank(typed, /\bcash ?(?:in|out|back)\b/g);
  // "cash" is also just a word for money, so it only means the account when it is paid with.
  const said = asking || /\b(?:in|with|by|using|gamit(?: ang)?|from|to|sa|via|thru|through|paid) cash\b|\bcash$/.test(text) ? text : blank(text, /\bcash\b/g);
  return named(accounts, said)[0] ?? null;
}
const cutAccount = (text, account) => (account ? wordsOf(account.name).reduce((left, word) => blank(left, new RegExp(`(?:\\b(?:using|with|via|gamit|through|thru|from|galing|into|to|by|sa|in|on|charged to|my|ang|yung|ko)\\s+)*\\b${word}\\w*(?:\\s+(?:account|card|wallet|savings|on hand))?`, 'g')), text) : text);

const BILL_WORDS = [[/electric|meralco|power/i, /\b(?:kuryente|electric\w*|meralco|power bill)\b/], [/water|maynilad|manila water/i, /\b(?:tubig|water|maynilad)\b/], [/rent|dorm|boarding|apartment/i, /\b(?:rent|renta|upa|dorm)\b/],
  [/internet|wi-?fi|pldt|converge|fiber/i, /\b(?:internet|wi-?fi|pldt|converge|fiber)\b/], [/load|mobile|globe|smart/i, /\b(?:load|globe|smart)\b/], [/tuition|school/i, /\b(?:tuition|matrikula)\b/]];
export const findBills = (text, bills) => named(bills.filter((b) => !b.paid && (!/\bplan\b/i.test(b.name) || text.includes(plain(b.name)))), text, (bill) => BILL_WORDS.find(([name]) => name.test(bill.name))?.[1]);
export const findGoals = (text, goals) => named(goals, text);

export const FOOD = /food|order|deliver|eat|dining|meal/i;
export const TRAVEL = /transport|commut|travel|fare/i;
// What people buy, and the kinds of category it belongs to, best first.
const TOPICS = [
  ['groceries', /grocer|palengke|supermarket|puregold|savemore|bigas|\bmarket\b/, [/grocer|market/i, /necess|household/i, FOOD]],
  ['food', /food|pagkain|lunch|dinner|breakfast|almusal|tanghalian|hapunan|merienda|meryenda|snack|coffee|kape|milk ?tea|restaurant|\border|jollibee|mcdo|\bkfc\b|chowking|inasal|starbucks|panda|kumain|\bkain\b|\beat|\bmeal|\bulam|pizza|burger|fries|siomai|samgyup|ice cream|\bbaon|cand(?:y|ies)|cake|bread|tinapay|\brice\b|taho\b|pandesal|kwek|fishball|isaw|turon|lugaw|\bpares\b|\bmami\b|silog|softdrink|juice|chichirya/, [FOOD, /grocer/i]],
  ['transportation', /\brides?\b|\bgrab\b|taxi|jeep|\bbus\b|\bmrt\b|\blrt\b|tricycle|\btrike|\bfare|pamasahe|\bgas\b|gasolina|commut|angkas|joyride|move ?it|transpo|parking|\btoll\b|ferry/, [TRAVEL, /\bgas\b|car\b/i]],
  ['health', /medicine|gamot|vitamin|doctor|doktor|pharmacy|hospital|ospital|check-?up|dentist/, [/health|medic/i, /vitamin/i]],
  ['load', /\bload\b|prepaid|\bdata\b|gosurf/, [/load|data|phone|mobile/i]],
  ['school', /school|tuition|\bbooks?\b|notebook|project|print|xerox|photocopy/, [/school|educ/i]],
  ['clothes', /cloth|damit|shirt|shoes|sapatos|pants|dress|jacket|shopee|lazada|shein/, [/cloth|fashion|shop/i]],
  ['personal care', /skin ?care|make ?up|haircut|gupit|salon|parlor|perfume/, [/skin|beauty|hair|care/i]],
  ['fun', /movie|\bsine\b|\bgames?\b|\bgym\b|hobby|concert|party|inuman|\bgala\b/, [/fun|personal|activit|leisure|entertain|outing/i]],
  ['household', /\bsoap|shampoo|toiletr|laundry|labada|sabon|detergent|tissue/, [/necess|household|home/i, /other/i]],
  ['pets', /\bpets?\b|dog food|cat food|\bvet\b/, [/pet/i]], ['gifts', /\bgift|regalo/, [/gift/i]], ['family', /padala|remit|\b(?:mama|papa|mom|dad|nanay|tatay|family|pamilya)\b/, [/famil|padala/i]],
];
export const topicOf = (text) => TOPICS.find(([, words]) => words.test(text))?.[0] ?? null;

/** Every category a question can mean: one said by name, or all that fit what was said. */
export function categoriesFor(text, categories) {
  const exact = categories.filter((c) => text.includes(plain(c.name)));
  if (exact.length) return exact;
  for (const [, words, wanted] of TOPICS) {
    if (!words.test(text)) continue;
    for (const kind of wanted) { const list = categories.filter((c) => kind.test(c.name)); if (list.length) return list; }
  }
  return named(categories, text);
}
/** The one category an expense belongs to. What the person chose before for the same thing comes before any rule. */
export function guessCategory(text, state, date, note = '') {
  const { categories } = state;
  const exact = categories.find((c) => text.includes(plain(c.name)));
  if (exact) return exact;
  if (note && state.settings.preferences.use?.history !== false) {
    const uses = new Map();
    for (const t of state.transactions) if (t.type === 'expense' && !t.bill_due && t.category_id && plain(t.note) === plain(note)) uses.set(t.category_id, (uses.get(t.category_id) ?? 0) + 1);
    const [best] = [...uses].sort((a, b) => b[1] - a[1]);
    const chosen = best?.[1] >= 2 && categories.find((c) => c.id === best[0]);
    if (chosen) return chosen;
  }
  const list = categoriesFor(text, categories);
  const weekend = [0, 6].includes(dayOfWeek(date));
  return (topicOf(text) === 'food' && list.length > 1 && list.find((c) => /weekend/i.test(c.name) === weekend)) || list[0] || null;
}

// ---------- One or more things in a message ----------

/** "100 on lunch and 50 on jeep" is two entries; "milk and bread for 120" is one. */
export function clauses(text, today, alone = () => false) {
  const pieces = text.split(/\s*(?:;|\n|\+|&|(?<!\d),|,(?!\d)|\band\b|\btapos\b|\bthen\b|\bat\b(?=\s+\S+.*\d))\s*/).filter((piece) => piece.trim());
  const out = [];
  let waiting = '';
  for (const piece of pieces) {
    const full = amountsIn(piece, today).length > 0 || alone(piece);
    if (full) { out.push(waiting ? `${waiting} and ${piece}` : piece); waiting = ''; } else if (out.length) out[out.length - 1] += ` and ${piece}`; else waiting = waiting ? `${waiting} and ${piece}` : piece;
  }
  return out.length > 1 ? out.slice(0, 6) : [text];
}

const FILLER = new RegExp(`\\b(?:${['i', "i've", 'we', 'just', 'also', 'have', 'had', 'spent', 'spend', 'bought', 'paid', 'pay', 'cost', 'costs', 'ordered', 'used', 'add', 'record', 'log', 'please', 'pls', 'can', 'could', 'you', 'an?', 'the', 'my', 'some', 'on', 'for', 'at', 'to', 'in', 'of', 'with', 'using', 'worth', 'only', 'about', 'around', 'total', 'expense', 'pesos?', 'php', 'piso', 'and',
  'ako', 'ko', 'akong', 'ng', 'nang', 'sa', 'na', 'ang', 'yung', 'mga', 'po', 'lang', 'kasi', 'naman', 'gumastos', 'nagastos', 'ginastos', 'gastos', 'ate', 'may', 'kay', 'bumili', 'binili', 'nabili', 'nagbayad', 'binayaran', 'bayad', 'kumain', 'nag', 'halagang', 'paki', 'pwede', 'ba', 'noong', 'nung', 'received', 'earned', 'got', 'from', 'actually', 'make it'].join('|')})\\b`, 'g');
/** What is left once the amount, day, account and small words are taken out: "Milk tea". */
export function noteOf(text, today, account) {
  let left = cutAccount(readDay(text, today).rest, account).replace(/\b(?:at )?\d{1,2}(?::\d\d)? ?[ap]\.?m\b/g, ' ');
  left = left.replace(/(?:₱|\$|€|£|¥|\bphp ?|\bp(?=\d))\s*[\d,.]+\s*k?\b/g, ' ').replace(/\b\d[\d,.]*\s*(?:k\b|pesos?\b|php\b)/g, ' ');
  const [first] = amountsIn(text, today);
  if (first?.value != null) left = left.replace(/\b\d[\d,.]*\b/g, (found) => (Math.round(Number(found.replace(/,/g, '')) * 100) === first.value ? ' ' : found));
  left = left.replace(/\bnag-(?=[a-z])/g, '').replace(FILLER, ' ').replace(/[^a-z0-9' &-]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s'&-]+|[\s'&-]+$/g, '');
  if (!/[a-z]/.test(left)) return '';
  const short = left.length > 60 ? `${left.slice(0, 60).replace(/\s\S*$/, '')}` : left;
  return short[0].toUpperCase() + short.slice(1);
}

/** The next date for "every 15", "due on the 20th" or "due Jan 20", for a bill that is being added. */
export function readDue(text, today) {
  const day = readDay(text, today);
  if (day.wrong) return null;
  const every = /\b(?:every|tuwing|kada)\s+(?:the |ika-?)?(\d{1,2})(?:st|nd|rd|th)?\b/.exec(text) ?? /\b(?:the |ika-?)(\d{1,2})(?:st|nd|rd|th)?\b/.exec(text);
  if (every && Number(every[1]) >= 1 && Number(every[1]) <= 31) {
    const due = addMonths(today, 0, Number(every[1]));
    return due >= today ? due : addMonths(today, 1, Number(every[1]));
  }
  if (!day.given || (day.future && day.date === today)) return null;
  return day.date >= today ? day.date : addMonths(today, dayOf(day.date) >= dayOf(today) ? 0 : 1, dayOf(day.date));
}
