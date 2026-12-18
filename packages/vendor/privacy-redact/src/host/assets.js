/**
 * Serves the package's OCR, face, and PDF files on the host's own origin.
 * The review element loads them from `/vendor` and does not take a model URL.
 */
import { createReadStream, existsSync, statSync, cpSync } from 'node:fs';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
const vendorDir = fileURLToPath(
  new URL('../../public/vendor/', import.meta.url),
);

const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.ttf': 'font/ttf',
};

/** URL prefix for the vendored files, including the Vite `base`. */
function vendorPrefix(base) {
  const normalized =
    !base || base === './' ? '/' : base.startsWith('/') ? base : `/${base}`;
  const withSlash = normalized.endsWith('/') ? normalized : `${normalized}/`;
  return `${withSlash}vendor`;
}

/** True when `file` is a real file inside the vendored directory. */
function vendorFile(rel) {
  const clean = normalize(rel).replace(/^[/\\]+/, '');
  if (!clean || clean.startsWith('..') || clean.includes(`..${sep}`))
    return null;
  const file = join(vendorDir, clean);
  const root = vendorDir.endsWith(sep) ? vendorDir : vendorDir + sep;
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile())
    return null;
  return file;
}

/**
 * Vite plugin. Copy is for production builds. Dev requests are read from the package.
 * @param {{ languages?: string[] }} [opts] Extra Tesseract codes to copy from
 *   `@tesseract.js-data/<code>` beyond the package's shipped set (eng, hin).
 */
export function privacyRedact(opts = {}) {
  const extraLangs = Array.isArray(opts.languages) ? opts.languages : [];

  /** Copy host-installed OCR language data into the package vendor dir when missing. */
  function copyExtraLanguages() {
    for (const code of extraLangs) {
      if (typeof code !== 'string' || !code) continue;
      const dest = join(vendorDir, 'tesseract', `${code}.traineddata.gz`);
      if (existsSync(dest)) continue;
      const src = join(
        packageRoot,
        'node_modules',
        `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`,
      );
      const hoisted = join(
        packageRoot,
        '..',
        '..',
        `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`,
      );
      // Host node_modules when privacy-redact is nested under the app.
      const hostNm = join(
        process.cwd(),
        'node_modules',
        `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`,
      );
      const from = [src, hoisted, hostNm].find((p) => existsSync(p));
      if (!from) {
        console.warn(
          `[privacy-redact] missing OCR data for "${code}". Install @tesseract.js-data/${code}.`,
        );
        continue;
      }
      cpSync(from, dest);
    }
  }

  return {
    name: 'privacy-redact-assets',
    config() {
      return {
        optimizeDeps: {
          // The review screen imports these on the first file. Prebundle them so that
          // discovery does not reload the page and discard the open document.
          // pdfjs-dist is not prebundled. A prebundle would make the host's copy serve every
          // import, while the worker URL comes from the copy that owns loader.js. Two versions
          // then fail with "The API version does not match the Worker version".
          exclude: ['privacy-redact', 'pdfjs-dist'],
          include: [
            'exifr',
            'pdf-lib',
            'tesseract.js',
            '@zxing/library',
            '@vladmandic/face-api/dist/face-api.esm.js',
          ],
        },
        server: { fs: { allow: [packageRoot] } },
      };
    },
    configResolved() {
      if (!existsSync(vendorDir)) {
        console.warn(
          '[privacy-redact] public/vendor is missing. Run npm install in the privacy-redact package.',
        );
      }
      copyExtraLanguages();
    },
    configureServer(server) {
      const prefix = vendorPrefix(server.config.base);
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url || '').split('?')[0]);
        if (url !== prefix && !url.startsWith(`${prefix}/`)) return next();
        const file = vendorFile(url.slice(prefix.length));
        if (!file) return next();
        res.setHeader(
          'Content-Type',
          types[extname(file)] || 'application/octet-stream',
        );
        createReadStream(file).on('error', next).pipe(res);
      });
    },
    writeBundle(options) {
      copyExtraLanguages();
      if (!options.dir || !existsSync(vendorDir)) return;
      cpSync(vendorDir, join(options.dir, 'vendor'), { recursive: true });
    },
  };
}
