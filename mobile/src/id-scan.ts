import { idTypeByCode } from './id-types';

// Reads beneficiary details from the text recognized on the front of a Philippine ID.
// Results are suggestions only: the person reviews and corrects every field before saving.

export type ScannedId = {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  birthDate?: string;
  address?: string;
  idNumber?: string;
};

// "Name" as the reader may misread it on a card ("Nare", "Narne", "Nane").
const NAME = String.raw`(?:name|nare|narne|nane|narme|nmae)`;
const label = (source: string, flags = 'i') => new RegExp(source.replaceAll('NAME', NAME), flags);
const LABELS = {
  last: label(String.raw`^(?:(?:apelyido|last\s*NAME|surname|family\s*NAME|apelyedo)[\s/:.,-]*)+`),
  first: label(String.raw`^(?:(?:mga\s*pangalan|given\s*NAMEs?|first\s*NAME|pangalan)[\s/:.,-]*)+`),
  middle: label(String.raw`^(?:(?:gitnang\s*apelyido|middle\s*NAME)[\s/:.,-]*)+`),
  // Driver's licence and some LGU IDs print "Last Name, First Name, Middle Name" above one value line.
  combinedHeading: label(String.raw`^last\s*NAME\s*[,.]?\s*first\s*NAME\s*[,.]?\s*middle\s*NAME\s*\.?$`),
  name: label(String.raw`^(?:(?:full\s*NAME|NAME|pangalan)[\s/:.,-]*)+`),
  birth: /(?:petsa\s*ng\s*kapanganakan|date\s*of\s*birth|birth\s*date|birthdate|birthday|kaarawan|\bdob\b)[\s/:.,-]*/i,
  address: /^(?:(?:tirahan|address|home\s*address|permanent\s*address)[\s/:.,-]*)+/i,
};
const ANY_LABEL = label(String.raw`^(apelyido|last\s*NAME|surname|given\s*NAMEs?|first\s*NAME|mga\s*pangalan|gitnang|middle\s*NAME|petsa|date\s*of|birth|sex|kasarian|nationality|address|tirahan|blood|civil|status|height|weight|expir|valid|issued|signature|lagda|agency|restriction|condition|eyes|id\s*no|pcn|crn|tin)`);
// A field heading anywhere in a value, such as the rest of "Last Name. First Nare. Middle Name", is never a name.
const NAME_HEADING = label(String.raw`\b(?:first|last|middle|given|family|sur)\s*NAMEs?\b|\b(?:apelyido|pangalan|gitnang)\b`);
const HEADER_NOISE = /republi[ck]|pilipinas|philippines|identification|national\s*id|department|office|senior\s*citizen|social\s*security|driver|license|card|osca|city\s*of|municipality\s*of|province\s*of|lungsod|bayan/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SURNAME_PARTICLES = new Set(['de', 'del', 'dela', 'della', 'delas', 'delos', 'la', 'las', 'los', 'san', 'santa', 'sta', 'sto', 'santo', 'van', 'von', 'y']);

const clean = (line: string) => line.replace(/[|_*"`~^]+/g, ' ').replace(/\s+/g, ' ').trim();
const letters = (text: string) => text.match(/\p{L}/gu)?.length ?? 0;

/** "DELA CRUZ" -> "Dela Cruz", keeping hyphens and apostrophes. */
export function titleCase(text: string) {
  return text.toLocaleLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase());
}

function nameValue(raw: string | undefined) {
  if (!raw) return undefined;
  const value = raw.replace(/[^\p{L}\p{M} .'-]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^[.'-]+|[ '-]+$/g, '');
  if (letters(value) < 2 || value.length > 60 || HEADER_NOISE.test(value) || ANY_LABEL.test(value) || NAME_HEADING.test(value)) return undefined;
  return titleCase(value);
}

function validDate(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day);
  const ok = year >= 1900 && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day && date <= new Date();
  return ok ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : undefined;
}
const monthIndex = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/** Every calendar date written in a line, in the formats used on Philippine IDs. */
export function datesIn(line: string): string[] {
  const found: string[] = [];
  const add = (value: string | undefined) => { if (value) found.push(value); };
  for (const m of line.matchAll(/\b(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})\b/g)) add(validDate(+m[1], +m[2], +m[3]));
  for (const m of line.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) add(validDate(+m[3], +m[1], +m[2]) ?? validDate(+m[3], +m[2], +m[1]));
  for (const m of line.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) if (monthIndex(m[1])) add(validDate(+m[3], monthIndex(m[1]), +m[2]));
  for (const m of line.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})(?:\/[A-Za-z]{3,4})?\.?,?\s+(\d{4})\b/g)) if (monthIndex(m[2])) add(validDate(+m[3], monthIndex(m[2]), +m[1]));
  return found;
}

