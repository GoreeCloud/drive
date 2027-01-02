// SPDX-License-Identifier: Apache-2.0
// Original flat file symbols. Everything here is constant: names never become markup.
import {iconSvg} from "./gc-ui/icons.js";
import {EXTENSIONS,extensionOf,fileType,knownEnd,typeLabel} from "./kinds.mjs";
import {signPath} from "./looks.mjs";
import {KIND_SHAPES} from "./signs.mjs";
export {extensionOf,fileType,knownEnd,typeLabel};

// A folder: its back, a sheet of paper, its front with a light from above (#drive-shine in the page), and a sign.
const FOLDER='<path fill="currentColor" d="M3 11a7 7 0 0 1 7-7h13.2a7 7 0 0 1 4.9 2l2.3 2.2a4 4 0 0 0 2.8 1.1H54a7 7 0 0 1 7 7V40H3z"/><path opacity=".24" d="M3 11a7 7 0 0 1 7-7h13.2a7 7 0 0 1 4.9 2l2.3 2.2a4 4 0 0 0 2.8 1.1H54a7 7 0 0 1 7 7V40H3z"/>'+
  '<path fill="#fff" d="M14 10.5h36a3 3 0 0 1 3 3v19H11v-19a3 3 0 0 1 3-3z"/><path fill="none" stroke="#b9c9cc" stroke-width="2" stroke-linecap="round" d="M17 15h20"/>'+
  '<path fill="currentColor" d="M3 22a5.5 5.5 0 0 1 5.500-5.500h47A5.500 5.500 0 0 1 61 22v21a7 7 0 0 1-7 7H10a7 7 0 0 1-7-7z"/><path fill="url(#drive-shine)" d="M3 22a5.5 5.5 0 0 1 5.500-5.500h47A5.500 5.500 0 0 1 61 22v21a7 7 0 0 1-7 7H10a7 7 0 0 1-7-7z"/>'+
  '<path fill="none" stroke="#fff" stroke-opacity=".38" stroke-width="1.200" d="M4 21.800a4.700 4.700 0 0 1 4.700-4.500h46.600a4.700 4.700 0 0 1 4.700 4.500"/>';
