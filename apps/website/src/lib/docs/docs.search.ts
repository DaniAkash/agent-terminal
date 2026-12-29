export type SearchEntry = {
  slug: string
  title: string
  headings: { text: string; id: string }[]
  text: string
}

export type SearchResult = {
  href: string
  title: string
  heading: string | null
  snippet: string
}

function snippetAround(text: string, term: string): string {
  const index = text.toLowerCase().indexOf(term)
  if (index === -1) return text.slice(0, 140)
  const start = Math.max(0, index - 50)
  const slice = text.slice(start, start + 140)
  return `${start > 0 ? '…' : ''}${slice}${start + 140 < text.length ? '…' : ''}`
}

/** Every term must appear in the doc; titles and headings outrank body text. */
export function searchDocs(
  index: SearchEntry[],
  query: string,
  limit = 8,
): SearchResult[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const scored = index.flatMap((entry) => {
    const title = entry.title.toLowerCase()
    const text = entry.text.toLowerCase()
    const haystack = `${title} ${entry.headings.map((h) => h.text.toLowerCase()).join(' ')} ${text}`
    if (!terms.every((term) => haystack.includes(term))) return []
    const heading = entry.headings.find((h) =>
      terms.every((term) => h.text.toLowerCase().includes(term)),
    )
    const score =
      terms.filter((term) => title.includes(term)).length * 10 +
      (heading ? 5 : 0) +
      terms.filter((term) => text.includes(term)).length
    return [
      {
        score,
        result: {
          href: `/docs/${entry.slug}${heading ? `#${heading.id}` : ''}`,
          title: entry.title,
          heading: heading?.text ?? null,
          snippet: snippetAround(entry.text, terms[0]),
        },
      },
    ]
  })
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ result }) => result)
}
