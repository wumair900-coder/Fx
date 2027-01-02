import { createHash } from "node:crypto";

export const WITHDRAW_NETWORKS = ["TRC20", "BEP20", "ERC20"] as const;
export type WithdrawNetwork = (typeof WITHDRAW_NETWORKS)[number];

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function sha256(data: Buffer) {
  return createHash("sha256").update(data).digest();
}

function decodeBase58(value: string) {
  let zeros = 0;
  while (zeros < value.length && value[zeros] === "1") zeros += 1;
  const bytes: number[] = [];
  for (const char of value) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    let carry = digit;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const decoded = Buffer.from([...Array(zeros).fill(0), ...bytes.reverse()]);
  return decoded;
}

export function isTronAddress(address: string) {
  const value = address.trim();
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return false;
  const decoded = decodeBase58(value);
  if (!decoded || decoded.length !== 25) return false;
  if (decoded[0] !== 0x41) return false;
  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21);
  const expected = sha256(sha256(payload)).subarray(0, 4);
  return checksum.equals(expected);
}

function keccak256(message: Buffer) {
  // Compact Keccak-256 for EIP-55. Node's sha3-256 is NIST SHA-3, not Keccak.
  const rounds = 24;
  const rotc = [
    1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
  ];
  const piln = [
    10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
  ];
  const rndc = [
    "0000000000000001", "0000000000008082", "800000000000808a", "8000000080008000",
    "000000000000808b", "0000000080000001", "8000000080008081", "8000000000008009",
    "000000000000008a", "0000000000000088", "0000000080008009", "000000008000000a",
    "000000008000808b", "800000000000008b", "8000000000008089", "8000000000008003",
    "8000000000008002", "8000000000000080", "000000000000800a", "800000008000000a",
    "8000000080008081", "8000000000008080", "0000000080000001", "8000000080008008",
  ].map((hex) => BigInt(`0x${hex}`));
  const state = new Array<bigint>(25).fill(BigInt(0));
  const rate = 136;
  let padLen = rate - (message.length % rate);
  if (padLen === 0) padLen = rate;
  const block = Buffer.alloc(message.length + padLen);
  message.copy(block);
  block[message.length] = 0x01;
  block[block.length - 1] |= 0x80;
  for (let offset = 0; offset < block.length; offset += rate) {
    for (let i = 0; i < rate / 8; i += 1) {
      state[i] ^= block.readBigUInt64LE(offset + i * 8);
    }
    for (let round = 0; round < rounds; round += 1) {
      const c = new Array<bigint>(5);
      for (let i = 0; i < 5; i += 1) c[i] = state[i] ^ state[i + 5] ^ state[i + 10] ^ state[i + 15] ^ state[i + 20];
      for (let i = 0; i < 5; i += 1) {
        const d = c[(i + 4) % 5] ^ rotl64(c[(i + 1) % 5], 1);
        for (let j = 0; j < 25; j += 5) state[j + i] ^= d;
      }
      let t = state[1];
      for (let i = 0; i < 24; i += 1) {
        const j = piln[i];
        const tmp = state[j];
        state[j] = rotl64(t, rotc[i]);
        t = tmp;
      }
      for (let j = 0; j < 25; j += 5) {
        const row = [state[j], state[j + 1], state[j + 2], state[j + 3], state[j + 4]];
        for (let i = 0; i < 5; i += 1) state[j + i] = row[i] ^ (~row[(i + 1) % 5] & row[(i + 2) % 5]);
      }
      state[0] ^= rndc[round];
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i += 1) out.writeBigUInt64LE(state[i], i * 8);
  return out;
}

function rotl64(value: bigint, shift: number) {
  const s = BigInt(shift);
  return ((value << s) | (value >> (BigInt(64) - s))) & BigInt("0xffffffffffffffff");
}

export function toChecksumAddress(address: string) {
  const hex = address.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(hex)) return null;
  const hash = keccak256(Buffer.from(hex, "utf8")).toString("hex");
  let out = "0x";
  for (let i = 0; i < 40; i += 1) {
    out += Number.parseInt(hash[i], 16) >= 8 ? hex[i].toUpperCase() : hex[i];
  }
  return out;
}

export function isEvmAddress(address: string) {
  const value = address.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return false;
  if (value === value.toLowerCase() || value === value.toUpperCase()) return true;
  return toChecksumAddress(value) === value;
}

export function normalizeNetwork(value: string | null | undefined): WithdrawNetwork | null {
  const network = String(value || "").trim().toUpperCase();
  if (network === "TRC20" || network === "TRON" || network === "TRX") return "TRC20";
  if (network === "BEP20" || network === "BSC" || network === "BEP-20") return "BEP20";
  if (network === "ERC20" || network === "ETH" || network === "ERC-20") return "ERC20";
  return null;
}

export function validateWithdrawAddress(networkInput: string, addressInput: string) {
  const network = normalizeNetwork(networkInput);
  const address = addressInput.trim();
  if (!network) {
    return { ok: false as const, error: "Choose TRC20, BEP20, or ERC20" };
  }
  if (!address) {
    return { ok: false as const, error: "Enter a destination wallet address" };
  }
  if (network === "TRC20") {
    if (!isTronAddress(address)) {
      return { ok: false as const, error: "TRC20 address must be a valid T-address with a matching checksum" };
    }
    return { ok: true as const, network, address };
  }
  if (!isEvmAddress(address)) {
    return { ok: false as const, error: `${network} address must be a valid 0x address with an EIP-55 checksum` };
  }
  return { ok: true as const, network, address: toChecksumAddress(address) || address };
}

export function nowPaymentsCurrency(network: WithdrawNetwork) {
  if (network === "TRC20") return "usdttrc20";
  if (network === "BEP20") return "usdtbsc";
  return "usdterc20";
}
