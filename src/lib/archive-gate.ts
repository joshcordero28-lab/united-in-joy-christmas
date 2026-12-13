import { redirect } from "next/navigation";
import { isEventArchived } from "@/lib/event-archive";

/** Previously shared public pages and QR links land on the closure page. */
export async function redirectPublicIfArchived() {
  if (await isEventArchived()) redirect("/");
}
