import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";

export const metadata: Metadata = { title: "Log in" };

export default function Page() {
  return (
    // The form reads the address (?next=, ?token=), which is only known per request.
    <Suspense>
      <AuthForm mode="sign-in" />
    </Suspense>
  );
}
