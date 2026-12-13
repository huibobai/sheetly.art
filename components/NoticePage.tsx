import Link from "next/link";

export function NoticePage({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { href: string; label: string };
}) {
  return (
    <section className="band footer-page">
      <div className="container stack-lg">
        <h1>{title}</h1>
        <p className="lead">{body}</p>
        {action ? (
          <Link href={action.href} className="btn btn-primary">
            {action.label}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
