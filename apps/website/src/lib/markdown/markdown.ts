import { Marked, type Token, type Tokens } from 'marked'
import Prism from 'prismjs'
import 'prismjs/components/prism-bash.js'
import 'prismjs/components/prism-json.js'
import 'prismjs/components/prism-typescript.js'
import 'prismjs/components/prism-toml.js'
import 'prismjs/components/prism-yaml.js'
import 'prismjs/components/prism-diff.js'

export const REPO_URL = 'https://github.com/DaniAkash/agent-terminal'
const BLOB_URL = `${REPO_URL}/blob/main`
/** Where the docs live in the repository, relative to its root. */
export const DOCS_PATH = 'apps/website/src/content/docs'
const STATIC_PATH = 'apps/website/static/'

export type Heading = { depth: number; text: string; id: string }

export type RenderedMarkdown = {
  html: string
  title: string | null
  description: string
  headings: Heading[]
  text: string
}

/**
 * `doc` is a file from the docs folder: its HTML is trusted like code, its relative
 * links are rewritten and its first `#` heading becomes the page title.
 * `release` is a body typed into GitHub's release form: raw HTML is shown as
 * text and headings get no anchors, since many releases share one page.
 */
type RenderMode = 'doc' | 'release'

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)
}

// Entities are decoded before tags are stripped, and stripping repeats until
// nothing changes, so no tag (escaped or nested) survives into the text.
export function htmlToText(html: string): string {
  let text = html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
  let previous: string
  do {
    previous = text
    text = text.replace(/<[^>]*>/g, '')
  } while (text !== previous)
  return text.replace(/\s+/g, ' ').trim()
}

/** GitHub's heading anchor algorithm, so links written for GitHub land on the site too. */
export function createSlugger(): (text: string) => string {
  const seen = new Map<string, number>()
  return (text) => {
    const base = text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-')
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  }
}

function splitHash(href: string): [string, string] {
  const index = href.indexOf('#')
  return index === -1 ? [href, ''] : [href.slice(0, index), href.slice(index)]
}

function normalisePath(path: string): string | null {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}

/**
 * Maps a link in a doc to its address on the site. Links are written as on
 * GitHub, relative to the doc or to the repository root (`/README.md`): other
 * docs become `/docs/<slug>`, files under the website's `static/` folder are
 * served by the site, and any other repository file points at GitHub.
 */
// GitHub's convention for theme-specific images, so a doc reads the same on
// github.com and on the site.
const THEME_FRAGMENTS = {
  '#gh-dark-mode-only': 'dark',
  '#gh-light-mode-only': 'light',
} as const

const THEME_IMAGE_CLASS = {
  dark: 'hidden dark:block',
  light: 'dark:hidden',
} as const

export function splitThemeFragment(href: string): {
  src: string
  theme?: 'dark' | 'light'
} {
  for (const [fragment, theme] of Object.entries(THEME_FRAGMENTS)) {
    if (href.endsWith(fragment)) {
      return { src: href.slice(0, -fragment.length), theme }
    }
  }
  return { src: href }
}

export function rewriteDocHref(href: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return href
  if (href.startsWith('#') || href === '') return href
  const [path, hash] = splitHash(href)
  const resolved = normalisePath(
    path.startsWith('/') ? path : `${DOCS_PATH}/${path}`,
  )
  if (resolved === null) return href
  if (resolved.startsWith(`${DOCS_PATH}/`)) {
    const doc = resolved.slice(DOCS_PATH.length + 1).match(/^([^/]+)\.md$/i)
    if (doc) return `/docs/${doc[1].toLowerCase()}${hash}`
  }
  if (resolved.startsWith(STATIC_PATH)) {
    return `/${resolved.slice(STATIC_PATH.length)}${hash}`
  }
  return `${BLOB_URL}/${resolved}${hash}`
}

/**
 * The site uses no em or en dashes, including in older release notes: a dash
 * after a bold label becomes a colon, one between clauses a comma, and one
 * inside a range a hyphen.
 */
export function replaceDashes(body: string): string {
  return body
    .replace(/(\*\*|__)\s+[\u2014\u2013]\s+/g, '$1: ')
    .replace(/\s+[\u2014\u2013]\s+/g, ', ')
    .replace(/[\u2014\u2013]/g, '-')
}

/** Links the short commit hashes git-cliff puts after each release note line. */
export function linkCommitHashes(body: string): string {
  return body.replace(
    /\(([0-9a-f]{7,40})\)/g,
    (_match, sha: string) => `([\`${sha}\`](${REPO_URL}/commit/${sha}))`,
  )
}

function highlight(code: string, lang: string | undefined): string {
  const language = (lang ?? '').toLowerCase()
  const alias: Record<string, string> = {
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    ts: 'typescript',
    yml: 'yaml',
  }
  const name = alias[language] ?? language
  const grammar = Prism.languages[name]
  if (!grammar) return escapeHtml(code)
  return Prism.highlight(code, grammar, name)
}

function isExternal(href: string): boolean {
  return /^https?:\/\//.test(href)
}

function firstParagraph(tokens: Token[]): Tokens.Paragraph | undefined {
  return tokens.find(
    (token): token is Tokens.Paragraph => token.type === 'paragraph',
  )
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`
}

export function renderMarkdown(
  source: string,
  mode: RenderMode,
): RenderedMarkdown {
  const isDoc = mode === 'doc'
  const slug = createSlugger()
  const headings: Heading[] = []
  const marked = new Marked({ gfm: true })
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens)
        const text = htmlToText(inner)
        if (!isDoc) return `<h${depth}>${inner}</h${depth}>\n`
        const id = slug(text)
        headings.push({ depth, text, id })
        return `<h${depth} id="${id}"><a class="heading-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${inner}</h${depth}>\n`
      },
      link({ href, title, tokens }) {
        const target = isDoc ? rewriteDocHref(href) : href
        const inner = this.parser.parseInline(tokens)
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
        const rel = isExternal(target) ? ' rel="noreferrer"' : ''
        return `<a href="${escapeHtml(target)}"${titleAttr}${rel}>${inner}</a>`
      },
      image({ href, title, text }) {
        const { src, theme } = splitThemeFragment(
          isDoc ? rewriteDocHref(href) : href,
        )
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
        const themeAttr = theme ? ` class="${THEME_IMAGE_CLASS[theme]}"` : ''
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}"${titleAttr}${themeAttr} loading="lazy" decoding="async">`
      },
      code({ text, lang }) {
        const language = (lang ?? '').split(/\s/)[0]
        const cls = language ? ` class="language-${escapeHtml(language)}"` : ''
        return `<pre${cls}><code>${highlight(text, language)}</code></pre>\n`
      },
      html({ text }) {
        return isDoc ? text : escapeHtml(text)
      },
    },
  })

  const tokens = marked.lexer(source)
  let title: string | null = null
  if (isDoc) {
    const index = tokens.findIndex(
      (token) => token.type === 'heading' && token.depth === 1,
    )
    if (index !== -1) {
      const heading = tokens[index] as Tokens.Heading
      title = htmlToText(marked.parseInline(heading.text) as string)
      tokens.splice(index, 1)
    }
  }
  const paragraph = firstParagraph(tokens)
  const description = paragraph
    ? truncate(htmlToText(marked.parseInline(paragraph.text) as string), 160)
    : ''
  const html = marked.parser(tokens)
  return { html, title, description, headings, text: htmlToText(html) }
}
