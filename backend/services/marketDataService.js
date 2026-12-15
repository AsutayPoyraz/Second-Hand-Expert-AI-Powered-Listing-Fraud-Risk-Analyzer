'use strict';

const config = require('../config');
const { parseTurkishNumber } = require('../utils/validation');

class MarketDataError extends Error {
  constructor(message, { code = 'MARKET_DATA_FAILED', retriable = false } = {}) {
    super(message);
    this.name = 'MarketDataError';
    this.code = code;
    this.retriable = retriable;
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function normalizePrices(rawPrices) {
  if (!Array.isArray(rawPrices)) {
    throw new MarketDataError('Fiyat kaynağı bir fiyat listesi döndürmedi.');
  }
  return rawPrices
    .map(value => {
      if (typeof value === 'string') return parseTurkishNumber(value);
      return typeof value === 'number' ? value : NaN;
    })
    .filter(value => Number.isFinite(value) && value > 0)
    .slice(0, 500);
}

function summarizePrices(prices, source) {
  if (prices.length === 0) {
    return {
      available: false,
      message: 'Karşılaştırılabilir fiyat verisi bulunamadı; değerlendirme Gemini tahminiyle sınırlıdır.'
    };
  }
  return {
    available: true,
    source,
    count: prices.length,
    median: median(prices),
    min: Math.min(...prices),
    max: Math.max(...prices)
  };
}

function createMarketDataService({
  provider = null,
  timeoutMs = config.marketDataTimeoutMs,
  maxRetries = config.marketDataMaxRetries
} = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new RangeError('Fiyat kaynağı zaman aşımı pozitif tam sayı olmalı.');
  }
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) {
    throw new RangeError('Fiyat kaynağı yeniden deneme sayısı 0–5 arasında olmalı.');
  }

  async function callProvider(query, parentSignal) {
    if (parentSignal && parentSignal.aborted) {
      throw new MarketDataError('Fiyat sorgusu iptal edildi.', { code: 'CANCELLED' });
    }
    const controller = new AbortController();
    let timedOut = false;
    let timeoutId;
    let abortHandler;

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new MarketDataError('Fiyat kaynağı zaman aşımına uğradı.', {
          code: 'MARKET_DATA_TIMEOUT',
          retriable: true
        }));
      }, timeoutMs);
    });
    const abortPromise = new Promise((_, reject) => {
      if (!parentSignal) return;
      abortHandler = () => {
        controller.abort();
        reject(new MarketDataError('Fiyat sorgusu iptal edildi.', { code: 'CANCELLED' }));
      };
      if (parentSignal.aborted) abortHandler();
      else parentSignal.addEventListener('abort', abortHandler, { once: true });
    });

    try {
      return await Promise.race([
        Promise.resolve().then(() =>
          provider.getComparablePrices({ ...query, signal: controller.signal })
        ),
        timeoutPromise,
        abortPromise
      ]);
    } catch (error) {
      if (error instanceof MarketDataError) throw error;
      throw new MarketDataError('Fiyat kaynağına erişilemedi.', {
        code: 'MARKET_DATA_FAILED',
        retriable: error.retriable !== false
      });
    } finally {
      clearTimeout(timeoutId);
      if (parentSignal && abortHandler) parentSignal.removeEventListener('abort', abortHandler);
      if (timedOut) controller.abort();
    }
  }

  async function getPriceSummary(query, { signal } = {}) {
    if (!provider) {
      return {
        available: false,
        message: 'Canlı fiyat kaynağı henüz yapılandırılmadı; değerlendirme Gemini tahminiyle sınırlıdır.'
      };
    }
    if (typeof provider.getComparablePrices !== 'function') {
      throw new TypeError('Fiyat sağlayıcısı getComparablePrices(query) metodunu uygulamalı.');
    }

    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (signal && signal.aborted) {
        throw new MarketDataError('Fiyat sorgusu iptal edildi.', { code: 'CANCELLED' });
      }
      try {
        const prices = normalizePrices(await callProvider(query, signal));
        return summarizePrices(prices, provider.name || 'Harici fiyat kaynağı');
      } catch (error) {
        lastError = error;
        if (error.code === 'CANCELLED' || !error.retriable || attempt >= maxRetries) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(250 * (attempt + 1), 1000)));
      }
    }
    throw lastError;
  }

  function setProvider(nextProvider) {
    if (nextProvider !== null && typeof nextProvider.getComparablePrices !== 'function') {
      throw new TypeError('Fiyat sağlayıcısı getComparablePrices(query) metodunu uygulamalı.');
    }
    provider = nextProvider;
  }

  return { getPriceSummary, setProvider };
}

module.exports = { createMarketDataService, MarketDataError, median, normalizePrices };
