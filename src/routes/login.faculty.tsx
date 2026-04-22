import { createFileRoute } from "@tanstack/react-router";
import { AuthForm } from "@/components/AuthForm";

export const Route = createFileRoute("/login/faculty")({
  head: () => ({
    meta: [
      { title: "Faculty Login — VivaAI" },
      {
        name: "description",
        content:
          "Sign in to create classrooms and run AI-powered viva assessments.",
      },
    ],
  }),
  component: () => <AuthForm role="faculty" />,
});
