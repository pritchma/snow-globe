import { isGlobeId, readGlobeImage } from "@/lib/globes";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isGlobeId(id)) return new Response(null, { status: 404 });
  const png = await readGlobeImage(id);
  if (!png) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
