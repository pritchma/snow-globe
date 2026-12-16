import { transcribe } from "ai";

export const maxDuration = 30;

/** Free speech-to-text. The words go into the same draw box as typing. */
const SPEECH_MODEL = "microsoft/mai-transcribe-2.5";
const MAX_AUDIO_BYTES = 8_000_000;

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "I didn't catch that. Try again." }, { status: 400 });
  }

  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) {
    return Response.json({ error: "I didn't catch that. Try again." }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: "That was too long. Try a shorter line." }, { status: 400 });
  }

  try {
    const result = await transcribe({
      model: SPEECH_MODEL,
      audio: new Uint8Array(await audio.arrayBuffer()),
    });
    const text = result.text.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!text) {
      return Response.json({ error: "I didn't catch that. Try again." }, { status: 422 });
    }
    return Response.json({ text });
  } catch (error) {
    console.error("Speech transcription failed", error);
    const message = error instanceof Error ? error.message : "";
    const credit = /credit/i.test(message);
    return Response.json(
      {
        error: credit
          ? "That model is outside the free credit. Try another."
          : "I didn't catch that. Try again.",
      },
      { status: credit ? 402 : 502 },
    );
  }
}
