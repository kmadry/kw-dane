import './globals.css';
import { Panel } from '@/components/Panel';
export const metadata = { title: 'KW-dane', description: 'Księgi wieczyste – wspólna baza danych' };
export const viewport = { width: 'device-width', initialScale: 1 };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="pl"><body><Panel>{children}</Panel></body></html>);
}
