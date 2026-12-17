'use strict';

const ETH_EPOCH_JDN = 1723856;

const ETH_MONTHS_EN = [
  'Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit',
  'Megabit', 'Miazia', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'
];

const ETH_MONTHS_AM = [
  'መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት',
  'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ'
];

function gregorianToJdn(gy, gm, gd) {
  const a = Math.floor((14 - gm) / 12);
  const y = gy + 4800 - a;
  const m = gm + 12 * a - 3;
  return (
    gd +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

function jdnToEthiopian(jdn) {
  const r = (jdn - ETH_EPOCH_JDN) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((jdn - ETH_EPOCH_JDN) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  const month = Math.floor(n / 30) + 1;
  const day = (n % 30) + 1;
  return { year, month, day };
}

function ethiopianToJdn(ey, em, ed) {
  return ETH_EPOCH_JDN + 365 * ey + Math.floor(ey / 4) + 30 * (em - 1) + ed - 1;
}

function jdnToGregorian(jdn) {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  return { year, month, day };
}

function toEthiopian(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const jdn = gregorianToJdn(d.getFullYear(), d.getMonth() + 1, d.getDate());
  return jdnToEthiopian(jdn);
}

function ethiopianToDate(ey, em, ed) {
  const jdn = ethiopianToJdn(ey, em, ed);
  const g = jdnToGregorian(jdn);
  return new Date(g.year, g.month - 1, g.day);
}

function daysBetweenEthiopian(ec1, ec2) {
  return ethiopianToJdn(ec2.year, ec2.month, ec2.day) - ethiopianToJdn(ec1.year, ec1.month, ec1.day);
}

function getMonthName(month, lang = 'en') {
  const idx = month - 1;
  if (lang === 'am') return ETH_MONTHS_AM[idx] || '';
  return ETH_MONTHS_EN[idx] || '';
}

function formatEthiopianDate(ec, lang = 'en') {
  const mName = getMonthName(ec.month, lang);
  return lang === 'am'
    ? `${mName} ${ec.day}፣ ${ec.year} ዓ.ም`
    : `${mName} ${ec.day}, ${ec.year} E.C.`;
}

function getCurrentEthiopianYear(dateInput = new Date()) {
  return toEthiopian(dateInput).year;
}

module.exports = {
  ETH_MONTHS_EN,
  ETH_MONTHS_AM,
  toEthiopian,
  ethiopianToDate,
  ethiopianToJdn,
  daysBetweenEthiopian,
  getMonthName,
  formatEthiopianDate,
  getCurrentEthiopianYear
};
