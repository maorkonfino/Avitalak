/*
 * Mail is stored as plain text. One kind of line, the link that approves arrival, is also sent as a
 * button: the formatted copy is made from the text at the moment of sending.
 */

const BUTTON_LINE = /^.*?: (https?:\/\/\S+\/confirm\/\S+)$/m

const escape = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const lines = (v: string) => escape(v).replace(/\n/g, '<br>')

export const approvalLine = (url: string) => `לאישור הגעה: ${url}`

/** The formatted copy, or nothing for a message with no button. */
export function htmlFor(body: string): string | undefined {
  const match = BUTTON_LINE.exec(body)
  if (!match) return
  const button = `<a href="${escape(match[1]!)}" style="display:inline-block;background:#a34a21;color:#ffffff;text-decoration:none;border-radius:999px;padding:12px 32px;font-size:17px">אישור הגעה</a>`
  const before = body.slice(0, match.index)
  const after = body.slice(match.index + match[0].length)
  return `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#301d10">${lines(before)}${button}${lines(after)}</div>`
}
