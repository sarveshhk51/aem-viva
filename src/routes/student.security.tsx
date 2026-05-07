
import { createFileRoute } from "@tanstack/react-router";
import { DashboardShell } from "@/components/DashboardShell";
import { SecuritySettings } from "@/components/SecuritySettings";
import { ShieldCheck, LayoutDashboard, DoorOpen, ClipboardList, BarChart3 } from "lucide-react";

export const Route = createFileRoute("/student/security")({
  component: StudentSecurityPage,
});

function StudentSecurityPage() {
  const sections = [
    {
      heading: "Overview",
      items: [
        { label: "Dashboard", to: "/student", icon: <LayoutDashboard size={18} /> },
        { label: "Join Classroom", to: "/student/join", icon: <DoorOpen size={18} /> },
      ],
    },
    {
      heading: "Assessments",
      items: [
        { label: "My Results", to: "/student/results", icon: <BarChart3 size={18} /> },
      ],
    },
    {
      heading: "System",
      items: [
        { label: "Security", to: "/student/security", icon: <ShieldCheck size={18} /> },
      ],
    },
  ];

  return (
    <div className="max-w-4xl mx-auto">
      <header className="mb-10">
        <h1 className="text-3xl font-display font-bold tracking-tight mb-2">Security Settings</h1>
        <p className="text-muted-foreground">Manage your account security and authentication methods.</p>
      </header>
      
      <SecuritySettings />
    </div>
  );
}
