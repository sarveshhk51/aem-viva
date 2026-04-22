import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { AuthForm } from "@/components/AuthForm";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/login/faculty")({
  head: () => ({
    meta: [
      { title: "Faculty Login — VivaAI" },
      {
        name: "description",
        content: "Sign in to create classrooms and run AI-powered viva assessments.",
      },
    ],
  }),
  component: FacultyLoginPage,
});

function FacultyLoginPage() {
  const navigate = useNavigate();
  const { user, loading, hasRole } = useAuth();

  useEffect(() => {
    if (loading || !user) return;
    navigate({ to: hasRole("faculty") ? "/faculty" : "/student" });
  }, [loading, user, hasRole, navigate]);

  return <AuthForm role="faculty" />;
}
