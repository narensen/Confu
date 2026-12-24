import type { Metadata } from "next";
import { DemoWorkspace } from "@/components/demo/DemoWorkspace";

export const metadata: Metadata = {
  title: "Try Confu, no account needed",
  description:
    "Open a clinical trial, a Supreme Court case, an economics paper, a machine learning paper or an anatomy sheet, and try live peeks, sticky pins, image occlusion and a free AI tutor that runs in your browser.",
  alternates: { canonical: "/demo" },
};

export default function DemoPage() {
  return <DemoWorkspace />;
}
