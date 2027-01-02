// SPDX-License-Identifier: Apache-2.0
// Standalone development host. No backend relay or runtime credentials.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("./dist", import.meta.url));
const source = fileURLToPath(new URL("../../third_party/gc-ui/SOURCE.json", import.meta.url));
const localAssets = [
  "index.html", "explorer.html", "drive.css", "app.mjs", "explorer.mjs",
  "continuity.mjs", "graph.mjs", "integrity.mjs", "manage.mjs","batch.mjs","signs.mjs","bundle.mjs","sharing.mjs","programs.mjs","versions.mjs","lens.mjs","details.mjs","first.mjs","guide.mjs","copy.mjs","pair.mjs","compare.mjs","compare-view.mjs","rename.mjs","find.mjs","finder.mjs","links.mjs","prefs.mjs","words.mjs","settings.mjs","kinds.mjs","looks.mjs","order.mjs","trash.mjs","dash.mjs","waiting.mjs","offline.html","offline.mjs","worker.js","photo.mjs","happened.mjs","analytics.mjs","analytics-page.mjs","documents.mjs","writer.mjs","start.mjs","mark.mjs","mark-page.mjs","build-info.mjs","build.json","art/about.svg","art/guide-files-phone.svg","art/guide-files.svg","art/guide-look.svg","art/guide-privacy.svg","art/guide-welcome-phone.svg","art/guide-welcome.svg","transfer.mjs","folders.mjs", "organize.mjs", "icons.mjs", "pictures.mjs", "manifest.json",
  "preview.mjs", "signin.mjs", "upload.mjs", "workspace.mjs", "LICENSE",
];
const oauthSource = fileURLToPath(new URL("../../third_party/oauth4webapi/SOURCE.json", import.meta.url));
const markSource = fileURLToPath(new URL("../../third_party/goreemark/SOURCE.json", import.meta.url));
const brandSource = fileURLToPath(new URL("../../third_party/brand-assets/SOURCE.json", import.meta.url));
const types = {".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8",
  ".js":"text/javascript; charset=utf-8", ".mjs":"text/javascript; charset=utf-8",
  ".json":"application/json; charset=utf-8", ".svg":"image/svg+xml", ".png":"image/png", ".ico":"image/x-icon", ".wasm":"application/wasm", ".txt":"text/plain; charset=utf-8"};
const maxBytes = 2 * 1024 * 1024;

// Snapshot an explicit asset inventory from a trusted local build directory.
// Requests never resolve filesystem paths or open files.
export async function loadStaticHandler(root = dist) {
  for (const dir of [root, join(root,"gc-ui"), join(root,"vendor")]) {
    if (!(await lstat(dir)).isDirectory()) throw Error("invalid static asset directory");
  }
  const pin = JSON.parse(await readFile(source,"utf8"));
  const names = new Map(localAssets.map(name => [name,null]));
  const oauth = JSON.parse(await readFile(oauthSource,"utf8")).files;
  names.set("vendor/oauth4webapi.js",oauth["index.js"]);
  names.set("vendor/oauth4webapi.LICENSE.md",oauth["LICENSE.md"]);
  const mark = JSON.parse(await readFile(markSource,"utf8")).files;
  for (const [name,file] of [["goreemark.wasm","goreemark_web.wasm"],["goreemark.NOTICES.txt","NOTICES.txt"],["goreemark.LICENSE.txt","LICENSE"]]) names.set("vendor/"+name,mark[file]);
  for (const [name,digest] of Object.entries(JSON.parse(await readFile(brandSource,"utf8")).files)) { names.set("brand/"+name,digest); if (name==="favicon.ico") names.set(name,digest); }
  names.set("gc-ui/LICENSE",pin.files.LICENSE);
  names.set("gc-ui/SOURCE.json",null);
  for (const [name,digest] of Object.entries(pin.files)) {
    if (/^src\/[A-Za-z0-9_-]+\.(js|css)$/.test(name)) names.set("gc-ui/"+name.slice(4),digest);
  }
  const assets = new Map();
  let total = 0;
  for (const [name,digest] of names) {
    const path = join(root,name);
    const st = await lstat(path);
    if (!st.isFile() || st.size > maxBytes) throw Error("invalid static asset: "+name);
    const bytes = await readFile(path);
    total += bytes.length;
    if (bytes.length !== st.size || total > 16*maxBytes) throw Error("invalid asset inventory size");
    if (digest && createHash("sha256").update(bytes).digest("hex") !== digest) throw Error((name.startsWith("vendor/")?"vendored":name.startsWith("brand/")?"brand":"UI")+" asset mismatch: "+name);
    if (name==="gc-ui/SOURCE.json" && !bytes.equals(Buffer.from(JSON.stringify(pin,null,2)+"\n"))) throw Error("UI manifest mismatch");
    assets.set("/"+name,{bytes,type:types[extname(name)]||"text/plain; charset=utf-8"});
  }
  assets.set("/",assets.get("/index.html"));
  return (req,res) => {
    const headers = {
      "Cache-Control":"no-store",
      "X-Content-Type-Options":"nosniff",
      "Referrer-Policy":"no-referrer",
      "X-Frame-Options":"DENY",
      "Content-Security-Policy":"script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    };
    const deny = (status,extra={}) => {res.writeHead(status,{...headers,...extra,"Content-Length":"0"});res.end();};
    if (req.headers.host !== "127.0.0.1:"+req.socket.localPort) return deny(421);
    if (req.method !== "GET" && req.method !== "HEAD") return deny(405,{"Allow":"GET, HEAD"});
    // Exact request targets only: no decoding, query, directory or API fallback.
    const asset = assets.get(req.url);
    if (!asset) return deny(404);
    res.writeHead(200,{...headers,"Content-Type":asset.type,"Content-Length":String(asset.bytes.length)});
    res.end(req.method==="HEAD" ? undefined : asset.bytes);
  };
}

export async function startStaticHost() {
  const server = createServer(await loadStaticHandler());
  server.requestTimeout=10000;
  server.headersTimeout=5000;
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  return server;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if (process.argv.length!==2) throw Error("no arguments accepted; fixed loopback-only development host");
  const server = await startStaticHost();
  console.log("Development assets only: http://127.0.0.1:"+server.address().port+"/");
}
