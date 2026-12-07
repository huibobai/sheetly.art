import Link from "next/link";

const ITEMS = [
  { href: "/printed-test/terms", id: "terms", label: "Terms" },
  { href: "/printed-test/privacy", id: "privacy", label: "Privacy" },
  { href: "/printed-test/refund", id: "refund", label: "Refund" },
  { href: "/printed-test/shipping", id: "shipping", label: "Shipping" },
] as const;

export function PrintedDraftNav({ current }: { current: (typeof ITEMS)[number]["id"] }) {
  return (
    <nav aria-label="Draft printed-sheet pages" className="legal-links">
      {ITEMS.map((item) =>
        item.id === current ? (
          <span key={item.id} aria-current="page">
            {item.label}
          </span>
        ) : (
          <Link key={item.id} href={item.href}>
            {item.label}
          </Link>
        ),
      )}
    </nav>
  );
}
