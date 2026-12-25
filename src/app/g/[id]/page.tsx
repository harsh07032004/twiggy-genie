import { GuestPage } from "@/components/guest";

export const metadata = { title: "Join a group order | Twiggy Genie" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <GuestPage groupId={(await params).id} />;
}
