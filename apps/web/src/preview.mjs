// SPDX-License-Identifier: Apache-2.0
export const MAX_PREVIEW_BYTES=64*1024;
export async function plainTextPreview(blob) {
  if(!(blob instanceof Blob)||blob.size>MAX_PREVIEW_BYTES)throw new Error("Text preview is limited to 64 KiB.");
  const text=new TextDecoder("utf-8",{fatal:true}).decode(await blob.arrayBuffer());
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(text))
    throw new Error("Content is not supported plain text.");
  return text;
}
