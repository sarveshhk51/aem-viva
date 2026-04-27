import { createFileRoute } from "@tanstack/react-router";
import { LayoutGrid, FileText, BarChart3, PlusCircle } from "lucide-react";
import { DashboardShell, type NavSection } from "@/components/DashboardShell";

const sections: NavSection[] = [
  {
    heading: "Home",
    items: [
      {
        label: "Dashboard",
        to: "/student",
        icon: <LayoutGrid className="h-[18px] w-[18px]" />,
      },
    ],
  },
  {
    heading: "Student",
    items: [
      {
        label: "Exams",
        to: "/student/tests",
        icon: <FileText className="h-[18px] w-[18px]" />,
      },
      {
        label: "Results",
        to: "/student/results",
        icon: <BarChart3 className="h-[18px] w-[18px]" />,
      },
      {
        label: "Join classroom",
        to: "/student/join",
        icon: <PlusCircle className="h-[18px] w-[18px]" />,
      },
    ],
  },
];

export const Route = createFileRoute("/student")({
  head: () => ({ meta: [{ title: "Student Dashboard — VivaAI" }] }),
  component: () => <DashboardShell role="student" sections={sections} />,
});
