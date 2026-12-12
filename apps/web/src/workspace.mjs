// SPDX-License-Identifier: Apache-2.0
export function validateFolderName(name) {
  // Single portable NFC segment; reject URI/path ambiguity and reserved names.
  if(typeof name!=="string"||name!==name.normalize("NFC")||name.length===0||
     new TextEncoder().encode(name).length>255||name!==name.trim()||
     name==="."||name===".."||/[. ]$/.test(name)||
     /[\x00-\x1f\x7f-\x9f<>:"/\\|?*%\u202a-\u202e\u2066-\u2069]/u.test(name)||
     /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||
     /[\ud800-\udfff]/u.test(name))
    throw new Error("Use a portable single folder name (NFC, 1–255 UTF-8 bytes).");
  return name;
}
export function isLocalWriteOrigin(origin){
  try{const u=new URL(origin);return u.origin===origin&&["http:","https:"].includes(u.protocol)&&["127.0.0.1","localhost","[::1]"].includes(u.hostname);}catch{return false;}
}
export const nameKey=name=>name.normalize("NFC").toLowerCase();
export function folderPath(space,parent,name) {
  validateFolderName(name);
  const segment=/^[A-Za-z0-9_.@+-]+$/;
  if(typeof space!=="string"||typeof parent!=="string")throw new Error("Invalid destination.");
  const parts=space.split("$"),node=parent.slice(space.length+1);
  if(parts.length!==2||parts.some(s=>!segment.test(s)||s==="."||s==="..")||
     !(parent===space||(parent.startsWith(space+"!")&&segment.test(node)&&node!=="."&&node!=="..")))
    throw new Error("Unsupported destination resource.");
  return "/dav/spaces/"+encodeURIComponent(parent)+"/"+encodeURIComponent(name);
}
