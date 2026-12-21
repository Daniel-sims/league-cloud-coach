/**
 * Copies text that is still being fetched. Safari only allows a copy started
 * inside the click, so the clipboard is handed the promise straight away.
 * False when the browser refuses; rejects only if the text itself fails.
 */
export async function copyWhenReady(text: Promise<string>): Promise<boolean> {
  try {
    const blob = text.then((value) => new Blob([value], { type: 'text/plain' }))
    blob.catch(() => {})
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    return true
  } catch {
    const value = await text
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      return false
    }
  }
}