/** Value printed after a label: the rest of the label line, or the next line that is not another label. */
function valueAfter(lines: string[], label: RegExp, accept: (value: string) => boolean = (v) => letters(v) >= 2) {
  for (let i = 0; i < lines.length; i++) {
    const match = label.exec(lines[i]);
    if (!match) continue;
    const rest = clean(lines[i].slice(match.index + match[0].length));
    if (rest && accept(rest)) return { value: rest, index: i };
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      if (ANY_LABEL.test(lines[j]) && !accept(lines[j].replace(ANY_LABEL, ''))) break;
      if (accept(lines[j])) return { value: lines[j], index: j };
    }
  }
  return undefined;
}

/** Splits a full name such as "DELA CRUZ, JUAN PEDRO" or "JUAN P. DELA CRUZ". */
export function splitFullName(full: string): Pick<ScannedId, 'firstName' | 'middleName' | 'lastName'> {
  const text = full.replace(/\s+/g, ' ').trim();
  if (text.includes(',')) {
    const [last, ...restParts] = text.split(',');
    const rest = restParts.join(' ').trim().split(' ').filter(Boolean);
    const middle = rest.length >= 2 && rest[rest.length - 1].replace('.', '').length > 1 ? rest.pop() : undefined;
    if (rest.length && /^\p{L}\.?$/u.test(rest[rest.length - 1])) rest.pop();
    return { lastName: nameValue(last), firstName: nameValue(rest.join(' ')), middleName: nameValue(middle) };
  }
  const words = text.split(' ').filter(Boolean);
  if (words.length < 2) return {};
  const initial = words.findIndex((word, index) => index > 0 && /^\p{L}\.?$/u.test(word));
  if (initial > 0 && initial < words.length - 1) {
    return { firstName: nameValue(words.slice(0, initial).join(' ')), lastName: nameValue(words.slice(initial + 1).join(' ')) };
  }
  let start = words.length - 1;
  while (start > 1 && SURNAME_PARTICLES.has(words[start - 1].toLowerCase())) start--;
  return { firstName: nameValue(words.slice(0, start).join(' ')), lastName: nameValue(words.slice(start).join(' ')) };
}

// The reader often mistakes these letters for digits inside an ID number.
const DIGIT_LOOKALIKES: Record<string, string> = { O: '0', o: '0', Q: '0', D: '0', I: '1', i: '1', l: '1', L: '1', S: '5', s: '5', B: '8', Z: '2', z: '2' };
const DIGIT_SLOT = `[0-9${Object.keys(DIGIT_LOOKALIKES).join('')}]`;
const toDigit = (ch: string) => /\d/.test(ch) ? ch : DIGIT_LOOKALIKES[ch];
const DATE_TEXT = [/\b\d{4}[/.-]\d{1,2}[/.-]\d{1,2}\b/g, /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/g,
  /\b[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}\b/g, /\b\d{1,2}\s+[A-Za-z]{3,9}(?:\/[A-Za-z]{3,4})?\.?,?\s+\d{4}\b/g];

/**
 * Finds a number laid out as `format` ("####-####-####-####", "L##-##-######"), whether the separators were read
 * as dashes, spaces, dots or not at all and even across a line break, and returns it in that layout.
 */
export function numberInFormat(text: string, format: string) {
  const groups = format.split('-');
  const body = groups.map((group) => [...group].map((slot) => slot === 'L' ? '[A-Za-z]' : DIGIT_SLOT).join('')).join('\\s?[-.]?\\s?');
  const slots = groups.join('');
  for (const match of text.matchAll(new RegExp(`(?:^|[^0-9A-Za-z])(${body})(?![0-9A-Za-z])`, 'g'))) {
    const chars = match[1].replace(/[\s.-]/g, '');
    const digitSlots = [...slots].filter((slot) => slot === '#').length;
    const realDigits = [...chars].filter((ch, index) => slots[index] === '#' && /\d/.test(ch)).length;
    // Mostly real digits, so a word that happens to fit the layout is not taken for a number.
    if (chars.length !== slots.length || realDigits < digitSlots * 0.75) continue;
    const value = [...chars].map((ch, index) => slots[index] === '#' ? toDigit(ch) : ch.toUpperCase()).join('');
    let start = 0;
    return groups.map((group) => value.slice(start, start += group.length)).join('-');
  }
  return undefined;
}

