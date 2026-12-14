// Preserve multiline text and neutralize spreadsheet formula prefixes.
function cell(value: string) {
  const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/u.test(value)
    ? "'" + value
    : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function activityCsv(
  events: { createdAt: Date; action: string; detail: string }[],
) {
  return (
    "\uFEFF" +
    [
      "Data (UTC);Ação;Detalhes",
      ...events.map((event) =>
        [event.createdAt.toISOString(), event.action, event.detail]
          .map(cell)
          .join(";"),
      ),
    ].join("\r\n") +
    "\r\n"
  );
}
