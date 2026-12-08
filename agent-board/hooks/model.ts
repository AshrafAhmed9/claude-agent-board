const FAMILIES: [string, string][] = [
  ['opus', 'Opus'],
  ['sonnet', 'Sonnet'],
  ['haiku', 'Haiku'],
  ['fable', 'Fable'],
]

// A model id as a short family name; the raw id when it is none of these.
export const modelFamily = (model: string | undefined): string => {
  if (!model) return 'inherits'
  const id = model.toLowerCase()
  return FAMILIES.find(([key]) => id.includes(key))?.[1] ?? model
}

export type Recent = { at: number; text: string }

// Newest first, at most five.
export const pushRecent = (list: Recent[] | undefined, call: Recent): Recent[] =>
  [call, ...(list ?? [])].slice(0, 5)
