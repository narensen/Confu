import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/LegalPage";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contact — Confu",
  description: "Get help with your Confu account, a cancellation or a billing question.",
  alternates: { canonical: "/contact" },
};

const link = "underline underline-offset-4";

export default function ContactPage() {
  return (
    <LegalPage eyebrow="Contact" title="Contact Confu" email={null}>
      <p>
        For support, account access, cancellations, or billing questions, email{" "}
        <a href={`mailto:${SITE.supportEmail}`} className={link}>
          {SITE.supportEmail}
        </a>
        . We aim to reply within 2 business days.
      </p>
      <p>
        Product: Confu (
        <a href="https://confu.lol" className={link}>
          https://confu.lol
        </a>
        )
      </p>
      <p>
        See also{" "}
        <Link href="/pricing" className={link}>
          pricing
        </Link>{" "}
        and the{" "}
        <Link href="/refund" className={link}>
          refund and cancellation policy
        </Link>
        .
      </p>
    </LegalPage>
  );
}
