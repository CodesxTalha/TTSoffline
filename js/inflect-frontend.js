// JavaScript port of the English text normaliser in owensong/Inflect-Nano-v2-ONNX
// (inflect_nano_v2_frontend.py, Apache-2.0). Python's `num2words` is replaced by a
// small English cardinal/ordinal converter.

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"], [1e3, "thousand"]];

function below1000(n) {
  const h = Math.floor(n / 100), r = n % 100, out = [];
  if (h) out.push(ONES[h] + " hundred");
  if (r) {
    if (h) out.push("and");
    out.push(r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? " " + ONES[r % 10] : ""));
  }
  return out.join(" ");
}

function cardinal(value) {
  let n = Math.floor(value);
  if (n === 0) return "zero";
  const parts = [];
  for (const [size, name] of SCALES) {
    if (n >= size) {
      const q = Math.floor(n / size);
      parts.push(below1000(q % 1000 || q) + " " + name);
      n -= q * size;
    }
  }
  if (n > 0) {
    if (parts.length && n < 100) parts.push("and");
    parts.push(below1000(n));
  }
  return parts.join(" ");
}

const ORDINAL_WORD = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };

function ordinal(value) {
  const words = cardinal(value).split(" ");
  const last = words.pop();
  words.push(ORDINAL_WORD[last] || (last.endsWith("y") ? last.slice(0, -1) + "ieth" : last + "th"));
  return words.join(" ");
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const WORD_OVERRIDES = {
  "Qwen3": "Qwen three", "Qwen": "Qwen", "PyTorch": "pie torch", "SQLite": "ess cue lite", "USB-C": "you ess bee see",
  "RTX 3060": "ar tee ex thirty sixty", "RTX 3090": "ar tee ex thirty ninety", "RTX 4090": "ar tee ex forty ninety",
  "RTX 5080": "ar tee ex fifty eighty", "RTX 5090": "ar tee ex fifty ninety",
};

const LETTER_NAMES = {
  A: "ay", B: "bee", C: "see", D: "dee", E: "ee", F: "eff", G: "gee", H: "aitch", I: "eye", J: "jay", K: "kay", L: "ell",
  M: "em", N: "en", O: "oh", P: "pee", Q: "cue", R: "ar", S: "ess", T: "tee", U: "you", V: "vee", W: "double you",
  X: "ex", Y: "why", Z: "zee",
};

const ABBREVIATIONS = {
  "Dr.": "doctor", "Mr.": "mister", "Mrs.": "missus", "Ms.": "miss", "Prof.": "professor", "St.": "saint",
  "vs.": "versus", "etc.": "et cetera", "e.g.": "for example", "i.e.": "that is",
};

const PUNCT = {
  "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": ", ", "\u2026": "...",
  "(": ", ", ")": ", ", "[": ", ", "]": ", ", "{": ", ", "}": ", ",
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (v, ord = false) => (ord ? ordinal(v) : cardinal(v)).replace(/-/g, " ").replace(/,/g, "");
const digitWords = (t) => [...t].filter((c) => /\d/.test(c)).map((c) => words(+c)).join(" ");
const identifierDigits = (t) => [...t].map((c, i) => (/\d/.test(c) ? (c === "0" && i > 0 ? "oh" : words(+c)) : null)).filter((x) => x !== null).join(" ");

function expandIdentifierToken(token) {
  const m = /^([A-Za-z]?)(\d+)([A-Za-z]?)$/.exec(token);
  if (!m) return token;
  const [, prefix, digits, suffix] = m;
  const out = [];
  if (prefix) out.push(LETTER_NAMES[prefix.toUpperCase()]);
  out.push(digits.length === 3 || digits.startsWith("0") ? identifierDigits(digits) : words(parseInt(digits, 10)));
  if (suffix) out.push(LETTER_NAMES[suffix.toUpperCase()]);
  return out.join(" ");
}

function expandMoney(_, raw) {
  const [dollars, cents = ""] = raw.replace(/,/g, "").split(".");
  const d = parseInt(dollars, 10);
  const out = [words(d), d === 1 ? "dollar" : "dollars"];
  if (cents) {
    const c = parseInt(cents.slice(0, 2).padEnd(2, "0"), 10);
    if (c) out.push("and", words(c), c === 1 ? "cent" : "cents");
  }
  return out.join(" ");
}

function expandDateSlash(whole, m, d, y) {
  const month = +m, day = +d, year = +y;
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return whole;
  return `${MONTHS[month - 1]} ${words(day, true)} ${words(year)}`;
}

function expandTime(_, h, m, suffix) {
  const minute = +m;
  const out = [words(+h)];
  if (minute === 0) out.push("o clock");
  else if (minute < 10) out.push("oh", words(minute));
  else out.push(words(minute));
  if (suffix) out.push(...suffix.toLowerCase().replace(/\./g, ""));
  return out.join(" ");
}

export function normalizeText(input) {
  let t = [...input].map((c) => PUNCT[c] ?? c).join("");
  t = t.replace(/\s+/g, " ").trim();

  for (const [src, dst] of Object.entries(WORD_OVERRIDES)) t = t.replace(new RegExp(`\\b${esc(src)}\\b`, "g"), dst);
  for (const [src, dst] of Object.entries(ABBREVIATIONS)) t = t.replace(new RegExp(`\\b${esc(src)}`, "gi"), dst);

  t = t.replace(/\b([A-Z])(?:\.([A-Z]))+\./g, (m) => (m.match(/[A-Z]/g) || []).join(" "));
  t = t.replace(/\b(apartment|apt\.?|suite|unit|room|flight|extension|order|invoice|locker|aisle|gate)\s+([A-Za-z]?\d{1,4}[A-Za-z]?)\b/gi,
    (_, label, id) => `${label} ${expandIdentifierToken(id)}`);
  t = t.replace(/\b(\d{3})(?=\s+(?:North|South|East|West)\b)/gi, (_, n) => identifierDigits(n));
  t = t.replace(/\$(\d[\d,]*(?:\.\d{1,2})?)/g, expandMoney);
  t = t.replace(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2}|19\d{2})\b/g, expandDateSlash);
  t = t.replace(/\b(\d{1,2}):(\d{2})\s*([AaPp]\.?\s*[Mm]\.?)?\b/g, expandTime);
  t = t.replace(/\b(\d{1,2})\s*([AaPp]\.?\s*[Mm]\.?)\b/g, (_, h, s) => `${words(+h)} ${[...s.replace(/[^A-Za-z]/g, "").toLowerCase()].join(" ")}`);
  t = t.replace(/\b(\d{3})-(\d{4})\b/g, (_, a, b) => `${digitWords(a)}, ${digitWords(b)}`);
  t = t.replace(/\b\d+(?:\.\d+){2,}\b/g, (m) => m.split(".").map((p) => words(parseInt(p, 10))).join(" point "));
  t = t.replace(/\b(\d+)\.(\d+)\b/g, (_, a, b) => `${words(parseInt(a, 10))} point ${digitWords(b)}`);
  t = t.replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_, n) => words(parseInt(n, 10), true));
  t = t.replace(/\b\d[\d,]*\b/g, (m) => {
    const v = m.replace(/,/g, "");
    return v.length >= 5 && !v.startsWith("20") ? digitWords(v) : words(parseInt(v, 10));
  });
  t = t.replace(/\b[A-Z]{2,}\b/g, (a) => [...a].map((c) => LETTER_NAMES[c] || c).join(" "));
  t = t.replace(/,(?:\s*,)+/g, ",").replace(/,\s*([.!?])/g, "$1").replace(/\s+([,;:.!?])/g, "$1").replace(/([,;:.!?])(?=\S)/g, "$1 ");
  return t.replace(/\s+/g, " ").trim();
}
