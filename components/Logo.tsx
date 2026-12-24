// The wordmark. On its own, so a public page can show it without pulling in
// the signed-in header and everything behind it (the palette, rooms, voice…).
export function Logo() {
  return (
    <span className="font-serif text-xl font-semibold tracking-tight">
      Confu<span className="text-brand">.</span>
    </span>
  );
}
