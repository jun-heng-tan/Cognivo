// The Projects search rule (PD14, see Projects_Implementation.md), shared so the list in the renderer and the CSV export in
// main keep exactly the same projects.

/** True when the name contains the trimmed search text, ignoring case. An empty search matches all. */
export function matchesProjectSearch(name: string, search: string): boolean {
  const q = search.trim().toLowerCase()
  return q === '' || name.toLowerCase().includes(q)
}
