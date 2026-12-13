/** Clerk is optional in development: without a publishable key the app runs as the dev user. */
export const clerkEnabled = !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
