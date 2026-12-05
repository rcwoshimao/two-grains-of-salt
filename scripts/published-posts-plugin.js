// Vite plugin that keeps hidden posts out of the production site and emits /posts.json.
//
// The app reads its posts from the virtual module `virtual:published-posts`:
// - In `vite dev`, every post is included, so hidden posts can still be previewed at /post/<slug>.
// - In `vite build`, posts with `hidden: true` are left out completely: their text, title, slug,
//   images and git-history entry never reach dist/. A final check fails the build if any of them
//   still shows up in the output.
// It also writes dist/posts.json (the 3 newest published posts) from the same source.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const VIRTUAL_ID = 'virtual:published-posts';
const RESOLVED_ID = '\0' + VIRTUAL_ID;
const SITE_URL = 'https://two-grains-of-salt.vercel.app';
// The feed only lists each post's title, date, link and short summary: never the post text.
const FEED_LIMIT = 3;
const IMAGE_EXTS = '{png,PNG,jpg,JPG,jpeg,JPEG,gif,GIF,webp,WEBP,svg,SVG}';

function walkJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkJsFiles(fullPath));
    else if (entry.isFile() && entry.name.endsWith('.js')) results.push(fullPath);
  }
  return results;
}

// Same rule as src/utils/blogUtils.js: date from the file name, then git history.
function getCreatedAt(fileName, gitHistory) {
  const base = fileName.replace(/\.js$/i, '');
  let m = base.match(/^(\d{4})(\d{2})(\d{2})(?:-|$)/) || base.match(/-(\d{4})(\d{2})(\d{2})$/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toISOString();
  return gitHistory[fileName]?.createdAt || null;
}

async function loadPosts(root) {
  const postsDir = path.join(root, 'src/posts');
  const historyPath = path.join(root, 'src/data/git-history.json');
  const gitHistory = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf-8'))
    : {};

  const posts = [];
  for (const file of walkJsFiles(postsDir)) {
    // Cache-bust so a rebuild in the same process sees edits.
    const mod = await import(pathToFileURL(file).href + '?t=' + fs.statSync(file).mtimeMs);
    const fileName = path.basename(file);
    const meta = mod.metadata || {};
    posts.push({
      file,
      fileName,
      dir: path.dirname(file),
      slug: fileName.replace(/\.js$/, ''),
      title: meta.title || mod.title,
      summary: meta.summary || mod.summary,
      hidden: Boolean(meta.hidden || mod.hidden),
      createdAt: getCreatedAt(fileName, gitHistory),
    });
  }
  return { posts, gitHistory };
}

function buildFeedJson(posts) {
  const feedPosts = posts
    .filter((p) => !p.hidden && p.title && p.createdAt)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, FEED_LIMIT)
    .map((p) => {
      const entry = {
        title: p.title,
        date: p.createdAt.slice(0, 10),
        url: `${SITE_URL}/post/${encodeURIComponent(p.slug)}`,
      };
      if (typeof p.summary === 'string' && p.summary.trim()) entry.summary = p.summary.trim();
      return entry;
    });
  return JSON.stringify({ posts: feedPosts }, null, 2) + '\n';
}

function toRootPath(root, absPath) {
  return '/' + path.relative(root, absPath).split(path.sep).join('/');
}

export default function publishedPosts() {
  let root;
  let isBuild = false;
  let data;

  return {
    name: 'published-posts',
    enforce: 'pre',

    configResolved(config) {
      root = config.root;
      isBuild = config.command === 'build';
    },

    async buildStart() {
      if (isBuild) data = await loadPosts(root);
    },

    // In `vite dev`, serve /posts.json fresh from the post files on every request.
    configureServer(server) {
      server.middlewares.use('/posts.json', async (_req, res, next) => {
        try {
          const { posts } = await loadPosts(root);
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(buildFeedJson(posts));
        } catch (err) {
          next(err);
        }
      });
    },

    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },

    load(id) {
      if (id !== RESOLVED_ID) return;

      const postGlobs = ['/src/posts/**/*.js'];
      const imageGlobs = [`/src/posts/**/*.${IMAGE_EXTS}`];

      if (!isBuild) {
        return [
          `export const postModules = import.meta.glob(${JSON.stringify(postGlobs)}, { eager: true });`,
          `export const postImages = import.meta.glob(${JSON.stringify(imageGlobs)}, { eager: true, query: '?url', import: 'default' });`,
          `export { default as gitHistory } from '/src/data/git-history.json';`,
        ].join('\n');
      }

      const hidden = data.posts.filter((p) => p.hidden);
      const hiddenDirs = [...new Set(hidden.map((p) => toRootPath(root, p.dir)))];
      const hiddenFiles = hidden.map((p) => toRootPath(root, p.file));
      // Exclude a hidden post's whole folder (text and images), unless the folder is src/posts itself.
      const excludes = [
        ...hiddenFiles.map((f) => '!' + f),
        ...hiddenDirs.filter((d) => d !== '/src/posts').map((d) => `!${d}/**`),
      ];

      const hiddenNames = new Set(hidden.map((p) => p.fileName));
      const publicHistory = Object.fromEntries(
        Object.entries(data.gitHistory).filter(([name]) => !hiddenNames.has(name))
      );

      return [
        `export const postModules = import.meta.glob(${JSON.stringify([...postGlobs, ...excludes])}, { eager: true });`,
        `export const postImages = import.meta.glob(${JSON.stringify([...imageGlobs, ...excludes])}, { eager: true, query: '?url', import: 'default' });`,
        `export const gitHistory = ${JSON.stringify(publicHistory)};`,
      ].join('\n');
    },

    generateBundle(_options, bundle) {
      if (!isBuild) return;

      this.emitFile({
        type: 'asset',
        fileName: 'posts.json',
        source: buildFeedJson(data.posts),
      });

      // Safety net: fail the build if anything from a hidden post made it into the output.
      const hidden = data.posts.filter((p) => p.hidden);
      const markers = hidden.flatMap((p) => [
        `posts/${path.basename(p.dir)}/`,
        p.fileName,
        ...(p.title ? [p.title] : []),
      ]);
      for (const [fileName, out] of Object.entries(bundle)) {
        const text =
          out.type === 'chunk'
            ? out.code
            : typeof out.source === 'string'
              ? out.source
              : Buffer.from(out.source).toString('latin1');
        const found = markers.find((m) => text.includes(m));
        if (found) {
          this.error(`Hidden post content leaked into ${fileName} (matched "${found}")`);
        }
      }
    },
  };
}
