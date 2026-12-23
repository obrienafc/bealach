import Link from 'next/link';

const LINKS = [
  ['/league', 'League table'],
  ['/refunds', 'Delay refunds'],
  ['/report', 'Commute report'],
] as const;

/** A reading page beside the app: wordmark home, the other pages, a title and its content. */
export function Page({ path, title, lead, children }: { path: string; title: string; lead: string; children: React.ReactNode }) {
  return (
    <div className="page">
      <div className="page-in">
        <header className="page-head">
          <Link className="wordmark" href="/" aria-label="Bealach home">
            bealach<span aria-hidden>.</span>
          </Link>
          <nav aria-label="More from Bealach">
            {LINKS.map(([href, label]) => (
              <Link key={href} href={href} aria-current={href === path ? 'page' : undefined}>
                {label}
              </Link>
            ))}
          </nav>
        </header>
        <main>
          <h1 className="page-title">{title}</h1>
          <p className="page-lead">{lead}</p>
          {children}
        </main>
        <footer className="credits">
          Train data: Iarnród Éireann. Buses: NTA, CC BY 4.0. Recorded by Bealach, which isn’t connected to any operator. Built by{' '}
          <a href="https://patrickob.tech">Patrick O’Brien</a>.
        </footer>
      </div>
    </div>
  );
}
