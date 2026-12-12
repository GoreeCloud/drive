// SPDX-License-Identifier: Apache-2.0
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const ui = join(root, "../../third_party/gc-ui");
const source = JSON.parse(await readFile(join(ui, "SOURCE.json"), "utf8"));
for (const [name, digest] of Object.entries(source.files)) {
  const actual = createHash("sha256").update(await readFile(join(ui, name))).digest("hex");
  if (actual !== digest) throw Error("GC UI source mismatch: " + name);
}
const output = join(root, "dist");
await mkdir(output, { recursive: true });
await cp(join(root, "src"), output, { recursive: true });
await cp(join(ui, "src"), join(output, "gc-ui"), { recursive: true });
await cp(join(ui, "LICENSE"), join(output, "gc-ui", "LICENSE"));
await cp(join(root, "../../LICENSE"), join(output, "LICENSE"));
await writeFile(join(output, "gc-ui", "SOURCE.json"), JSON.stringify(source, null, 2)+"\n");
console.log("Built Drive web client against GC UI " + source.revision);
