// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// SHA-256 of a byte buffer as lower-case hex, using the Web Crypto API (browsers, workers and Node.js ≥ 19).
export async function sha256Hex(bytes:Uint8Array):Promise<string>{
 const subtle=globalThis.crypto?.subtle;
 if(!subtle)throw new Error('Web Crypto (crypto.subtle) is not available; cannot verify the WebAssembly module');
 const digest=await subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>);
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
