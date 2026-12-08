/** Makes `.ilike()` match the text itself, ignoring only capitals: an underscore, common in email addresses, is otherwise
 * read as "any one character". */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}
