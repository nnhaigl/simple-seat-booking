import { redirect } from "next/navigation";
import { getCurrentUser } from "../../lib/api";
import { LoginForm } from "../components/login-form";

export default async function LoginPage() {
  const user = await getCurrentUser();

  if (user) {
    redirect("/");
  }

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Login</h1>
          <p className="page-copy">Use the seeded demo credentials.</p>
        </div>
      </div>
      <section className="panel" aria-label="Login form">
        <LoginForm />
      </section>
    </main>
  );
}
