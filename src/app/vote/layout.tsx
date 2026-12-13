import { redirectPublicIfArchived } from "@/lib/archive-gate";

export const dynamic = "force-dynamic";

export default async function VoteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await redirectPublicIfArchived();
  return children;
}
