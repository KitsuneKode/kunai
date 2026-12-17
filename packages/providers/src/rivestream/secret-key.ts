// Ported 32-bit MurmurHash custom algorithm
const cArray = [
  "4Z7lUo",
  "gwIVSMD",
  "PLmz2elE2v",
  "Z4OFV0",
  "SZ6RZq6Zc",
  "zhJEFYxrz8",
  "FOm7b0",
  "axHS3q4KDq",
  "o9zuXQ",
  "4Aebt",
  "wgjjWwKKx",
  "rY4VIxqSN",
  "kfjbnSo",
  "2DyrFA1M",
  "YUixDM9B",
  "JQvgEj0",
  "mcuFx6JIek",
  "eoTKe26gL",
  "qaI9EVO1rB",
  "0xl33btZL",
  "1fszuAU",
  "a7jnHzst6P",
  "wQuJkX",
  "cBNhTJlEOf",
  "KNcFWhDvgT",
  "XipDGjST",
  "PCZJlbHoyt",
  "2AYnMZkqd",
  "HIpJh",
  "KH0C3iztrG",
  "W81hjts92",
  "rJhAT",
  "NON7LKoMQ",
  "NMdY3nsKzI",
  "t4En5v",
  "Qq5cOQ9H",
  "Y9nwrp",
  "VX5FYVfsf",
  "cE5SJG",
  "x1vj1",
  "HegbLe",
  "zJ3nmt4OA",
  "gt7rxW57dq",
  "clIE9b",
  "jyJ9g",
  "B5jXjMCSx",
  "cOzZBZTV",
  "FTXGy",
  "Dfh1q1",
  "ny9jqZ2POI",
  "X2NnMn",
  "MBtoyD",
  "qz4Ilys7wB",
  "68lbOMye",
  "3YUJnmxp",
  "1fv5Imona",
  "PlfvvXD7mA",
  "ZarKfHCaPR",
  "owORnX",
  "dQP1YU",
  "dVdkx",
  "qgiK0E",
  "cx9wQ",
  "5F9bGa",
  "7UjkKrp",
  "Yvhrj",
  "wYXez5Dg3",
  "pG4GMU",
  "MwMAu",
  "rFRD5wlM",
];

/**
 * Exported for the rotation canary in `test/rivestream-secret-key.test.ts` —
 * the pinned vector there fails fast in CI when the upstream `cArray` salt or
 * hash rotates, instead of surfacing as 401 resolve failures. See
 * `.docs/provider-dossiers/rivestream.md` (known failure modes).
 */
export function generateSecretKey(id: string | number) {
  if (id === undefined) return "rive";
  try {
    let salt: string;
    let splitAt: number;
    const raw = String(id);
    if (isNaN(Number(id))) {
      const sum = raw.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0);
      salt = cArray[sum % cArray.length] || btoa(raw);
      splitAt = Math.floor((sum % raw.length) / 2);
    } else {
      const numericId = Number(id);
      salt = cArray[numericId % cArray.length] || btoa(raw);
      splitAt = Math.floor((numericId % raw.length) / 2);
    }

    const salted = raw.slice(0, splitAt) + salt + raw.slice(splitAt);

    const hash2 = (input: string) => {
      let acc = 0;
      for (let idx = 0; idx < input.length; idx++) {
        const ch = input.charCodeAt(idx);
        const mixed =
          (((acc = (ch + (acc << 6) + (acc << 16) - acc) >>> 0) << (idx % 5)) |
            (acc >>> (32 - (idx % 5)))) >>>
          0;
        acc ^= (mixed ^ ((ch << (idx % 7)) | (ch >>> (8 - (idx % 7))))) >>> 0;
        acc = (acc + ((acc >>> 11) ^ (acc << 3))) >>> 0;
      }
      acc ^= acc >>> 15;
      acc = ((65535 & acc) * 49842 + ((((acc >>> 16) * 49842) & 65535) << 16)) >>> 0;
      acc ^= acc >>> 13;
      acc = ((65535 & acc) * 40503 + ((((acc >>> 16) * 40503) & 65535) << 16)) >>> 0;
      return (acc ^= acc >>> 16).toString(16).padStart(8, "0");
    };

    const mixFinal = (input: string) => {
      const text = String(input);
      let acc = 3735928559 ^ text.length;
      for (let idx = 0; idx < text.length; idx++) {
        const ch = text.charCodeAt(idx);
        let chMod = ch;
        chMod ^= ((131 * idx + 89) ^ (chMod << (idx % 5))) & 255;
        acc = (((acc << 7) | (acc >>> 25)) >>> 0) ^ chMod;
        const lo = (65535 & acc) * 60205;
        const hi = ((acc >>> 16) * 60205) << 16;
        acc = (lo + hi) >>> 0;
        acc ^= acc >>> 11;
      }
      acc ^= acc >>> 15;
      acc = ((65535 & acc) * 49842 + (((acc >>> 16) * 49842) << 16)) >>> 0;
      acc ^= acc >>> 13;
      acc = ((65535 & acc) * 40503 + (((acc >>> 16) * 40503) << 16)) >>> 0;
      acc ^= acc >>> 16;
      acc = ((65535 & acc) * 10196 + (((acc >>> 16) * 10196) << 16)) >>> 0;
      return (acc ^= acc >>> 15).toString(16).padStart(8, "0");
    };

    return btoa(mixFinal(hash2(salted)));
  } catch {
    return "topSecret";
  }
}
