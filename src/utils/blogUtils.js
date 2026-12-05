import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';
// Posts, post images and git history, with hidden posts removed in production builds.
// See scripts/published-posts-plugin.js.
import { postModules, postImages, gitHistory as publishedGitHistory } from 'virtual:published-posts';

// Configure marked with KaTeX and image handling
const renderer = {
  code(code, language) {
    if (language === 'math') {
      try {
        return katex.renderToString(code, {
          throwOnError: false,
          displayMode: true
        });
      } catch (err) {
        return code;
      }
    }
    return false; // Let marked handle other languages
  },
  codespan(code) {
    if (code.startsWith('$') && code.endsWith('$')) {
      try {
        return katex.renderToString(code.slice(1, -1), {
          throwOnError: false,
          displayMode: false
        });
      } catch (err) {
        return code;
      }
    }
    return false; // Let marked handle regular inline code
  },
  image(href, title, text) {
    try {
      // If it's an external URL (starts with http:// or https://)
      if (href.match(/^https?:\/\//)) {
        return `<img src="${href}" alt="${text}" title="${title || ''}" class="blog-image" />`;
      }

      // For local images, derive slug directly from URL path to avoid recursion.
      // Calling getPostBySlug here would recurse while marked() is already rendering a post.
      const pathParts = window.location.pathname.split('/').filter(Boolean);
      const currentSlug = pathParts[pathParts.length - 1];
      if (currentSlug) {
        const postSpecificImg = postImages[`/src/posts/${currentSlug}/${href}`];
        if (!postSpecificImg) throw new Error('Image not found');
        return `<img src="${postSpecificImg}" alt="${text}" title="${title || ''}" class="blog-image" />`;
      }

      // Fallback for non-post pages or missing slug.
      const commonImg = new URL(`../assets/${href}`, import.meta.url).href;
      return `<img src="${commonImg}" alt="${text}" title="${title || ''}" class="blog-image" />`;
    } catch (err) {
      console.warn('Failed to load image:', href);
      return `<img src="${href}" alt="${text}" title="${title || ''}" class="blog-image" />`;
    }
  }
};

marked.use({ renderer });

// Import all blog posts
const blogPosts = postModules;

// Import git history
const gitHistory = publishedGitHistory || {};


function getCreatedAtFromFilename(fileName) {
  const base = String(fileName || '').trim().replace(/\.js$/i, '');
  let match = base.match(/^(\d{4})(\d{2})(\d{2})(?:-|$)/);
  if (match) {
    return new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], 12)).toISOString();
  }
  match = base.match(/-(\d{4})(\d{2})(\d{2})$/);
  if (match) {
    return new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], 12)).toISOString();
  }
  return null;
}

function resolvePostDates(fileName) {
  const fromHistory = gitHistory[fileName];
  const fromFilename = getCreatedAtFromFilename(fileName);
  const now = new Date().toISOString();

  const createdAt = fromFilename || fromHistory?.createdAt || now;
  let updatedAt = fromHistory?.updatedAt || createdAt;
  if (new Date(updatedAt) < new Date(createdAt)) {
    updatedAt = createdAt;
  }

  return { createdAt, updatedAt };
}

export const getAllPosts = () => {
  return Object.entries(blogPosts)
    .map(([filePath, post]) => {
      const fileName = filePath.split('/').pop();
      const slug = fileName.replace('.js', '');
      const dates = resolvePostDates(fileName);
      
      return {
        title: post.metadata?.title || post.title,
        slug: slug, // Always use filename as slug
        createdAt: dates.createdAt,
        updatedAt: dates.updatedAt,
        hidden: post.metadata?.hidden || post.hidden || false,
        summary: post.metadata?.summary || post.summary, // Fixed the bug
        tags: post.metadata?.tags || post.tags || []
      };
    })
    .filter(post => !post.hidden)
    // Always sort by creation date (newest first), never by update date
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
};

export const getPostBySlug = (slug) => {
  const [filePath, post] = Object.entries(blogPosts).find(
    ([filePath, _]) => filePath.split('/').pop().replace('.js', '') === slug
  ) || [null, null];
  
  if (!post) return null;
  
  const fileName = filePath.split('/').pop();
  const dates = resolvePostDates(fileName);
  
  return {
    title: post.metadata?.title || post.title,
    summary: post.metadata?.summary || post.summary || '',
    slug: slug,
    createdAt: dates.createdAt,
    updatedAt: dates.updatedAt,
    content: marked(post.content),
    tags: post.metadata?.tags || post.tags || []
  };
};

// Add a new function to get all unique tags organized by categories
export const getTagsByCategory = () => {
  const posts = getAllPosts();
  const categoryMap = {
    Tech: {
      name: 'Tech',
      subcategories: new Set()
    },
    Life: {
      name: 'Life',
      subcategories: new Set()
    },
    Other: {
      name: 'Other',
      subcategories: new Set()
    }
  };

  posts.forEach(post => {
    (post.tags || []).forEach(tag => {
      // Check if the tag itself is a main category
      if (categoryMap[tag]) {
        return;
      }

      // Try to find which category this tag belongs to
      if (tag.startsWith('Tech/')) {
        categoryMap.Tech.subcategories.add(tag.split('/')[1]);
      } else if (tag.startsWith('Life/')) {
        categoryMap.Life.subcategories.add(tag.split('/')[1]);
      } else {
        // If no category prefix, put in Other
        categoryMap.Other.subcategories.add(tag);
      }
    });
  });

  // Convert Sets to sorted arrays and remove empty categories
  return Object.entries(categoryMap)
    .filter(([_, category]) => category.subcategories.size > 0)
    .map(([_, category]) => ({
      ...category,
      subcategories: Array.from(category.subcategories).sort()
    }));
};

// Modify getAllTags to return flat list including both categories and subcategories
export const getAllTags = () => {
  const posts = getAllPosts();
  const tagSet = new Set();
  posts.forEach(post => {
    (post.tags || []).forEach(tag => {
      // Add the full tag (e.g., "Tech/Reinforcement Learning")
      tagSet.add(tag);
      
      // If it's a categorized tag, also add the category
      if (tag.includes('/')) {
        const category = tag.split('/')[0];
        tagSet.add(category);
      }
    });
  });
  return Array.from(tagSet).sort();
}; 

