export function sanitizeDomSnapshotHtml(html: string): string {
  return html.replace(
    /<input\b([^>]*\btype\s*=\s*["']password["'][^>]*)>/gi,
    (match, attributes) => {
      let next = match;

      if (/\bvalue\s*=/.test(attributes)) {
        next = next.replace(/\bvalue\s*=\s*(["'])[\s\S]*?\1/gi, 'value=""');
      } else {
        next = next.replace(/>$/, ' value="">');
      }

      if (/\bdata-replayright-redacted\s*=/.test(attributes)) {
        return next;
      }

      return next.replace(/>$/, ' data-replayright-redacted="password">');
    }
  );
}
