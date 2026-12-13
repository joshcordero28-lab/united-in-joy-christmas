import { redirectPublicIfArchived } from "@/lib/archive-gate";

export const dynamic = "force-dynamic";

export default async function LiveVoteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await redirectPublicIfArchived();
  return children;
}
