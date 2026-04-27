import { createFileRoute, redirect } from "@tanstack/react-router";
import { LayoutGrid, FileText, BarChart3, PlusCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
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
  beforeLoad: async ({ location }) => {
    if (typeof window === "undefined") return;
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
  },
  head: () => ({ meta: [{ title: "Student Dashboard — VivaAI" }] }),
  component: () => <DashboardShell role="student" sections={sections} />,
});
