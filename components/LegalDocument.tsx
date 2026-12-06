import Link from "next/link";
import type { ReactNode } from "react";
import { LegalTextLink } from "@/components/LegalTextLink";
import { SUPPORT_EMAIL, TAKEDOWN_EMAIL, contactMailtoAddress } from "@/lib/site-contact";

const emailLinkClass =
  "font-medium text-foreground underline decoration-accent-line underline-offset-2 hover:decoration-accent";

function EmailValue({ value, children }: { value: string; children?: ReactNode }) {
  const address = contactMailtoAddress(value);
  const label = children ?? value;
  if (!address) {
    return <span className="font-medium text-foreground">{label}</span>;
  }
  return (
    <a className={emailLinkClass} href={`mailto:${address}`}>
      {label}
    </a>
  );
}

export function LegalEmailLink({ children }: { children?: ReactNode }) {
  return <EmailValue value={TAKEDOWN_EMAIL}>{children}</EmailValue>;
}

export function SupportEmailLink({ children }: { children?: ReactNode }) {
  return <EmailValue value={SUPPORT_EMAIL}>{children}</EmailValue>;
}

/** The published contact: one email. No street address and no phone number. */
export function SiteContactFacts({ linkTakedownPage = false }: { linkTakedownPage?: boolean }) {
  return (
    <dl className="space-y-3">
      <div>
        <dt className="font-medium text-foreground">Email</dt>
        <dd>
          <SupportEmailLink />
          {linkTakedownPage ? (
            <>
              . What to include is on the <LegalTextLink href="/copyright">report page</LegalTextLink>.
            </>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}

export function LegalDocument({
  title,
  lede,
  children,
}: {
  title: string;
  lede: string;
  children: ReactNode;
}) {
  return (
    <div className="container legal-shell footer-page">
      <article className="panel stack-lg legal-doc">
        <h1 className="legal-title">{title}</h1>
        <p className="legal-lede">{lede}</p>
        <div className="legal-body stack-lg">{children}</div>
      </article>
    </div>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-xl font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

export function LegalLinks({ current }: { current: "terms" | "privacy" | "copyright" | "contact" }) {
  const items = [
    { href: "/terms", id: "terms" as const, label: "Terms" },
    { href: "/privacy", id: "privacy" as const, label: "Privacy" },
    { href: "/copyright", id: "copyright" as const, label: "Copyright" },
    { href: "/contact", id: "contact" as const, label: "Contact" },
  ];
  return (
    <nav aria-label="Legal pages" className="legal-links">
      {items.map((item) =>
        item.id === current ? (
          <span key={item.id} aria-current="page" className="font-semibold text-foreground">
            {item.label}
          </span>
        ) : (
          <Link
            key={item.id}
            href={item.href}
            className="font-medium text-foreground underline decoration-accent-line underline-offset-2 hover:decoration-accent"
          >
            {item.label}
          </Link>
        ),
      )}
    </nav>
  );
}
