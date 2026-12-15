'use strict';

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.MARKET_DATA_TIMEOUT_MS = '5';
process.env.MARKET_DATA_MAX_RETRIES = '2';
process.env.LOG_LEVEL = 'silent';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMarketDataService } = require('../backend/services/marketDataService');
const { runAnalysis, setMarketDataProvider } = require('../backend/services/geminiService');

const GEMINI_REPORT = {
  analiz_ozeti_dusunceler: 'Test piyasa tahmini.',
  urun_tam_adi: 'Test telefon',
  piyasa_verisi: {
    ilan_fiyati: '20.000 TL',
    emsal_sayisi: 3,
    ortalama_ikinci_el_araligi: '240.000 - 260.000 TL',
    fiyat_durumu: 'Normal',
    yeterli_veri_var_mi: true
  },
  tespit_edilen_kusurlar_ve_kor_noktalar: [],
  metin_celiskileri_ve_kronik_riskler: [],
  saticiya_sorulacak_kanit_sorulari: ['Soru 1?', 'Soru 2?', 'Soru 3?', 'Soru 4?'],
  nihai_karar: { durum: 'FIRSAT', puan: '8/10', tek_cumlelik_hukum: 'Kontrol ederek alınabilir.' }
};

async function runWithMockedGemini(provider) {
  const originalFetch = global.fetch;
  global.fetch = async url => {
    assert.match(String(url), /generativelanguage\.googleapis\.com/);
    return new Response(JSON.stringify({
      candidates: [{
        content: { parts: [{ text: JSON.stringify(GEMINI_REPORT) }] },
        finishReason: 'STOP'
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  setMarketDataProvider(provider);
  try {
    return await runAnalysis({
      apiKey: 'mock-key',
      model: 'gemini-3.5-flash',
      category: 'ikinciel',
      name: 'Test telefon',
      price: 20_000,
      desc: '',
      images: []
    });
  } finally {
    setMarketDataProvider(null);
    global.fetch = originalFetch;
  }
}

test('piyasa kaynağı yoksa açık Gemini yedeği mesajı döner', async () => {
  const service = createMarketDataService();
  const result = await service.getPriceSummary({ productName: 'Telefon' });
  assert.equal(result.available, false);
  assert.match(result.message, /Gemini tahminiyle sınırlıdır/);
});

test('fiyat listesinden medyan ve aralık hesaplanır; geçersiz değerler atlanır', async () => {
  const service = createMarketDataService({
    provider: {
      name: 'Test kaynağı',
      getComparablePrices: async () => ['20.000', 30_000, 'hatalı', 50_000]
    },
    maxRetries: 0
  });
  const result = await service.getPriceSummary({ productName: 'Araç' });
  assert.deepEqual(result, {
    available: true,
    source: 'Test kaynağı',
    count: 3,
    median: 30_000,
    min: 20_000,
    max: 50_000
  });
});

test('geçici sağlayıcı hatası sınırlı sayıda yeniden denenir', async () => {
  let attempts = 0;
  const service = createMarketDataService({
    provider: {
      getComparablePrices: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('geçici bağlantı sorunu');
        return [10_000, 20_000];
      }
    },
    maxRetries: 1,
    timeoutMs: 100
  });
  const result = await service.getPriceSummary({ productName: 'Ürün' });
  assert.equal(attempts, 2);
  assert.equal(result.median, 15_000);
});

test('fiyat sağlayıcısı zaman aşımıyla sonlandırılır', async () => {
  const service = createMarketDataService({
    provider: { getComparablePrices: () => new Promise(() => {}) },
    maxRetries: 0,
    timeoutMs: 10
  });
  await assert.rejects(
    service.getPriceSummary({ productName: 'Ürün' }),
    error => error.code === 'MARKET_DATA_TIMEOUT'
  );
});

test('çift sayıda fiyatın medyanı ortadaki iki değerin ortalamasıdır', async () => {
  const service = createMarketDataService({
    provider: { getComparablePrices: async () => [40_000, 10_000, 30_000, 20_000] },
    maxRetries: 0
  });
  const result = await service.getPriceSummary({ productName: 'Ürün' });
  assert.equal(result.count, 4);
  assert.equal(result.median, 25_000);
  assert.equal(result.min, 10_000);
  assert.equal(result.max, 40_000);
});

test('boş fiyat listesi Gemini aralığını korur ve yedek kullanıldığını belirtir', async () => {
  const result = await runWithMockedGemini({ getComparablePrices: async () => [] });
  const market = result.report.piyasa_verisi;
  assert.equal(market.ortalama_ikinci_el_araligi, GEMINI_REPORT.piyasa_verisi.ortalama_ikinci_el_araligi);
  assert.equal(market.gercek_piyasa_verisi.available, false);
  assert.match(market.gercek_piyasa_verisi.message, /Gemini tahminiyle sınırlıdır/);
});

test('zaman aşımı en fazla yapılandırılmış deneme kadar tekrar eder ve Gemini yedeğine döner', async () => {
  let attempts = 0;
  const result = await runWithMockedGemini({
    getComparablePrices: () => {
      attempts += 1;
      return new Promise(() => {});
    }
  });
  assert.equal(attempts, 3);
  assert.equal(result.report.piyasa_verisi.gercek_piyasa_verisi.available, false);
  assert.match(result.report.piyasa_verisi.gercek_piyasa_verisi.message, /Gemini tahminiyle sınırlıdır/);
  assert.equal(
    result.report.piyasa_verisi.ortalama_ikinci_el_araligi,
    GEMINI_REPORT.piyasa_verisi.ortalama_ikinci_el_araligi
  );
});

test('eksik alanlı kayıtlar ve sayı olmayan fiyatlar medyan hesabına girmez', async () => {
  const service = createMarketDataService({
    provider: {
      getComparablePrices: async () => [
        10_000,
        { amount: 25_000 },
        'fiyat bilinmiyor',
        40_000,
        { price: 30_000 },
        -1,
        Infinity
      ]
    },
    maxRetries: 0
  });
  const result = await service.getPriceSummary({ productName: 'Ürün' });
  assert.equal(result.count, 2);
  assert.equal(result.median, 25_000);
  assert.equal(result.min, 10_000);
  assert.equal(result.max, 40_000);
});
