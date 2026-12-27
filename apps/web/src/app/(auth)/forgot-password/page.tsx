import { Suspense } from "react";
import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth/password-forms";

export const metadata: Metadata = { title: "Reset your password" };

export default function Page() {
  return (
    // The form reads the address (?next=, ?token=), which is only known per request.
    <Suspense>
      <ForgotPasswordForm />
    </Suspense>
  );
}
