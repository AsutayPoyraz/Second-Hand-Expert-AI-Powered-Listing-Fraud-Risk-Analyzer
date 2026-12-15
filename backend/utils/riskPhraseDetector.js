'use strict';

const RISKY_PHRASES = [
  { phrase: 'kapora', level: 'yüksek' },
  { phrase: 'havale önce', level: 'yüksek' },
  { phrase: 'depozito', level: 'yüksek' },
  { phrase: 'güvenli ödeme sitesi', level: 'yüksek' },
  { phrase: 'kargo ile gönder', level: 'orta' },
  { phrase: 'acil satılık', level: 'düşük' }
];

function normalizeTurkishText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[ıİ]/g, 'i')
    .replace(/[şŞ]/g, 's')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[üÜ]/g, 'u')
    .replace(/[öÖ]/g, 'o')
    .replace(/[çÇ]/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function detectRiskyPhrases(text) {
  const normalizedText = ` ${normalizeTurkishText(text)} `;
  return RISKY_PHRASES.filter(({ phrase }) =>
    normalizedText.includes(` ${normalizeTurkishText(phrase)} `)
  ).map(({ phrase, level }) => ({ phrase, level }));
}

module.exports = { normalizeTurkishText, detectRiskyPhrases, RISKY_PHRASES };
