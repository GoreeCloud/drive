// SPDX-License-Identifier: Apache-2.0
// Kinds of files, told by the end of the name.
export const EXTENSIONS={
  image:"png jpg jpeg gif webp avif bmp heic heif tif tiff svg raw dng",
  video:"mp4 m4v mov mkv webm avi mpg mpeg 3gp",
  audio:"mp3 m4a aac wav flac ogg opus wma",
  pdf:"pdf",
  sheet:"xls xlsx ods csv tsv numbers",
  slides:"ppt pptx odp key",
  mark:"gmd gmdx",
  document:"doc docx odt rtf txt md pages epub log",
  archive:"zip tar gz tgz 7z rar bz2 xz zst",
  code:"js mjs ts jsx tsx css html htm json xml yml yaml toml ini sh py go rs java kt c h cpp cs php rb sql",
};
const TYPES=new Map(Object.entries(EXTENSIONS).flatMap(([type,list])=>list.split(" ").map(e=>[e,type])));
const LABELS={folder:"Folder",space:"Space",image:"Image",video:"Video",audio:"Audio",pdf:"PDF",sheet:"Spreadsheet",slides:"Presentation",mark:"GoreeMark document",document:"Document",archive:"Archive",code:"Code",file:"File",other:"Unsupported item"};
export function extensionOf(name){
  const dot=name.lastIndexOf(".");
  return dot>0?name.slice(dot+1).toLowerCase():"";
}
export function fileType(record){
  if(record.kind!=="file")return record.kind==="folder"||record.kind==="space"?record.kind:"other";
  return TYPES.get(extensionOf(record.name))??"file";
}
// The end of a name whose kind is known, with its dot, or nothing.
export function knownEnd(record){
  const end=record.kind==="file"?extensionOf(record.name):"";
  return TYPES.has(end)?record.name.slice(-end.length-1):"";
}
export const typeLabel=type=>Object.hasOwn(LABELS,type)?LABELS[type]:LABELS.file;
