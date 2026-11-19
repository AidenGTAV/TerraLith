import { build } from 'esbuild';
import { compile as compileTailwind, optimize as optimizeCss } from '@tailwindcss/node';
import fs from 'node:fs';
import path from 'node:path';

const ignoreCssPlugin = {
  name: 'ignore-css',
  setup(b) {
    b.onResolve({ filter: /\.css$/ }, (args) => ({
      path: args.path,
      namespace: 'ignore-css',
    }));
    b.onLoad({ filter: /.*/, namespace: 'ignore-css' }, () => ({
      contents: '',
      loader: 'js',
    }));
  },
};

const inlineWorkerPlugin = {
  name: 'inline-worker',
  setup(b) {
    b.onResolve({ filter: /\?worker$/ }, (args) => {
      const cleanPath = args.path.replace(/\?worker$/, '');
      const baseDir = args.resolveDir || process.cwd();
      const candidates = [
        path.resolve(baseDir, cleanPath),
        path.resolve(baseDir, `${cleanPath}.ts`),
        path.resolve(baseDir, `${cleanPath}.js`),
      ];
      const resolved = candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
      return {
        path: resolved,
        namespace: 'inline-worker',
      };
    });
    b.onLoad({ filter: /.*/, namespace: 'inline-worker' }, async (args) => {
      const workerResult = await build({
        entryPoints: [args.path],
        bundle: true,
        format: 'iife',
        minify: true,
        write: false,
        define: {
          'process.env.NODE_ENV': '"production"',
        },
      });
      const workerCode = workerResult.outputFiles.map((f) => f.text).join('\n');
      const contents = `
const __workerSource = ${JSON.stringify(workerCode)};
export default function InlineWorker() {
  const blob = new Blob([__workerSource], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  const w = new Worker(url);
  const origTerminate = w.terminate.bind(w);
  w.terminate = () => {
    URL.revokeObjectURL(url);
    origTerminate();
  };
  return w;
}
`;
      return {
        contents,
        loader: 'js',
      };
    });
  },
};

function collectSourceFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function extractTailwindCandidates(files) {
  const candidates = new Set();
  const tokenRe = /[^\s"'`<>(){}]+/g;
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    let match;
    while ((match = tokenRe.exec(content)) !== null) {
      candidates.add(match[0]);
    }
  }
  return Array.from(candidates);
}

async function compileFullCss() {
  const cssPath = path.resolve('src/index.css');
  const cssInput = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
  if (!cssInput) return '';

  const compiler = await compileTailwind(cssInput, {
    base: process.cwd(),
    onDependency: () => {},
  });

  const scanFiles = [
    ...(fs.existsSync('index.html') ? ['index.html'] : []),
    ...collectSourceFiles('src', ['.ts', '.tsx', '.js', '.jsx']),
  ];
  const candidates = extractTailwindCandidates(scanFiles);
  const builtCss = compiler.build(candidates);
  const optimized = optimizeCss(builtCss, { minify: true });
  return optimized.code;
}

async function run() {
  const [bundleResult, compiledCss] = await Promise.all([
    build({
      entryPoints: ['src/main.tsx'],
      bundle: true,
      format: 'iife',
      minify: true,
      write: false,
      plugins: [ignoreCssPlugin, inlineWorkerPlugin],
      define: {
        'process.env.NODE_ENV': '"production"',
      },
    }),
    compileFullCss(),
  ]);

  // Escape closing script tags safely inside bundled JS
  const jsBundle = bundleResult.outputFiles
    .map((f) => f.text)
    .join('\n')
    .replace(/<\/(script)/gi, '<\\/$1');

  const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TerraLith — Standalone</title>
  <style>${compiledCss}</style>
</head>
<body data-state="title">
  <div id="root"></div>
  <!--TERRALITH_SAVE_HOOK-->
  <script id="terralith-bundle">${jsBundle}</script>
</body>
</html>`;

  fs.mkdirSync('public', { recursive: true });
  fs.writeFileSync(path.join('public', 'TerraVox.html'), html, 'utf8');
  console.log(`Generated self-contained public/TerraVox.html (${(html.length / 1024).toFixed(1)} KB)`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
