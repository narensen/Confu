import "server-only";
import { cache } from "react";
import { getCurrentRole, getFirstTime, getUser } from "@/lib/dal";
import { getKeyInfo } from "@/lib/groq-keys";
import { isHosted, isOwner } from "@/lib/plans";
import { createClient } from "@/lib/supabase/server";

// What the bar at the top needs to know about whoever is signed in.
export type BarUser = {
  id: string;
  name: string | null;
  email: string | null;
  owner: boolean;
  keyLast4: string | null; // their own Groq key; null when none
  firstTime: boolean;
  needsKey: boolean;
};

export const getBarUser = cache(async (): Promise<BarUser | null> => {
  const user = await getUser();
  if (!user) return null;
  const supabase = await createClient();
  const [role, firstTime, key] = await Promise.all([getCurrentRole(), getFirstTime(), getKeyInfo(supabase, user.id, null)]);
  return { id: user.id, name: user.name, email: user.email, owner: isOwner(role), keyLast4: key?.last4 ?? null, firstTime, needsKey: !isHosted(role) && !key };
});
