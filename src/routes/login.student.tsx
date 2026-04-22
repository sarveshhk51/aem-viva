import { createFileRoute } from "@tanstack/react-router";
import { AuthForm } from "@/components/AuthForm";

export const Route = createFileRoute("/login/student")({
  head: () => ({
    meta: [
      { title: "Student Login — VivaAI" },
      {
        name: "description",
        content: "Sign in to join classrooms and take AI-powered viva tests.",
      },
    ],
  }),
  component: () => <AuthForm role="student" />,
});
