// Production build: bundle the API (and the TypeScript-source workspace
// packages it imports, e.g. @fieldio/database) into dist/server.js. Every real
// npm dependency stays external and is loaded from node_modules at runtime,
// so native modules (Prisma's engine, bcrypt, sharp…) keep working.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})];
// Workspace packages are TypeScript source with no build step: bundle them.
const external = deps.filter((name) => !name.startsWith('@fieldio/'));

await build({
    // The server, plus admin scripts that must run inside the production image.
    entryPoints: { server: 'src/server.ts', 'create-company': 'scripts/create-company.ts', 'set-plan': 'scripts/set-plan.ts' },
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: true,
    // The Prisma client is generated into node_modules/@prisma/client and must
    // stay external alongside its query engine.
    external: [...external, '@prisma/client', '.prisma/client'],
    logLevel: 'info',
});
