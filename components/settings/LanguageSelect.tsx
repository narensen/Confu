"use client";

import { useState } from "react";
import { toast } from "@/components/dialogs";
import { inputClass } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { TUTOR_LANGUAGES } from "@/lib/tutor/language";

export function LanguageSelect({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function save(next: string) {
    const before = value;
    setValue(next);
    setSaving(true);
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("profiles")
      .update({ tutor_language: next || null })
      .eq("id", auth.user?.id ?? "");
    setSaving(false);
    if (error) {
      setValue(before);
      toast("Couldn't save the language.", "error");
    } else toast("Saved. The tutor's next answer uses it.");
  }

  return (
    <select value={value} disabled={saving} aria-label="Tutor's language" onChange={(e) => void save(e.target.value)} className={`${inputClass} w-auto min-w-44`}>
      <option value="">English</option>
      {TUTOR_LANGUAGES.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}
