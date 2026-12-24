"use client";

import { useRef, useState } from "react";
import { buttonClass, ghostButtonClass, Eyebrow } from "@/components/ui";
import { countdownLabel, daysUntil } from "@/lib/exam";
import { useToday } from "@/lib/use-today";

// Zero-friction drop canvas for an empty exam prep session:
// drop lecture PDFs, slides or past papers right here and set your exam date.
export function QuickExamStart({
  busy,
  examDate,
  onExamDate,
  onUploadFiles,
  onAddMaterial,
}: {
  busy: boolean;
  examDate: string | null;
  onExamDate: (date: string | null) => void;
  onUploadFiles: (files: File[]) => void;
  onAddMaterial: () => void;
}) {
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const today = useToday();
  const days = today ? daysUntil(examDate, today) : null;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onUploadFiles(files);
      }}
      className={`flex h-full items-center justify-center overflow-y-auto bg-viewer px-5 py-10 transition-colors ${over ? "bg-brand-faint" : ""}`}
    >
      <div className="animate-enter w-full max-w-xl rounded-2xl border border-ink bg-panel p-7 shadow-hard">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Eyebrow>Exam prep</Eyebrow>
            <h2 className="mt-1 font-serif text-3xl leading-tight tracking-tight">Drop your notes &amp; past papers.</h2>
          </div>
          {today && days !== null && (
            <span className={`shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-xs ${days >= 0 && days <= 3 ? "border-ink bg-brand font-medium text-ink" : "border-line bg-paper text-muted"}`}>
              {countdownLabel(days)}
            </span>
          )}
        </div>

        <p className="mt-2 text-sm leading-relaxed text-muted">
          Built for your own syllabus, notation, and professor&apos;s past papers — no generic quiz fluff. Distil high-yield cram sheets with active-recall blur, mask your own PDF highlights to self-test right on the page, and pin formula sheets while solving problems.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-ink/40 bg-paper p-4">
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pptx,.ppt,.odp,.docx,.doc,.odt,.rtf"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) onUploadFiles(files);
            }}
          />
          <button type="button" onClick={() => fileInput.current?.click()} disabled={busy} className={`${buttonClass} py-2 text-xs`}>
            Upload notes / past papers
          </button>
          <button type="button" onClick={onAddMaterial} disabled={busy} className={`${ghostButtonClass} py-2 text-xs`}>
            YouTube / Drive / more
          </button>
          <span className="text-xs text-muted">or drag &amp; drop PDFs, slides or Word docs anywhere here</span>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <label className="flex items-center gap-2.5 text-xs">
            <span className="font-mono text-[11px] text-muted uppercase">Exam date</span>
            <input
              type="date"
              value={examDate ?? ""}
              onChange={(e) => onExamDate(e.target.value || null)}
              className="rounded-md border border-ink/30 bg-panel px-2 py-1 font-mono text-xs outline-none focus:border-ink"
            />
          </label>
          <span className="font-mono text-[11px] text-muted">m recall mask · g jump · c pin formula</span>
        </div>
      </div>
    </div>
  );
}
