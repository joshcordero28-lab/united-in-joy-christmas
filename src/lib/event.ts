import { prisma } from "./db";
import {
  EVENT_GUEST_CAPACITY,
  PREVIOUS_GUEST_CAPACITY,
} from "./event-limits";

export async function getEventConfig() {
  const event = await prisma.eventConfig.upsert({
    where: { id: "default" },
    create: { id: "default", capacity: EVENT_GUEST_CAPACITY },
    update: {},
  });

  // Existing event rows were created with the old default of 120. Raise that
  // stored default to 300 on read so publish takes effect without a migration.
  // Any other organizer-chosen capacity is left unchanged.
  if (event.capacity === PREVIOUS_GUEST_CAPACITY) {
    return prisma.eventConfig.update({
      where: { id: "default" },
      data: { capacity: EVENT_GUEST_CAPACITY },
    });
  }

  return event;
}
