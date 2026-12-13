import { Suspense } from "react";
import { SignUp } from "@clerk/nextjs";
import { BrandMark } from "@/components/brand-mark";

export default function SignUpPage() {
  return (
    <main className="grid min-h-svh place-items-center gap-6 p-4">
      <div className="flex flex-col items-center gap-6">
        <BrandMark />
        {/* Clerk's form reads the URL, which needs a Suspense boundary under cacheComponents. */}
        <Suspense>
          <SignUp />
        </Suspense>
      </div>
    </main>
  );
}
