const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

/** Word and character counts as shown in the status bar. Characters are user-perceived code points. */
export const countText = (text: string) => {
  let words = 0
  for (const s of segmenter.segment(text)) if (s.isWordLike === true) words++
  return { words, chars: [...text].length }
}
