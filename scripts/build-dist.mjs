// Build the Cloudflare Pages deploy directory (dist/) from the repo root.
// Parity with the current manual flow: copy everything except VCS/CI files,
// functions/ (packed into _worker.js), .gitignore, and the local podcast queue.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const dist = join(root, 'dist');
const EXCLUDE = new Set(['.git', '.github', 'dist', 'functions', '.gitignore', 'node_modules', '.wrangler']);
const EXCLUDE_FILES = new Set(['data/podcast-pending.json']);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const entry of readdirSync(root)) {
  if (EXCLUDE.has(entry)) continue;
  cpSync(join(root, entry), join(dist, entry), {
    recursive: true,
    filter: (src) => {
      const rel = src.slice(root.length + 1);
      if (EXCLUDE_FILES.has(rel)) return false;
      if (/^data\/podcast-batch.*\.json$/.test(rel)) return false;
      return true;
    },
  });
}

// Pack functions/api/*.js into dist/_worker.js with a route table,
// the same transform the cron jobs do by hand today.
const fnDir = join(root, 'functions', 'api');
const files = readdirSync(fnDir).filter((f) => f.endsWith('.js')).sort();
const routes = [];
let body = '';
for (const file of files) {
  const name = file.replace(/\.js$/, '');
  const handler = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()) + 'Handler';
  const src = readFileSync(join(fnDir, file), 'utf8');
  if (!/export\s+async\s+function\s+onRequestGet/.test(src)) {
    throw new Error(`${file}: no exported onRequestGet, refusing to pack`);
  }
  body += src.replace(/export\s+async\s+function\s+onRequestGet/, `async function ${handler}`) + '\n';
  routes.push(`  '/api/${name}': ${handler},`);
}
body += `const ROUTES = {\n${routes.join('\n')}\n};\n`;
body += `export default {\n  async fetch(request, env, ctx) {\n    const { pathname } = new URL(request.url);\n    const handler = ROUTES[pathname];\n    if (handler) return handler({ request, env, ctx, waitUntil: ctx.waitUntil.bind(ctx) });\n    return env.ASSETS.fetch(request);\n  },\n};\n`;
writeFileSync(join(dist, '_worker.js'), body);
console.log(`dist ready: ${files.length} API routes packed (${files.join(', ')})`);
