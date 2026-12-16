import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { put } from "@vercel/blob";

/**
 * A kept globe is one description and one picture.
 * Neon holds the description. Vercel Blob holds the PNG.
 * With neither of those set, and only off Vercel, the files live in
 * .data/globes so a link can still be opened on this machine.
 */
const ID_PATTERN = /^[A-Za-z0-9_-]{12}$/;

export function isGlobeId(id: string) {
  return ID_PATTERN.test(id);
}

export type KeptGlobe = {
  id: string;
  description: string;
  createdAt: string;
  image: { kind: "file"; path: string } | { kind: "url"; url: string };
};

type StorageMode = "remote" | "local" | "off";

function storageMode(): StorageMode {
  const database = process.env.DATABASE_URL?.trim() ?? "";
  const blob = process.env.BLOB_READ_WRITE_TOKEN?.trim() ?? "";
  if (database && blob) return "remote";
  if (database || blob) {
    throw new Error("Keeping a globe needs both DATABASE_URL and BLOB_READ_WRITE_TOKEN.");
  }
  if (process.env.VERCEL) return "off";
  return "local";
}

/** True when a draw can be opened again from a link. */
export function canKeepGlobes() {
  try {
    return storageMode() !== "off";
  } catch {
    return false;
  }
}

let schemaReady: Promise<void> | null = null;

function database() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set.");
  return neon(url);
}

function ensureSchema() {
  const db = database();
  schemaReady ??= db`create table if not exists globes (
      id text primary key,
      description text not null,
      image_url text not null,
      created_at timestamptz not null default now()
    )`
    .then(() => undefined)
    .catch((error: unknown) => {
      schemaReady = null;
      throw error;
    });
  return schemaReady;
}

function localDir() {
  return path.resolve(process.cwd(), ".data", "globes");
}

function localPaths(id: string) {
  const dir = localDir();
  const png = path.resolve(dir, `${id}.png`);
  const meta = path.resolve(dir, `${id}.json`);
  if (!png.startsWith(`${dir}${path.sep}`) || !meta.startsWith(`${dir}${path.sep}`)) {
    throw new Error("Bad globe id.");
  }
  return { png, meta };
}

/**
 * Stores the picture and the description. Returns the id for /g/[id].
 * Returns null when this server has nowhere durable to put it.
 */
export async function saveGlobe(description: string, png: Buffer) {
  const mode = storageMode();
  if (mode === "off") return null;

  const id = randomBytes(9).toString("base64url");
  if (mode === "local") {
    const { png: pngPath, meta } = localPaths(id);
    await mkdir(path.dirname(pngPath), { recursive: true });
    await writeFile(pngPath, png);
    await writeFile(
      meta,
      JSON.stringify({
        id,
        description,
        createdAt: new Date().toISOString(),
      }),
    );
    return id;
  }

  await ensureSchema();
  const stored = await put(`globes/${id}.png`, png, {
    access: "public",
    contentType: "image/png",
    addRandomSuffix: false,
  });
  const db = database();
  await db`
    insert into globes (id, description, image_url)
    values (${id}, ${description}, ${stored.url})
  `;
  return id;
}

type GlobeRow = {
  id: string;
  description: string;
  image_url: string;
  created_at: string | Date;
};

export async function readGlobe(id: string): Promise<KeptGlobe | null> {
  if (!isGlobeId(id)) return null;
  const mode = storageMode();
  if (mode === "off") return null;

  if (mode === "local") {
    try {
      const { png, meta } = localPaths(id);
      const raw = JSON.parse(await readFile(/*turbopackIgnore: true*/ meta, "utf8")) as {
        id?: unknown;
        description?: unknown;
        createdAt?: unknown;
      };
      if (raw.id !== id || typeof raw.description !== "string") return null;
      return {
        id,
        description: raw.description,
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
        image: { kind: "file", path: png },
      };
    } catch {
      return null;
    }
  }

  await ensureSchema();
  const db = database();
  const rows = (await db`
    select id, description, image_url, created_at
    from globes
    where id = ${id}
    limit 1
  `) as GlobeRow[];
  const row = rows[0];
  if (!row || !row.image_url.startsWith("https://")) return null;
  const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
  return {
    id: row.id,
    description: row.description,
    createdAt,
    image: { kind: "url", url: row.image_url },
  };
}

export async function readGlobeImage(id: string) {
  const globe = await readGlobe(id);
  if (!globe) return null;
  if (globe.image.kind === "file") return readFile(/*turbopackIgnore: true*/ globe.image.path);
  const response = await fetch(globe.image.url);
  if (!response.ok) return null;
  return Buffer.from(await response.arrayBuffer());
}