/** The ID number in a line that also holds other values, such as "G01-23-456789 2030/03/31 G01". */
function numberIn(line: string) {
  let text = line;
  for (const date of DATE_TEXT) text = text.replace(date, ' ');
  const tokens = text.split(/\s+/).map((token) => token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''));
  for (let i = 0; i < tokens.length; i++) {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(tokens[i]) || (tokens[i].match(/\d/g)?.length ?? 0) < 3) continue;
    // Numbers printed in spaced groups, such as "2024 00123", continue in the next all-digit tokens.
    let value = tokens[i];
    while (tokens[i + 1] && /^\d{2,}$/.test(tokens[i + 1]) && value.length < 30) value += ` ${tokens[++i]}`;
    const letters = value.match(/[A-Za-z]/g)?.length ?? 0;
    // A number misread with a letter or two ("2O24-00123") gets its digits back; a leading code such as "G01" stays.
    if (letters && letters <= 2) {
      let afterDigit = false;
      value = [...value].map((ch) => {
        if (/\d/.test(ch)) afterDigit = true;
        return afterDigit && /[A-Za-z]/.test(ch) ? DIGIT_LOOKALIKES[ch] ?? ch : ch;
      }).join('');
    }
    if (value.length >= 4 && value.length <= 30) return value.toUpperCase();
  }
  return undefined;
}

function idNumber(lines: string[], idType: string) {
  const type = idTypeByCode(idType);
  const text = lines.join('\n').replace(/[‐-―−]/g, '-');
  for (const format of type?.numberFormats ?? []) {
    const found = numberInFormat(text, format);
    if (found) return found;
  }
  if (type?.pattern) {
    const match = type.pattern.exec(text.toUpperCase());
    if (match) return match[0];
  }
  // Otherwise the number printed after its label: on the label line, or a few lines on when the labels of one row
  // ("License No.  Expiration Date  Agency Code") are read before their values.
  const label = type?.numberLabel ?? /\b(ID\s*No|No\.)\b/i;
  const normalized = text.split('\n');
  for (let i = 0; i < normalized.length; i++) {
    const match = label.exec(normalized[i]);
    if (!match) continue;
    const rest = numberIn(normalized[i].slice(match.index + match[0].length));
    if (rest) return rest;
    for (let j = i + 1; j < Math.min(normalized.length, i + 5); j++) {
      const value = numberIn(normalized[j]);
      if (value) return value;
    }
  }
  return undefined;
}

export function parseIdText(rawLines: string[], idType: string): ScannedId {
  const lines = rawLines.map(clean).filter(Boolean);
  const result: ScannedId = {};
  const isName = (value: string) => !/,/.test(value) && !!nameValue(value);
  const headingIndex = lines.findIndex((line) => LABELS.combinedHeading.test(line));
  const separate = lines.filter((_, index) => index !== headingIndex);

  result.lastName = nameValue(valueAfter(separate, LABELS.last, isName)?.value);
  result.firstName = nameValue(valueAfter(separate, LABELS.first, isName)?.value);
  result.middleName = nameValue(valueAfter(separate, LABELS.middle, isName)?.value);

  if (!result.lastName || !result.firstName) {
    const combined = headingIndex >= 0 && lines[headingIndex + 1] && /,/.test(lines[headingIndex + 1])
      ? lines[headingIndex + 1]
      : valueAfter(lines.filter((line) => !LABELS.last.test(line) && !LABELS.first.test(line)), LABELS.name, (v) => letters(v) >= 4 && /\s/.test(v.trim()))?.value
        ?? lines.find((line) => /^[\p{L}\p{M} .'-]+,\s*[\p{L}\p{M} .'-]+$/u.test(line) && letters(line) >= 5 && !HEADER_NOISE.test(line));
    if (combined) {
      const split = splitFullName(combined);
      result.lastName ??= split.lastName;
      result.firstName ??= split.firstName;
      result.middleName ??= split.middleName;
    }
  }

  const birth = valueAfter(lines, LABELS.birth, (v) => datesIn(v).length > 0);
  result.birthDate = birth ? datesIn(birth.value)[0] : undefined;
  if (!result.birthDate) {
    // Without a label, the birth date is the earliest date on the card; issue and expiry dates come later.
    const all = lines.flatMap(datesIn).filter((date) => Date.parse(date) < Date.now() - 365 * 864e5).sort();
    result.birthDate = all[0];
  }

  const address = valueAfter(lines, LABELS.address, (v) => letters(v) >= 4 && !ANY_LABEL.test(v));
  if (address) {
    const parts = [address.value];
    const next = lines[address.index + 1];
    const fieldWords = /\b(license|licence|expir\w*|agency|date|sex|nationality|signature|issued|valid|blood|no\.)/i;
    if (next && !ANY_LABEL.test(next) && !fieldWords.test(next) && letters(next) >= 4 && !datesIn(next).length && parts[0].length < 60) parts.push(next);
    const value = parts.join(' ').replace(/[^\p{L}\p{M}\d .,'#/-]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[ ,'#/-]+$/g, '');
    if (value.length >= 5) result.address = titleCase(value).slice(0, 120).trim();
  }

  result.idNumber = idNumber(lines, idType);
  for (const key of Object.keys(result) as (keyof ScannedId)[]) if (!result[key]) delete result[key];
  return result;
}
