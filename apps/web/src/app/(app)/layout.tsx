import { MobileBar, RequireOnboarding, Sidebar } from "@/components/app-nav";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-svh flex-col md:flex-row">
      <RequireOnboarding />
      <Sidebar />
      <MobileBar />
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
