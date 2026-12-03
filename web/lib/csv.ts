const esc = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;           // ochrona przed wstrzyknięciem formuł w arkuszu
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(head: string[], rows: unknown[][]) {
  return '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
}
export function pobierzCsv(nazwa: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = nazwa; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
