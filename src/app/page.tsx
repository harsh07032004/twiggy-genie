import { chatView } from "@/agent/genie";
import { GenieApp, type Initial } from "@/components/genie-app";
import { Landing } from "@/components/landing";
import { getCtx, sessionUser } from "@/lib/http";
import { profileView } from "@/services/auth";
import { groupOf } from "@/services/group";
import { listOrders } from "@/services/orders";

export const dynamic = "force-dynamic";

export default async function Home() {
  const ctx = await getCtx();
  const user = await sessionUser(ctx);
  if (!user) return <Landing />;
  const [chat, [latest], group] = await Promise.all([chatView(ctx, user.id), listOrders(ctx, user.id, 1), groupOf(ctx, user.id)]);
  const running = latest && latest.status !== "DELIVERED" && latest.status !== "CANCELLED" ? latest : null;
  return <GenieApp key={user.id} initial={{ profile: profileView(user), cart: chat.cart, messages: chat.messages, order: running, group } satisfies Initial} />;
}
