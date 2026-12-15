/* global module */
'use strict';

const HASH_WIDTH = 9;
const HASH_HEIGHT = 8;
const DEFAULT_MAX_DISTANCE = 8;

function differenceHashFromGrayscale(pixels, width, height) {
  if (!pixels || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new TypeError('Gri tonlamalı piksel verisi ve pozitif boyutlar gereklidir.');
  }
  if (pixels.length !== width * height) {
    throw new RangeError('Piksel verisi genişlik ve yükseklikle eşleşmiyor.');
  }

  const sample = (x, y) => {
    const sourceX = Math.min(width - 1, Math.floor(((x + 0.5) * width) / HASH_WIDTH));
    const sourceY = Math.min(height - 1, Math.floor(((y + 0.5) * height) / HASH_HEIGHT));
    return pixels[sourceY * width + sourceX];
  };

  let bits = 0n;
  for (let y = 0; y < HASH_HEIGHT; y += 1) {
    for (let x = 0; x < HASH_WIDTH - 1; x += 1) {
      bits = (bits << 1n) | (sample(x, y) > sample(x + 1, y) ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

function hammingDistance(first, second) {
  if (!/^[a-f0-9]{16}$/i.test(first) || !/^[a-f0-9]{16}$/i.test(second)) {
    throw new TypeError('Görsel hash değeri 16 basamaklı hexadecimal olmalı.');
  }
  let bits = BigInt(`0x${first}`) ^ BigInt(`0x${second}`);
  let distance = 0;
  while (bits) {
    distance += Number(bits & 1n);
    bits >>= 1n;
  }
  return distance;
}

function findSimilarImages(imageHashes, knownImages = [], maxDistance = DEFAULT_MAX_DISTANCE) {
  if (!Array.isArray(imageHashes) || !Array.isArray(knownImages)) {
    throw new TypeError('Görsel hash listeleri dizi olmalı.');
  }
  if (!Number.isInteger(maxDistance) || maxDistance < 0 || maxDistance > 64) {
    throw new RangeError('Benzerlik eşiği 0–64 arasında bir tam sayı olmalı.');
  }

  const warnings = [];
  for (let index = 0; index < imageHashes.length; index += 1) {
    const hash = imageHashes[index];
    if (!/^[a-f0-9]{16}$/i.test(hash)) throw new TypeError('Geçersiz görsel hash değeri.');

    for (let priorIndex = 0; priorIndex < index; priorIndex += 1) {
      const distance = hammingDistance(hash, imageHashes[priorIndex]);
      if (distance <= maxDistance) {
        warnings.push({
          imageIndex: index + 1,
          similarTo: { type: 'current', imageIndex: priorIndex + 1 },
          distance
        });
      }
    }

    for (const known of knownImages) {
      if (!known || !/^[a-f0-9]{16}$/i.test(known.hash)) {
        throw new TypeError('Kayıtlı görsel hash bilgisi geçersiz.');
      }
      const distance = hammingDistance(hash, known.hash);
      if (distance <= maxDistance) {
        warnings.push({
          imageIndex: index + 1,
          similarTo: {
            type: 'saved',
            listingName: String(known.listingName || 'Kayıtlı ilan').slice(0, 160)
          },
          distance
        });
      }
    }
  }
  return warnings.slice(0, 40);
}

async function hashImage(dataUrl) {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    throw new Error('Görsel hash hesaplaması tarayıcı Canvas API gerektiriyor.');
  }
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    throw new TypeError('Hash hesaplaması için data URL biçiminde görsel gereklidir.');
  }

  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('Görsel hash için çözümlenemedi.'));
    image.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = HASH_WIDTH;
  canvas.height = HASH_HEIGHT;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Görsel hash için Canvas bağlamı oluşturulamadı.');

  context.fillStyle = '#fff';
  context.fillRect(0, 0, HASH_WIDTH, HASH_HEIGHT);
  context.drawImage(image, 0, 0, HASH_WIDTH, HASH_HEIGHT);
  const rgba = context.getImageData(0, 0, HASH_WIDTH, HASH_HEIGHT).data;
  const grayscale = new Uint8Array(HASH_WIDTH * HASH_HEIGHT);
  for (let index = 0; index < grayscale.length; index += 1) {
    const offset = index * 4;
    grayscale[index] = Math.round(
      rgba[offset] * 0.299 + rgba[offset + 1] * 0.587 + rgba[offset + 2] * 0.114
    );
  }
  return differenceHashFromGrayscale(grayscale, HASH_WIDTH, HASH_HEIGHT);
}

const perceptualHash = {
  DEFAULT_MAX_DISTANCE,
  differenceHashFromGrayscale,
  hammingDistance,
  findSimilarImages,
  hashImage
};

if (typeof module !== 'undefined' && module.exports) module.exports = perceptualHash;
if (typeof window !== 'undefined') window.PerceptualHash = perceptualHash;