const PAGE='<path fill="currentColor" d="M5 9a6 6 0 0 1 6-6h21l17 17v35a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6z"/><path fill="#fff" opacity=".55" d="M32 3l17 17H36a4 4 0 0 1-4-4z"/>';
const shape=d=>'<path class="drive-symbol-ink" transform="translate(15.500 26) scale(.0898)" d="'+d+'"/>',line=(d,width)=>'<path class="drive-symbol-line" stroke-width="'+width+'" d="'+d+'"/>';
const SYMBOLS={
  space:'<path fill="currentColor" d="M12 8h40a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8V16a8 8 0 0 1 8-8z"/>'+line("M12 32h40M15 39h.01M24 39h.01",3),
  ...Object.fromEntries(Object.entries(KIND_SHAPES).map(([kind,d])=>[kind,PAGE+shape(d)])),
  pdf:PAGE+line("M14 43V32h3.500a3.100 3.100 0 0 1 0 6.200H14M24 32v11h2.300a5.500 5.500 0 0 0 0-11zM36.500 43V32h5M36.500 37.500h4.300",2.4),
  mark:PAGE+line("M15.500 45V29.500l8.300 9 8.300-9V45M39 29.500V45",3.2),
  file:PAGE,
  other:PAGE+line("M27 30v11M27 48v.01",3.2),
};
// look: the color and the sign of a folder, see looks.mjs.
export function typeIcon(type,look=null){
  const node=document.createElement("span"),folder=type==="folder",flat=folder||type==="space";
  node.className="drive-icon";node.dataset.type=folder||Object.hasOwn(SYMBOLS,type)?type:"file";node.setAttribute("aria-hidden","true");
  node.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(flat?"64 54":"54 64")+'">'+(folder?FOLDER+(look?.sign?'<g class="drive-symbol-sign" transform="translate(20.500 21) scale(.0898)">'+signPath(look.sign)+"</g>":""):SYMBOLS[node.dataset.type])+"</svg>";
  if(look?.color&&folder)node.dataset.look=look.color;
  return node;
}
// Fills every <span data-icon="name"> of the page with a glyph of GC UI.
// Fills every <span data-icon="name"> of the page with a glyph of GC UI.
const EXTRA={bold:'<path d="M7 5h6a3.500 3.500 0 0 1 0 7H7zM7 12h7a3.500 3.500 0 0 1 0 7H7z"/>',italic:'<path d="M10 5h7M7 19h7M14 5l-4 14"/>',link:'<path d="M10 14a4 4 0 0 0 6 .4l3-3a4.200 4.200 0 0 0-6-6l-1.500 1.500M14 10a4 4 0 0 0-6-.4l-3 3a4.200 4.200 0 0 0 6 6L12.500 17"/>',tick:'<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5.500-6"/>',table:'<rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M3.500 10h17M9.500 10v9"/>',calc:'<rect x="5" y="3" width="14" height="18" rx="2.500"/><path d="M8.500 7.500h7M8.500 12h.01M12 12h.01M15.500 12h.01M8.500 16.500h.01M12 16.500h.01M15.500 16.500h.01"/>',camera:'<path d="M3.500 8h4L9 5.500h6L16.500 8h4v11h-17z"/><circle cx="12" cy="13" r="3.400"/>',dash:'<rect x="3" y="3.500" width="10" height="9" rx="2"/><rect x="16.500" y="3.500" width="4.500" height="9" rx="1.500"/><rect x="3" y="16" width="5.500" height="4.500" rx="1.500"/><rect x="12" y="16" width="9" height="4.500" rx="1.500"/>',sort:'<path d="M4 7h16M4 12h10.500M4 17h5"/>',filter:'<path d="M3.500 5.500h17L14 13v5.500l-4 2V13z"/>',chart:'<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>',gear:'<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>',pin:'<path d="M9 4h6M10 4v6l-3 3.500h10L14 10V4M12 13.500V20"/>',arrows:'<path d="M8 4v15M8 19l-3.500-3.500M8 19l3.500-3.500M16 20V5M16 5l-3.500 3.500M16 5l3.500 3.500"/>',plug:'<path d="M9 3v5M15 3v5M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0zM12 17v4"/>',key:'<circle cx="8" cy="15" r="4.500"/><path d="M11.500 11.500 20 3M16 7l3 3"/>',panes:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M12 4v16"/>',restore:'<path d="M4 5v5h5"/><path d="M4.600 10A8 8 0 1 1 4 13.500"/><path d="M12 9v4.500l3 1.500"/>',select:'<path d="M20 11.500V18a2.500 2.500 0 0 1-2.500 2.500h-11A2.500 2.500 0 0 1 4 18V7a2.500 2.500 0 0 1 2.500-2.500H14"/><path d="m8.500 11.500 3.500 3.500 8.500-9.500"/>',star:'<path d="m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z"/>',palette:'<path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2.200-.6-1.500.3-2.800 2-2.800H18a3 3 0 0 0 3-3c0-5.500-4-10-9-10z"/><path d="M7.500 12h.01M9.500 8h.01M14.500 8h.01"/>',move:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8.500 14h7m-2.500-2.500 2.500 2.500-2.500 2.500"/>',folderPlus:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v6M9 14h6"/>',folderUp:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 17.500v-6m-2.500 2.500 2.500-2.500 2.500 2.500"/>',restore:'<path d="M4 5v5h5M4.500 10a8 8 0 1 1-.5 4"/>'};
export function glyph(name,size=22){
  return Object.hasOwn(EXTRA,name)
    ?'<svg xmlns="http://www.w3.org/2000/svg" width="'+Number(size)+'" height="'+Number(size)+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+EXTRA[name]+"</svg>"
    :iconSvg(name,{size});
}
export function fillIcons(root){
  for(const node of root.querySelectorAll("[data-icon]")){node.innerHTML=glyph(node.dataset.icon,Number(node.dataset.size)||22);node.setAttribute("aria-hidden","true");}
}

const time=new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"});
const day=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric"});
const year=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",year:"numeric"});
export function shortDate(value,now=new Date()){
  if(!Number.isSafeInteger(value))return "";
  const date=new Date(value);
  return (date.toDateString()===now.toDateString()?time:date.getFullYear()===now.getFullYear()?day:year).format(date);
}
// Kinds a browser shows by itself. SVG is left out: it can hold programs.
const SHOWN={png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",avif:"image/avif",bmp:"image/bmp",
  mp4:"video/mp4",m4v:"video/mp4",webm:"video/webm",mov:"video/mp4",
  mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",wav:"audio/wav",flac:"audio/flac",ogg:"audio/ogg",opus:"audio/ogg"};
const TEXT=new Set(("txt md gmd csv tsv log "+EXTENSIONS.code).split(" "));
export function previewKind(record,{maxText,maxMedia}){
  if(record.kind!=="file"||!record.size)return null;
  const extension=extensionOf(record.name);
  if(TEXT.has(extension))return record.size<=maxText?{as:"text"}:null;
  const mime=Object.hasOwn(SHOWN,extension)?SHOWN[extension]:null;
  return mime&&record.size<=maxMedia?{as:mime.split("/")[0],mime}:null;
}
