// Public site details: the contact address appears on the legal pages and in Settings.
export const SITE = {
  name: "Confu",
  contactEmail: "confuedu.ai@gmail.com",
  // Help with accounts, cancelling and billing: the refund and contact pages.
  supportEmail: "scartegy@gmail.com",
  // The source code. Confu is open source.
  repo: "https://github.com/narensen/Confu",
  // Where links in emails and calendar feeds point.
  url: (process.env.NEXT_PUBLIC_SITE_URL ?? "https://confu.lol").replace(/\/$/, ""),
};
