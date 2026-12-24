import { ghostButtonClass } from "@/components/ui";
import { SITE } from "@/lib/site";

// For teachers: post this page to a class in Google Classroom, or to Teams,
// where it can be set as an assignment. Plain links to their own share pages,
// so nothing from Google or Microsoft loads until one is pressed.
export function ShareToClass({ path, title }: { path: string; title: string }) {
  const href = `${SITE.url}${path}`;
  const classroom = `https://classroom.google.com/share?${new URLSearchParams({ url: href })}`;
  const teams = `https://teams.microsoft.com/share?${new URLSearchParams({
    href,
    msgText: `${title.slice(0, 150)}: a free study plan on Confu`,
    assignTitle: title.slice(0, 50),
    assignInstr: "Open the link and start the plan. It's free, and works with your own notes.",
  })}`;
  return (
    <div className="mt-5 border-t border-line pt-4">
      <p className="text-xs text-muted">Teaching this? Set it for your class.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={classroom} target="_blank" rel="noopener noreferrer" className={`${ghostButtonClass} px-3 py-1 text-xs`}>
          Google Classroom ↗
        </a>
        <a href={teams} target="_blank" rel="noopener noreferrer" className={`${ghostButtonClass} px-3 py-1 text-xs`}>
          Microsoft Teams ↗
        </a>
      </div>
    </div>
  );
}
