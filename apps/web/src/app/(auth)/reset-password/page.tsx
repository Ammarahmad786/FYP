import { Suspense } from "react";
import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/password-forms";

export const metadata: Metadata = { title: "Choose a new password" };

export default function Page() {
  return (
    // The form reads the address (?next=, ?token=), which is only known per request.
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
