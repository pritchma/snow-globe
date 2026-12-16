import { drawFromPhoto, drawObject, DEFAULT_IMAGE_MODEL, isImageModel } from "@/lib/globe-image";
import { saveGlobe } from "@/lib/globes";

export const maxDuration = 60;

const MAX_DESCRIPTION = 200;
const MAX_PHOTO_BYTES = 5_000_000;

export async function POST(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) return postPhoto(request);
  return postDescription(request);
}

async function postDescription(request: Request) {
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
    return keptImage(description, png);
  } catch (error) {
    return drawingFailed(error);
  }
}

async function postPhoto(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Choose a picture." }, { status: 400 });
  }

  const photo = form.get("photo");
  const note = typeof form.get("description") === "string" ? String(form.get("description")).trim() : "";
  if (!(photo instanceof File) || photo.size === 0) {
    return Response.json({ error: "Choose a picture." }, { status: 400 });
  }
  if (!photo.type.startsWith("image/")) {
    return Response.json({ error: "Choose a picture." }, { status: 400 });
  }
  if (photo.size > MAX_PHOTO_BYTES) {
    return Response.json({ error: "Choose a smaller picture." }, { status: 400 });
  }
  if (note.length > MAX_DESCRIPTION) {
    return Response.json({ error: "Describe one object, in a short line." }, { status: 400 });
  }

  try {
    const png = await drawFromPhoto(Buffer.from(await photo.arrayBuffer()), note);
    return keptImage(note || "From a photo", png);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/unsupported image|Input buffer|corrupt/i.test(message)) {
      return Response.json({ error: "That picture didn't open. Try another." }, { status: 400 });
    }
    return drawingFailed(error);
  }
}

async function keptImage(description: string, png: Buffer) {
  let id: string | null = null;
  try {
    id = await saveGlobe(description, png);
  } catch (error) {
    console.error("Could not keep the globe", error);
  }
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      ...(id ? { "X-Globe-Id": id } : {}),
    },
  });
}

function drawingFailed(error: unknown) {
  console.error("Object drawing failed", error);
  const message = error instanceof Error ? error.message : "";
  const credit = /credit/i.test(message);
  return Response.json(
    {
      error: credit
        ? "That model is outside the free credit. Try another."
        : "The picture didn't come back. Try the description again.",
    },
    { status: credit ? 402 : 502 },
  );
}
