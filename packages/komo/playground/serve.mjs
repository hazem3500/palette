// Serves the playground with live rebuilds: node playground/serve.mjs [port]
import { context } from "esbuild";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = await mkdtemp(join(tmpdir(), "palette-playground-"));
const port = Number(process.argv[2] ?? process.env.PORT ?? 4350);
const build = await context({
  entryPoints: { fixture: join(here, "fixture.ts") },
  outdir: out,
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  sourcemap: "inline",
  minify: process.env.MINIFY === "1",
});
await build.watch();
createServer(async (request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  const html = !pathname.endsWith(".js");
  const file = html ? join(here, "index.html") : resolve(out, `.${pathname}`);
  if (!html && !file.startsWith(out + sep)) return void response.writeHead(403).end();
  try {
    response.writeHead(200, {
      "Content-Type": html ? "text/html; charset=utf-8" : "text/javascript",
      "Cache-Control": "no-store",
    });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, "0.0.0.0", () => console.log(`Palette playground on http://localhost:${port}`));
