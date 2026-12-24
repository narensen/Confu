import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Section } from "@/components/legal/LegalPage";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Refund and Cancellation Policy — Confu",
  description: "How to cancel Confu Pro, and when purchases can be refunded.",
  alternates: { canonical: "/refund" },
};

const link = "underline underline-offset-4";
const email = (
  <a href={`mailto:${SITE.supportEmail}`} className={link}>
    {SITE.supportEmail}
  </a>
);

export default function RefundPage() {
  return (
    <LegalPage eyebrow="Refunds" title="Refund and Cancellation Policy" updated="December 25, 2026" email={SITE.supportEmail}>
      <Section title="No refunds">
        <p>
          All purchases for Confu Pro subscriptions and Exam Pass one-time passes are final and non-refundable, except where a
          refund is required by applicable law.
        </p>
      </Section>
      <Section title="How to cancel a subscription" id="cancel">
        <p>
          You can cancel your Confu Pro monthly subscription at any time from your{" "}
          <Link href="/settings#plan" className={link}>
            account settings
          </Link>{" "}
          or by emailing {email} (or through the Dodo Payments customer portal link in your receipt) before your next billing
          date. After canceling, you keep access until the end of your current paid billing period and will not be charged again.
        </p>
      </Section>
      <Section title="One-time purchases">
        <p>Exam Pass does not renew, so there is nothing to cancel.</p>
      </Section>
      <Section title="Billing errors">
        <p>
          If you believe you were charged in error or charged twice, email {email} with your order receipt and we will look into it.
        </p>
      </Section>
    </LegalPage>
  );
}
