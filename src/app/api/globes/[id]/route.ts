import { isGlobeId, readGlobe } from "@/lib/globes";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isGlobeId(id)) {
    return Response.json({ error: "That globe is not here." }, { status: 404 });
  }
  const globe = await readGlobe(id);
  if (!globe) {
    return Response.json({ error: "That globe is not here." }, { status: 404 });
  }
  return Response.json({
    id: globe.id,
    description: globe.description,
    createdAt: globe.createdAt,
  });
}
