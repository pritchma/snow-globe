import { readFile } from "node:fs/promises";
import path from "node:path";
import { generateImage, generateText } from "ai";
import sharp from "sharp";

/**
 * MAI Image. The same cat from Recraft arrived as a whole café, with a
 * machine, a cup, and a croissant. MAI drew one cat on the snow, with a
 * clear ground, so it is the default.
 */
export const DEFAULT_IMAGE_MODEL = "microsoft/mai-image-2.7";

export const IMAGE_MODELS = {
  mai: "microsoft/mai-image-2.7",
  recraft: "recraft/recraft-v4",
  arrow: "quiverai/arrow-2.5",
} as const;

const MODEL_IDS = new Set<string>(Object.values(IMAGE_MODELS));

export function isImageModel(modelId: string) {
  return MODEL_IDS.has(modelId);
}

/** The style guide is the standing instruction. The description is only the subject. */
export function imagePrompt(style: string, description: string) {
  return `${style.trim()}\n\nSubject, and only the subject: ${description.trim()}`;
}

export async function readStyleGuide() {
  return readFile(path.join(process.cwd(), "style-guide.md"), "utf8");
}

/**
 * The gateway's image call has one prompt field, so the style guide is sent
 * ahead of the subject on every request. Arrow is a language model that draws
 * SVG; that SVG is rasterized to the same transparent PNG.
 */
export async function drawObject(description: string, modelId: string) {
  const style = await readStyleGuide();
  const bytes =
    modelId.startsWith("quiverai/")
      ? await drawArrow(style, description, modelId)
      : await drawRaster(style, description, modelId);
  return knockOutBackdrop(bytes);
}

/**
 * The same model, with the photo as the subject. The style guide still leads
 * the prompt, so the redraw stays a cut-out in the café look.
 */
export async function drawFromPhoto(photo: Buffer, note: string) {
  const style = await readStyleGuide();
  const prepared = await sharp(photo)
    .rotate()
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  const subject = note.trim() || "Whatever is in the photo";
  const result = await generateImage({
    model: DEFAULT_IMAGE_MODEL,
    prompt: {
      images: [prepared],
      text: `${imagePrompt(style, subject)}\n\nRedraw the attached photo. Keep that subject, and only that subject.`,
    },
    size: "1024x1024",
  });
  return knockOutBackdrop(Buffer.from(result.image.uint8Array));
}

async function drawRaster(style: string, description: string, modelId: string) {
  const result = await generateImage({
    model: modelId,
    prompt: imagePrompt(style, description),
    aspectRatio: "1:1",
    size: "1024x1024",
  });
  return Buffer.from(result.image.uint8Array);
}

async function drawArrow(style: string, description: string, modelId: string) {
  const result = await generateText({
    model: modelId,
    system: style,
    prompt: `Draw this as one SVG illustration and return only the SVG markup. ${description}`,
  });
  const svg = result.text.match(/<svg[\s\S]*<\/svg>/i)?.[0];
  if (!svg) {
    throw new Error(`Arrow returned text, not an SVG (${result.text.trim().slice(0, 120)})`);
  }
  try {
    return await sharp(Buffer.from(svg))
      .resize(1024, 1024, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    throw new Error(`Arrow SVG could not be rasterized: ${message}`);
  }
}

/** Turns a flat white or black backdrop into transparency, and leaves the drawing. */
export async function knockOutBackdrop(bytes: Buffer) {
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = new Uint8Array(data);
  const { width, height, channels } = info;
  if (channels !== 4 || width < 8 || height < 8) {
    return sharp(bytes).png().toBuffer();
  }

  const at = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]] as const;
  };
  const corners = [
    at(2, 2),
    at(width - 3, 2),
    at(2, height - 3),
    at(width - 3, height - 3),
  ];
  const average = [0, 1, 2].map((channel) =>
    Math.round(corners.reduce((sum, pixel) => sum + pixel[channel], 0) / corners.length),
  );
  const spread = Math.max(
    ...corners.map((pixel) =>
      Math.max(
        Math.abs(pixel[0] - average[0]),
        Math.abs(pixel[1] - average[1]),
        Math.abs(pixel[2] - average[2]),
      ),
    ),
  );
  const luma = (average[0] + average[1] + average[2]) / 3;
  const flatLight = spread <= 20 && luma >= 226;
  const flatDark = spread <= 12 && luma <= 10;
  if (!flatLight && !flatDark) return sharp(bytes).png().toBuffer();

  const matches = (x: number, y: number) => {
    const pixel = at(x, y);
    if (pixel[3] < 16) return true;
    const chroma = Math.max(pixel[0], pixel[1], pixel[2]) - Math.min(pixel[0], pixel[1], pixel[2]);
    const pixelLuma = (pixel[0] + pixel[1] + pixel[2]) / 3;
    // A pale gray field is the box. Warm paper, snow, and the drawing stay.
    return chroma <= 14 && Math.abs(pixelLuma - luma) <= 22;
  };

  const seen = new Uint8Array(width * height);
  const queue: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (seen[index] || !matches(x, y)) return;
    seen[index] = 1;
    queue.push(index);
  };
  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const index = queue[cursor];
    const x = index % width;
    const y = Math.floor(index / width);
    pixels[index * 4 + 3] = 0;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }

  return sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
}
