/** Escape CSV syntax and keep untrusted research text inert in a spreadsheet. */
export function researchCsvCell(value: string | null | undefined): string {
  const raw = value == null ? '' : String(value);
  const text = /^[\s\u0000-\u001f]*[=+\-@]/u.test(raw.normalize('NFKC')) || /^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
