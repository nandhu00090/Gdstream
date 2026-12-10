// The profile gate runs on Hermes as well as runtimes with WebCrypto. Keep the
// original work factor exclusively for reading already-issued credentials.
const legacyRounds = 100_000;
const profileRounds = 128;
const legacyPrefix = 'pbkdf2-sha256$100000$';
const v2Format = /^v2:([a-f0-9]{32}):([a-f0-9]{64})$/;
const legacyFormat = /^pbkdf2-sha256\$100000\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
// WebCrypto is optional in the React Native runtime.
const platformCrypto = () =>
  (
    globalThis as {
      crypto?: {
        getRandomValues?: (value: Uint8Array) => Uint8Array;
        subtle?: {
          importKey(
            format: string,
            raw: Uint8Array,
            algorithm: string,
            extractable: boolean,
            usages: string[],
          ): Promise<unknown>;
          deriveBits(
            algorithm: { name: string; salt: Uint8Array; iterations: number; hash: string },
            key: unknown,
            length: number,
          ): Promise<ArrayBuffer>;
        };
      };
    }
  ).crypto;
let sequence = 0;
export function uniqueId() {
  const bytes = new Uint8Array(16);
  const crypto = platformCrypto();
  if (crypto?.getRandomValues) return hex(crypto.getRandomValues(bytes));
  // Public identifiers and salts need uniqueness, not secrecy.
  return (
    Date.now().toString(16) +
    (++sequence).toString(16) +
    Array.from({ length: 4 }, () =>
      Math.floor(Math.random() * 0x100000000)
        .toString(16)
        .padStart(8, '0'),
    ).join('')
  );
}

const initial = Uint32Array.of(
  0x6a09e667,
  0xbb67ae85,
  0x3c6ef372,
  0xa54ff53a,
  0x510e527f,
  0x9b05688c,
  0x1f83d9ab,
  0x5be0cd19,
);
const constants = Uint32Array.of(
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
);
const rotate = (x: number, n: number) => (x >>> n) | (x << (32 - n));
function compress(state: Uint32Array, words: Uint32Array, output: Uint32Array) {
  for (let i = 16; i < 64; i++) {
    const x = words[i - 15],
      y = words[i - 2];
    words[i] =
      words[i - 16] +
      (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) +
      words[i - 7] +
      (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10));
  }
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < 64; i++) {
    const temp =
      (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + constants[i] + words[i]) | 0;
    const maj = (a & b) ^ (a & c) ^ (b & c);
    h = g;
    g = f;
    f = e;
    e = (d + temp) | 0;
    d = c;
    c = b;
    b = a;
    a = (temp + (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + maj) | 0;
  }
  output[0] = state[0] + a;
  output[1] = state[1] + b;
  output[2] = state[2] + c;
  output[3] = state[3] + d;
  output[4] = state[4] + e;
  output[5] = state[5] + f;
  output[6] = state[6] + g;
  output[7] = state[7] + h;
}

async function derive(pin: string, salt: string, rounds: number) {
  const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
  const crypto = platformCrypto()?.subtle;
  if (crypto) {
    const key = await crypto.importKey('raw', ascii(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(
      new Uint8Array(
        await crypto.deriveBits(
          { name: 'PBKDF2', salt: ascii(salt), iterations: rounds, hash: 'SHA-256' },
          key,
          256,
        ),
      ),
    );
  }
  const words = new Uint32Array(64);
  const pad = (byte: number) => {
    words.fill(byte * 0x01010101);
    for (let i = 0; i < 4; i++) words[0] ^= pin.charCodeAt(i) << (24 - i * 8);
    const result = new Uint32Array(8);
    compress(initial, words, result);
    return result;
  };
  const inner = pad(0x36),
    outer = pad(0x5c);
  const message = ascii(salt + '\x00\x00\x00\x01');
  words.fill(0);
  message.forEach((byte, i) => {
    words[i >>> 2] |= byte << (24 - (i % 4) * 8);
  });
  words[message.length >>> 2] |= 0x80 << (24 - (message.length % 4) * 8);
  words[15] = (64 + message.length) * 8;
  const digest = new Uint32Array(8),
    result = new Uint32Array(8);
  compress(inner, words, digest);
  words.fill(0);
  words[8] = 0x80000000;
  words[15] = 96 * 8;
  for (let i = 0; i < rounds; i++) {
    words.set(digest);
    compress(outer, words, digest);
    for (let j = 0; j < 8; j++) result[j] ^= digest[j];
    if (i + 1 < rounds) {
      words.set(digest);
      compress(inner, words, digest);
    }
    if ((i + 1) % 1024 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return Array.from(result, n => n.toString(16).padStart(8, '0')).join('');
}

export async function hashProfilePin(pin: string, salt = uniqueId().slice(-32)) {
  if (!/^\d{4}$/.test(pin) || !/^[a-f0-9]{32}$/.test(salt)) throw new Error('Enter a four-digit PIN.');
  return 'v2:' + salt + ':' + (await derive(pin, salt, profileRounds));
}
export async function verifyProfilePin(pin: string, encoded: string | null) {
  const legacy = encoded?.startsWith(legacyPrefix);
  const match = (legacy ? legacyFormat : v2Format).exec(encoded || '');
  if (!match || !/^\d{4}$/.test(pin)) return false;
  const actual = await derive(pin, match[1], legacy ? legacyRounds : profileRounds);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ match[2].charCodeAt(i);
  return difference === 0;
}

// Reuse the original random salt so simultaneous upgrades on two devices agree.
export function legacyPinSalt(encoded: string) {
  return legacyFormat.exec(encoded)?.[1];
}
