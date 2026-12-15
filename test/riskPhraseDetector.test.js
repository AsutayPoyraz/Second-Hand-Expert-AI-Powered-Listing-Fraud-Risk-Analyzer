'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTurkishText, detectRiskyPhrases } = require('../backend/utils/riskPhraseDetector');

test('Türkçe normalizasyon harf biçimini ve aksan farklarını eşitler', () => {
  assert.equal(normalizeTurkishText('İlan: GÜVENLİ ÖDEME, Kargo!'), 'ilan guvenli odeme kargo');
  assert.equal(normalizeTurkishText('ISIK, ŞAŞI, GÖĞÜS, ÇİÇEK'), 'isik sasi gogus cicek');
});

test('riskli ifadeler büyük/küçük harf ve Türkçe karakter farkıyla yakalanır', () => {
  const found = detectRiskyPhrases(
    'KAPORA isteği; HAVALE ÖNCE, kargo ile gönder! ACİL SATILIK, DEPOZİTO ve GÜVENLİ ÖDEME SİTESİ'
  );
  assert.deepEqual(found, [
    { phrase: 'kapora', level: 'yüksek' },
    { phrase: 'havale önce', level: 'yüksek' },
    { phrase: 'depozito', level: 'yüksek' },
    { phrase: 'güvenli ödeme sitesi', level: 'yüksek' },
    { phrase: 'kargo ile gönder', level: 'orta' },
    { phrase: 'acil satılık', level: 'düşük' }
  ]);
});

test('kelime sınırları korunur ve boş metin eşleşme üretmez', () => {
  assert.deepEqual(detectRiskyPhrases('kaporasız, acil satılık değildir'), [
    { phrase: 'acil satılık', level: 'düşük' }
  ]);
  assert.deepEqual(detectRiskyPhrases(''), []);
});

test('kapora büyük/küçük harf varyasyonlarında aynı şekilde yakalanır', () => {
  for (const text of ['KAPORA', 'kapora', 'Kapora']) {
    assert.deepEqual(detectRiskyPhrases(text), [{ phrase: 'kapora', level: 'yüksek' }]);
  }
});

test('havale önce ifadesindeki fazla boşluk ve noktalama normalize edilir', () => {
  for (const text of ['havale  önce', 'havale-önce', 'HAVALE, ÖNCE']) {
    assert.deepEqual(detectRiskyPhrases(text), [{ phrase: 'havale önce', level: 'yüksek' }]);
  }
});

test('kapak ve kaporta gibi benzer sözcükler yanlış pozitif üretmez', () => {
  assert.deepEqual(detectRiskyPhrases('Kapak ve kaporta kontrol edildi.'), []);
});

test('boş, null ve uzun alakasız metinler hata atmadan boş sonuç döndürür', () => {
  assert.doesNotThrow(() => {
    assert.deepEqual(detectRiskyPhrases(''), []);
    assert.deepEqual(detectRiskyPhrases(null), []);
    assert.deepEqual(detectRiskyPhrases('alakasız '.repeat(100_000)), []);
  });
});
