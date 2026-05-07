import { createFileRoute } from "@tanstack/react-router";
import { DashboardShell } from "@/components/DashboardShell";
import { SecuritySettings } from "@/components/SecuritySettings";
import { ShieldCheck, LayoutDashboard, PlusCircle, BarChart3, Users } from "lucide-react";

export const Route = createFileRoute("/faculty/security")({
  component: FacultySecurityPage,
});

function FacultySecurityPage() {
  const sections = [
    {
      heading: "Overview",
      items: [
        { label: "Dashboard", to: "/faculty", icon: <LayoutDashboard size={18} /> },
        { label: "Create Viva", to: "/faculty/generate", icon: <PlusCircle size={18} /> },
      ],
    },
    {
      heading: "Management",
      items: [
        { label: "Student Results", to: "/faculty/results", icon: <BarChart3 size={18} /> },
      ],
    },
    {
      heading: "System",
      items: [
        { label: "Security", to: "/faculty/security", icon: <ShieldCheck size={18} /> },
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
