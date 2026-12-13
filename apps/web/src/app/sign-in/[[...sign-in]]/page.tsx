import { Suspense } from "react";
import { SignIn } from "@clerk/nextjs";
import { BrandMark } from "@/components/brand-mark";

export default function SignInPage() {
  return (
    <main className="grid min-h-svh place-items-center gap-6 p-4">
      <div className="flex flex-col items-center gap-6">
        <BrandMark />
        {/* Clerk's form reads the URL, which needs a Suspense boundary under cacheComponents. */}
        <Suspense>
          <SignIn />
        </Suspense>
      </div>
    </main>
  );
}
