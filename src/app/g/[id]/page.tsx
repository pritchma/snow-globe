import { Suspense } from "react";
import { SnowGlobe } from "@/components/snow-globe/SnowGlobe";

/** One kept globe. The id in the link is the whole address. */
export default function GlobePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main>
      <Suspense fallback={<div className="h-dvh w-full bg-background" />}>
        <KeptGlobe params={params} />
      </Suspense>
    </main>
  );
}

async function KeptGlobe({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SnowGlobe globeId={id} />;
}
