import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { AuthForm } from "@/components/AuthForm";
import { useAuth } from "@/lib/auth";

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
  component: StudentLoginPage,
});

function StudentLoginPage() {
  const navigate = useNavigate();
  const { user, loading, hasRole } = useAuth();

  useEffect(() => {
    if (loading || !user) return;
    navigate({ to: hasRole("faculty") ? "/faculty" : "/student" });
  }, [loading, user, hasRole, navigate]);

  return <AuthForm role="student" />;
}
