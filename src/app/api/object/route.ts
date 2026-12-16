import { drawObject, DEFAULT_IMAGE_MODEL, isImageModel } from "@/lib/globe-image";

export const maxDuration = 60;

const MAX_DESCRIPTION = 200;

export async function POST(request: Request) {
  let body: { description?: unknown; model?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Describe one object." }, { status: 400 });
  }

  const description = typeof body.description === "string" ? body.description.trim() : "";
  if (!description || description.length > MAX_DESCRIPTION) {
    return Response.json({ error: "Describe one object, in a short line." }, { status: 400 });
  }

  const model =
    typeof body.model === "string" && isImageModel(body.model) ? body.model : DEFAULT_IMAGE_MODEL;

  try {
    const png = await drawObject(description, model);
    return new Response(new Uint8Array(png), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Object drawing failed", error);
    const message = error instanceof Error ? error.message : "";
    const credit = /credit/i.test(message);
    return Response.json(
      {
        error: credit
          ? "That model is outside the free credit. Try another."
          : message || "The picture didn't come back. Try the description again.",
      },
      { status: credit ? 402 : 502 },
    );
  }
}
