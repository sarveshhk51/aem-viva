import { createFileRoute } from "@tanstack/react-router";
import { DashboardShell, type NavItem } from "@/components/DashboardShell";

const items: NavItem[] = [
  {
    label: "Join classroom",
    to: "/student",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <path
          d="M12 5v14M5 12h14"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    ),
  },
  {
    label: "My tests",
    to: "/student/tests",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M8 10h8M8 14h5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
];

export const Route = createFileRoute("/student")({
  head: () => ({
    meta: [{ title: "Student Dashboard — VivaAI" }],
  }),
  component: () => (
    <DashboardShell
      role="student"
      items={items}
      user={{ name: "Ada Lovelace", email: "ada@vit.edu" }}
    />
  ),
});
