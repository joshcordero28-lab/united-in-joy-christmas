import { LiveProjectorClient } from "./LiveProjectorClient";

type Props = { params: Promise<{ slug: string }> };

export default async function LiveProjectorPage({ params }: Props) {
  const { slug } = await params;
  return <LiveProjectorClient slug={slug} />;
}
