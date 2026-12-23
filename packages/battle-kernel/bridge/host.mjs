import { build } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import ts from 'typescript';

const dir = path.resolve(import.meta.dirname, '..');
const out = path.join(dir, 'compiled');
// 只把静态构筑和结果投影编进各自的入口。打包时直接指向源码，检查实际保留的依赖。
async function bundle(name, source, minify = true) {
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'error',
    build: {
      ssr: path.join(dir, source),
      target: 'es2023',
      emptyOutDir: false,
      copyPublicDir: false,
      minify: minify ? 'esbuild' : false,
      outDir: out,
      rollupOptions: { output: { entryFileNames: name + '.mjs', inlineDynamicImports: true } },
    },
  });
  if (name === 'checks') return;
  if (!('output' in result)) throw Error('Expected one bundle for ' + name);
  const { output } = result;
  const [chunk] = output;
  if (
    output.length !== 1 ||
    chunk.type !== 'chunk' ||
    chunk.imports.length ||
    chunk.dynamicImports.length
  )
    throw Error('External dependency in ' + name);
  const live = Object.entries(chunk.modules)
    .filter(([, mod]) => mod.renderedLength > 0)
    .map(([file]) => path.relative(process.cwd(), file).replaceAll('\\', '/'));
  fs.writeFileSync(
    path.join(out, name + '-sources.json'),
    JSON.stringify(live.toSorted(), null, 2),
  );
  const compiler =
    /(?:^src\/(?:data|core\/compiler)\/|packages\/battle-kernel\/bridge\/(?:plan|commands|prepare)\.)/;
  const unexpected = live.filter(
    file =>
      /packages\/battle-kernel\/checks\//.test(file) ||
      (name !== 'compiler' && compiler.test(file)),
  );
  if (unexpected.length)
    throw Error(name + ' contains simulation modules: ' + unexpected.join(', '));
  if (source.endsWith('.mts')) {
    const declarations = ts.transpileDeclaration(fs.readFileSync(path.join(dir, source), 'utf8'), {
      fileName: source,
      compilerOptions: { target: ts.ScriptTarget.ESNext },
    });
    if (declarations.diagnostics?.length)
      throw Error(
        ts.formatDiagnostics(declarations.diagnostics, {
          getCanonicalFileName: n => n,
          getCurrentDirectory: () => dir,
          getNewLine: () => '\n',
        }),
      );
    fs.writeFileSync(path.join(out, name + '.d.mts'), declarations.outputText);
  }
  if (minify)
    console.log(
      name,
      Buffer.byteLength(chunk.code),
      'bytes,',
      live.length,
      'modules, no external imports',
    );
}

await bundle('compiler', 'bridge/compiler.mts');
await bundle('standalone', 'bridge/worker.mjs');
await bundle('client', 'bridge/client.mts');
fs.writeFileSync(
  path.join(out, 'worker.mjs'),
  "import { connectWorker } from './standalone.mjs';\nconnectWorker(self);\n",
);

if (process.argv.includes('--checks')) {
  await bundle('checks', 'checks/host.ts', false);
}
