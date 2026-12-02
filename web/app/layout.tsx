import './globals.css';
export const metadata = { title: 'KW-dane', description: 'Księgi wieczyste – wspólna baza danych' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="pl"><body>{children}</body></html>);
}
