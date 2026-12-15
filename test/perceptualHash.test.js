'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  differenceHashFromGrayscale,
  DEFAULT_MAX_DISTANCE,
  findSimilarImages,
  hashImage,
  hammingDistance
} = require('../frontend/js/perceptualHash');

function makeGradient(width, height, { reverse = false, noise = 0 } = {}) {
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const direction = reverse ? 1 - x / (width - 1) : x / (width - 1);
      const noiseOffset = noise ? ((x * 13 + y * 7) % (noise * 2 + 1)) - noise : 0;
      pixels[y * width + x] = Math.max(0, Math.min(255, Math.round(direction * 240) + noiseOffset));
    }
  }
  return pixels;
}

async function withMockedCanvas(fixtures, run) {
  const originalImage = global.Image;
  const originalDocument = global.document;

  class MockImage {
    set src(value) {
      this.fixture = fixtures.get(value);
      queueMicrotask(() => {
        if (this.fixture) this.onload();
        else this.onerror();
      });
    }
  }

  global.Image = MockImage;
  global.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const context = {
        fillRect() {},
        drawImage(image) {
          this.fixture = image.fixture;
        },
        getImageData() {
          const { pixels, width, height } = this.fixture;
          const data = new Uint8ClampedArray(9 * 8 * 4);
          for (let y = 0; y < 8; y += 1) {
            for (let x = 0; x < 9; x += 1) {
              const sourceX = Math.min(width - 1, Math.floor(((x + 0.5) * width) / 9));
              const sourceY = Math.min(height - 1, Math.floor(((y + 0.5) * height) / 8));
              const gray = pixels[sourceY * width + sourceX];
              const offset = (y * 9 + x) * 4;
              data[offset] = gray;
              data[offset + 1] = gray;
              data[offset + 2] = gray;
              data[offset + 3] = 255;
            }
          }
          return { data };
        }
      };
      return { getContext: () => context };
    }
  };

  try {
    await run();
  } finally {
    if (originalImage === undefined) delete global.Image;
    else global.Image = originalImage;
    if (originalDocument === undefined) delete global.document;
    else global.document = originalDocument;
  }
}

test('dHash aynı piksel dağılımını aynı 64-bit hash değerine dönüştürür', () => {
  const gradient = Uint8Array.from({ length: 9 * 8 }, (_, index) => 8 - (index % 9));
  assert.equal(differenceHashFromGrayscale(gradient, 9, 8), 'ffffffffffffffff');
  assert.equal(hammingDistance('0000000000000000', 'ffffffffffffffff'), 64);
});

test('geçersiz piksel boyutları ve hash biçimi reddedilir', () => {
  assert.throws(() => differenceHashFromGrayscale([1, 2], 2, 2), RangeError);
  assert.throws(() => hammingDistance('bad', '0000000000000000'), TypeError);
});

test('aynı oturumdaki ve kayıtlı analizlerdeki benzer görselleri döndürür', () => {
  const inSession = findSimilarImages(
    ['0000000000000000', '0000000000000001'],
    [],
    1
  );
  assert.deepEqual(inSession, [
    { imageIndex: 2, similarTo: { type: 'current', imageIndex: 1 }, distance: 1 }
  ]);

  const saved = findSimilarImages(
    ['0000000000000000'],
    [{ hash: '0000000000000001', listingName: 'Önceki ilan' }],
    1
  );
  assert.deepEqual(saved, [
    {
      imageIndex: 1,
      similarTo: { type: 'saved', listingName: 'Önceki ilan' },
      distance: 1
    }
  ]);
});

test('aynı, yeniden boyutlandırılmış ve hafif sıkıştırılmış görseller tutarlı hash üretir', async () => {
  const originalUrl = 'data:image/png;base64,original';
  const resizedUrl = 'data:image/jpeg;base64,resized';
  const differentUrl = 'data:image/png;base64,different';
  const fixtures = new Map([
    [originalUrl, { width: 90, height: 80, pixels: makeGradient(90, 80) }],
    [resizedUrl, { width: 45, height: 40, pixels: makeGradient(45, 40, { noise: 2 }) }],
    [differentUrl, { width: 90, height: 80, pixels: makeGradient(90, 80, { reverse: true }) }]
  ]);

  await withMockedCanvas(fixtures, async () => {
    const first = await hashImage(originalUrl);
    const same = await hashImage(originalUrl);
    const resized = await hashImage(resizedUrl);
    const different = await hashImage(differentUrl);
    assert.equal(DEFAULT_MAX_DISTANCE, 8);
    assert.equal(first, same);
    assert.ok(hammingDistance(first, resized) <= DEFAULT_MAX_DISTANCE);
    assert.ok(hammingDistance(first, different) > DEFAULT_MAX_DISTANCE);
  });
});

test('bozuk veya desteklenmeyen görsel reddedilir ama sonraki hash işlemi çalışır', async () => {
  const validUrl = 'data:image/png;base64,valid';
  const fixtures = new Map([
    [validUrl, { width: 9, height: 8, pixels: makeGradient(9, 8) }]
  ]);
  await withMockedCanvas(fixtures, async () => {
    await assert.rejects(hashImage('not-an-image'), TypeError);
    await assert.rejects(hashImage('data:image/gif;base64,unsupported'), /çözümlenemedi/);
    assert.match(await hashImage(validUrl), /^[a-f0-9]{16}$/);
  });
});
