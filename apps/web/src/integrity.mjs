// SPDX-License-Identifier: Apache-2.0
export const MAX_BYTES = 32 * 1024 * 1024;
export async function checkIntegrity(blob, expected = "") {
  if (typeof expected !== "string" || (expected !== "" && !/^[a-fA-F0-9]{64}$/.test(expected))) {
    throw new Error("Expected SHA-256 must be 64 hexadecimal characters.");
  }
  if (!(blob instanceof Blob) || blob.size > MAX_BYTES) {
    throw new Error("Select a file no larger than 32 MiB.");
  }
  if (!globalThis.crypto?.subtle) throw new Error("A secure browser context is required.");
  const input = await blob.arrayBuffer();
  if (input.byteLength !== blob.size || input.byteLength > MAX_BYTES) throw new Error("File size changed during read.");
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  const digest = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return {digest, bytes: input.byteLength, match: expected ? digest === expected.toLowerCase() : null};
}
