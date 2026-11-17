import { build } from 'esbuild';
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

async function run() {
  const result = await build({
    entryPoints: ['src/main.tsx'],
    bundle: true,
    format: 'esm',
    minify: true,
    write: false,
    external: ['three', 'three/*'],
    plugins: [ignoreCssPlugin],
    define: {
      'process.env.NODE_ENV': '"production"',
    },
  });

  const jsBundle = result.outputFiles.map((f) => f.text).join('\n');
  const cssRaw = fs.existsSync('src/index.css')
    ? fs.readFileSync('src/index.css', 'utf8').replace('@import "tailwindcss";', '')
    : '';

  const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TerraLith — Standalone</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script type="importmap">
  {
    "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js",
      "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/"
    }
  }
  </script>
  <style>${cssRaw}</style>
</head>
<body data-state="title">
  <div id="root"></div>
  <script type="module">${jsBundle}</script>
</body>
</html>`;

  fs.mkdirSync('public', { recursive: true });
  fs.writeFileSync(path.join('public', 'TerraVox.html'), html, 'utf8');
  console.log(`Generated public/TerraVox.html (${(html.length / 1024).toFixed(1)} KB)`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
