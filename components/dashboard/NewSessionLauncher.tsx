"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { buttonClass } from "@/components/ui";
import { NEW_SESSION_EVENT } from "@/lib/new-session";
import type { SessionKind } from "@/lib/types";

// The dialog's code comes on hover or focus, so it's there by the click.
const loadDialog = () => import("./NewSessionDialog").then((m) => m.NewSessionDialog);
const NewSessionDialog = dynamic(loadDialog, { ssr: false });

export function NewSessionLauncher({ className, label = "+ New session" }: { className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SessionKind | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setKind((e as CustomEvent<{ kind?: SessionKind }>).detail?.kind ?? null);
      setOpen(true);
    };
    window.addEventListener(NEW_SESSION_EVENT, onOpen);
    return () => window.removeEventListener(NEW_SESSION_EVENT, onOpen);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setKind(null);
          setOpen(true);
        }}
        onPointerEnter={() => void loadDialog()}
        onFocus={() => void loadDialog()}
        className={className ?? `${buttonClass} py-2.5`}
      >
        {label}
      </button>
      {open && createPortal(<NewSessionDialog initialKind={kind} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
