import { Link } from "@tanstack/react-router";
import { Logo } from "./Logo";

export function Header() {
  return (
    <header className="fixed top-0 inset-x-0 z-50">
      <div className="mx-auto max-w-7xl px-6 py-4">
        <div className="glass-strong rounded-2xl px-5 py-2.5 flex items-center justify-between shadow-soft">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-sm text-muted-foreground">
            <a href="#features" className="hover:text-foreground transition-colors">
              Features
            </a>
            <a href="#how" className="hover:text-foreground transition-colors">
              How it works
            </a>
            <a href="#security" className="hover:text-foreground transition-colors">
              Security
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <Link
              to="/login/student"
              className="hidden sm:inline-flex items-center text-sm font-medium px-4 py-2 rounded-xl text-foreground hover:bg-secondary transition-colors"
            >
              Student
            </Link>
            <Link
              to="/login/faculty"
              className="inline-flex items-center text-sm font-medium px-4 py-2 rounded-xl text-primary-foreground bg-foreground hover:opacity-90 transition-opacity"
            >
              Faculty Login
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
